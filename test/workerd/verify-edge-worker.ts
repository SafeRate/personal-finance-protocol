/**
 * A Worker for test/verify-edge.test.ts: verifies what it's sent with personal-finance-protocol/verify/edge, inside
 * workerd, with no nodejs_compat flag, so any node: import in the edge verifier fails the build. It imports the bundle
 * the test just built.
 */
// @ts-expect-error the test writes this file before starting the Worker; it has no declarations of its own
import * as edge from "../../node_modules/.cache/pfp-verify-edge/verify-edge.mjs";
import type * as Verify from "../../src/verify";

const v = edge as typeof Verify;
export default {
  async fetch(req: Request): Promise<Response> {
    const b = (await req.json()) as { keys: Parameters<typeof Verify.keysFromManifest>[0]; at: string; record: never; tampered: never; facts: unknown; letter: unknown; page: { batch: { envelope: { page: string } } } };
    try {
      const ring = v.keysFromManifest(b.keys), svc = (d: string) => (d === "data.example" ? ring : undefined);
      const ex = v.expandPage(b.page, b.page.batch.envelope.page);
      return Response.json({
        record: v.verifyRecord(b.record, ring, b.at), tampered: v.verifyRecord(b.tampered, ring, b.at),
        facts: v.propertyFactsIssues(b.facts, svc, b.at), letter: v.verifyLetter(b.letter, ring, undefined, b.at), page: ex.ok,
      });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.stack ?? e.message : String(e) }, { status: 400 });
    }
  },
};
