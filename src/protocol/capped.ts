/**
 * Reading a body with a cap, as a stream (0.89.0 for the registry Worker; the integration checker had it first): it stops
 * once the bytes pass the cap, so a huge, endless or highly compressed body (a decompression bomb) can't exhaust an
 * isolate's memory before its size is checked. Counts bytes, not characters. No node: imports, so it runs at the edge.
 * A body that fails partway (a stalled stream its fetch's timeout aborts, a dropped connection) throws, as reading it
 * whole would; the stream is cancelled first, so the connection is let go. Callers catch it (REG-H1).
 */
export async function readCapped(msg: { headers: Headers; body: ReadableStream<Uint8Array> | null }, max: number): Promise<string | undefined> {
  const declared = Number(msg.headers.get("content-length") ?? 0);
  if (declared > max) { await msg.body?.cancel(); return undefined; }
  if (!msg.body) return "";
  const reader = msg.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); return undefined; }
      chunks.push(value);
    }
  } catch (e) {
    await reader.cancel(e).catch(() => {});
    throw e;
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}
