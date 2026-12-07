/**
 * A minimal S3 client for R2: AWS Signature Version 4 (header auth), PUT and HEAD of single objects. R2's
 * bucket-scoped permissions apply only through the S3 API, so uploads go this way rather than through Wrangler.
 */
import { createHash, createHmac } from "node:crypto";

const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
const hmac = (key: string | Buffer, s: string) => createHmac("sha256", key).update(s).digest();
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export type Credentials = { accessKeyId: string; secretAccessKey: string; region?: string; service?: string };

/**
 * Signs a request: returns the headers to send, including Authorization. `amzDate` is the request time as
 * YYYYMMDDTHHMMSSZ. Headers passed in (lowercase names) are all signed, with host and the payload hash.
 */
export function signV4(method: string, url: string, headers: Record<string, string>, payloadHash: string, creds: Credentials, amzDate: string): Record<string, string> {
  const u = new URL(url), region = creds.region ?? "auto", service = creds.service ?? "s3", day = amzDate.slice(0, 8);
  const all: Record<string, string> = { ...headers, host: u.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  const names = Object.keys(all).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")]));
  const path = u.pathname.split("/").map((p) => enc(decodeURIComponent(p))).join("/");
  const query = [...u.searchParams].map(([k, v]) => [enc(k), enc(v)]).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [method, path, query, names.map((n) => `${n}:${lower[n]}`).join("\n") + "\n", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, day), region), service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

const now = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/**
 * Uploads one object. A 5xx or a network error is retried up to four more times, 1, 2, 4 and 8 seconds apart (R2 has
 * returned brief 503s mid-deploy), each try signed afresh. A 4xx isn't retried. Throws with the last response's body.
 */
export async function putObject(endpoint: string, bucket: string, key: string, body: Uint8Array, headers: Record<string, string>, creds: Credentials): Promise<void> {
  const url = `${endpoint}/${bucket}/${key.split("/").map(enc).join("/")}`;
  let last = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
    const signed = signV4("PUT", url, headers, sha256(body), creds, now());
    let r: Response;
    try { r = await fetch(url, { method: "PUT", headers: signed, body: body as BodyInit }); }
    catch (e) { last = `network error: ${e instanceof Error ? e.message : String(e)}`; continue; }
    if (r.ok) return;
    last = `HTTP ${r.status} ${await r.text()}`;
    if (r.status < 500) break;
  }
  throw new Error(`PUT ${bucket}/${key}: ${last}`);
}

/** Whether an object is in the bucket. A 5xx or a network error is retried as for putObject; any answer but 200 or 404 throws. */
export async function headObject(endpoint: string, bucket: string, key: string, creds: Credentials): Promise<boolean> {
  const url = `${endpoint}/${bucket}/${key.split("/").map(enc).join("/")}`;
  let last = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
    const signed = signV4("HEAD", url, {}, sha256(""), creds, now());
    let r: Response;
    try { r = await fetch(url, { method: "HEAD", headers: signed }); }
    catch (e) { last = `network error: ${e instanceof Error ? e.message : String(e)}`; continue; }
    if (r.status === 200) return true;
    if (r.status === 404) return false;
    last = `HTTP ${r.status}`;
    if (r.status < 500) break;
  }
  throw new Error(`HEAD ${bucket}/${key}: ${last}`);
}
