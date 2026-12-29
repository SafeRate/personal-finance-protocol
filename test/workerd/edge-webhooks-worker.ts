/**
 * A Worker for test/edge-webhooks.test.ts (0.117.0): signs requests (P-256 and Ed25519), a Web Bot Auth request, a
 * webhook and a vouch inside workerd, with no nodejs_compat flag, so any node: import fails the build, and checks a
 * Node-signed Ed25519 request with verify/edge. The test checks what it signed in Node.
 */
import { createEdgeSigner, createRequestSigner, signWebhook } from "../../src/signer";
// @ts-expect-error the test builds this file before starting the Worker; it has no declarations of its own
import * as edgeV from "../../dist/verify-edge.mjs";
import type * as Verify from "../../src/verify";
// @ts-expect-error built by the test run before the Worker starts
import * as slimV from "../../dist/verify-edge-requests.mjs";
import type * as VerifyRequests from "../../src/verifyRequests";
// @ts-expect-error built by the test run before the Worker starts
import * as wcV from "../../dist/verify-webcrypto.mjs";
import type * as VerifyWebCrypto from "../../src/verifyWebCrypto";

const v = edgeV as typeof Verify, slim = slimV as typeof VerifyRequests, wc = wcV as typeof VerifyWebCrypto;
export default {
  async fetch(req: Request): Promise<Response> {
    const b = (await req.json()) as { ec: never; ed: never; edPub: never; req: never; dir: string; now: number; secret: string; body: string; keys: never; published: never; vouch: never; nodeSigned: { headers: Record<string, string> }; ecPub: never; nodeSignedEc: { headers: Record<string, string> } };
    try {
      const ec = await createRequestSigner({ kid: "ec-1", jwk: b.ec }), ed = await createRequestSigner({ kid: "ed-1", jwk: b.ed });
      const signer = await createEdgeSigner(b.keys, b.published);
      const r = b.req as { method: string; path: string; authority: string; headers: Record<string, string>; body: string };
      return Response.json({
        ec: await ec.signRequest(r, b.now), ed: await ed.signRequest(r, b.now),
        bot: await ed.signWebBotAuth({ ...r, method: "GET", body: "", headers: {} }, { signatureAgent: b.dir, createdSeconds: b.now }),
        webhook: await signWebhook(b.secret, "msg_1", b.now, b.body),
        vouch: await signer.signVouch(b.vouch),
        wcEd: await wc.verifyRequestAsync({ ...r, headers: b.nodeSigned.headers }, { "ed-1": { jwk: b.edPub, agentId: "agent.example" } }, b.now),
        wcEc: await wc.verifyRequestAsync({ ...r, headers: b.nodeSignedEc.headers }, { "ec-1": { jwk: b.ecPub, agentId: "agent.example" } }, b.now),
        wcTampered: await wc.verifyRequestAsync({ ...r, body: "{}", headers: b.nodeSigned.headers }, { "ed-1": { jwk: b.edPub, agentId: "agent.example" } }, b.now),
        slimEd: slim.verifyRequest({ ...r, headers: b.nodeSigned.headers }, { "ed-1": { key: slim.requestKeyFromJwk(b.edPub), agentId: "agent.example" } }, b.now),
        nodeEd: v.verifyRequest({ ...r, headers: b.nodeSigned.headers }, { "ed-1": { key: v.keyFromJwk(b.edPub) as never, agentId: "agent.example" } }, b.now),
      });
    } catch (e) { return Response.json({ error: String(e) }, { status: 500 }); }
  },
};
