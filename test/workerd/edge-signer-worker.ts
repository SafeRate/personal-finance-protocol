/**
 * A Worker for test/edge-signer.test.ts: signs what it's sent with the edge signer, inside workerd, with no
 * nodejs_compat flag, so any node: import in the signer fails the build.
 */
import { createEdgeSigner } from "../../src/signer";

export default {
  async fetch(req: Request): Promise<Response> {
    const b = (await req.json()) as { keys: Parameters<typeof createEdgeSigner>[0]; published: Parameters<typeof createEdgeSigner>[1]; record: Parameters<Awaited<ReturnType<typeof createEdgeSigner>>["signRecord"]>[0]; facts: Parameters<Awaited<ReturnType<typeof createEdgeSigner>>["signPropertyFacts"]>[0] };
    try {
      const signer = await createEdgeSigner(b.keys, b.published);
      return Response.json({ record: await signer.signRecord(b.record), facts: await signer.signPropertyFacts(b.facts), page: await signer.signPage([b.record], "https://markets.example/pfp/p.json") });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
    }
  },
};
