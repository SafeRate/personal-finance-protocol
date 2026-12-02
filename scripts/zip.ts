/**
 * A small zip writer for the site's kit download: deflated files and folders, UTF-8 names, no zip64, encryption or
 * comments. node:zlib does the compressing, so it adds no dependency. The same files and date give the same bytes.
 */
import { deflateRawSync } from "node:zlib";

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zip keeps an MS-DOS date and time, without a zone; this takes the UTC one, so the bytes don't depend on where it's built. */
function dos(d: Date): { time: number; date: number } {
  return { time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}

/** A zip of these entries, in order. A path ending in "/" is a folder. */
export function zip(entries: { path: string; content: string | Uint8Array }[], modified: Date): Uint8Array {
  const enc = new TextEncoder(), when = dos(modified);
  const local: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.path), folder = e.path.endsWith("/");
    const raw = typeof e.content === "string" ? enc.encode(e.content) : e.content;
    const data = folder ? new Uint8Array(0) : new Uint8Array(deflateRawSync(raw, { level: 9 }));
    const crc = folder ? 0 : crc32(raw), method = folder ? 0 : 8;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
    h.setUint16(10, when.time, true); h.setUint16(12, when.date, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, folder ? 0 : raw.length, true); h.setUint16(26, name.length, true);
    local.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, (3 << 8) | 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true); c.setUint16(12, when.time, true); c.setUint16(14, when.date, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, folder ? 0 : raw.length, true); c.setUint16(28, name.length, true);
    c.setUint32(38, (((folder ? 0o40755 : 0o100644) << 16) | (folder ? 0x10 : 0)) >>> 0, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const parts = [...local, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Reads back what `zip` writes (for tests): each entry's path and content, checked against its CRC. */
export function unzip(buf: Uint8Array): { path: string; content: Uint8Array }[] {
  const { inflateRawSync } = require("node:zlib") as typeof import("node:zlib");
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), dec = new TextDecoder();
  const eocd = buf.length - 22;
  if (v.getUint32(eocd, true) !== 0x06054b50) throw new Error("no end of central directory");
  const n = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: { path: string; content: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error(`bad central entry ${i}`);
    const method = v.getUint16(p + 10, true), crc = v.getUint32(p + 16, true), csize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comment = v.getUint16(p + 32, true), at = v.getUint32(p + 42, true);
    const path = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const lName = v.getUint16(at + 26, true), lExtra = v.getUint16(at + 28, true);
    const data = buf.subarray(at + 30 + lName + lExtra, at + 30 + lName + lExtra + csize);
    const content = method === 8 ? new Uint8Array(inflateRawSync(data)) : new Uint8Array(data);
    if (!path.endsWith("/") && crc32(content) !== crc) throw new Error(`${path}: CRC mismatch`);
    out.push({ path, content });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}
