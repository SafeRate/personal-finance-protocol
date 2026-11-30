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

/** Uploads one object. Throws with the response body on failure. */
export async function putObject(endpoint: string, bucket: string, key: string, body: Uint8Array, headers: Record<string, string>, creds: Credentials): Promise<void> {
  const url = `${endpoint}/${bucket}/${key.split("/").map(enc).join("/")}`;
  const signed = signV4("PUT", url, headers, sha256(body), creds, now());
  const r = await fetch(url, { method: "PUT", headers: signed, body: body as BodyInit });
  if (!r.ok) throw new Error(`PUT ${bucket}/${key}: HTTP ${r.status} ${await r.text()}`);
}
