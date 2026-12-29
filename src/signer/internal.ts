/**
 * 0.117.0: each edge signer's payload signer, for signVouch (a vouch signs its canonical JSON under a header of its own).
 * Not re-exported by any entry, so only this package's code signs a raw payload.
 */
import type { RecordSigner, Signed } from "./core";

export const payloadSigners = new WeakMap<RecordSigner, (typ: string, payload: string, header: (alg: string, kid: string) => Record<string, unknown>) => Promise<Signed>>();
