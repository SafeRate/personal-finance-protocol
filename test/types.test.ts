/**
 * The exported types (0.102.0): each record kind's type is its schema's, a kind named in code types validateRecord's
 * value, a manifest's keys type-check as keys (not as anything), and the two Verification schemas have distinct names.
 * Most of this is checked by `bun run typecheck`, which includes this file; the run checks what can be seen at run time.
 */
import { readFileSync } from "node:fs";
import { validateRecord, type RecordKind, type RecordOf, type RecordInputOf } from "../src/validate";
import type { Quote, QuoteInput } from "../src/core/quote";
import type { Scenario } from "../src/core/shopper";
import { RecordKey, type RecordKeyInput } from "../src/protocol/registryRecords";
import { PinnedSet, type PinnedSetT } from "../src/protocol/keyPinning";
import { FactVerification, Verification as CoreVerification } from "../src/core/primitives";
import { UnderwritingVerification, Verification } from "../src/protocol/underwriting";
import * as protocol from "../src/protocol";

let failures = 0, passes = 0;
const report = (ok: boolean, label: string, detail = "") => { ok ? passes++ : failures++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? " → " + detail : ""}`); };

// compile-time: equal types, both ways
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const yes = <T extends true>(_?: T) => true;
yes<Equal<RecordOf<"quote">, Quote>>();
yes<Equal<RecordInputOf<"quote">, QuoteInput>>();
yes<Equal<RecordOf<"scenario">, Scenario>>();
yes<Equal<PinnedSetT["recordKeys"][number], RecordKey>>();
// @ts-expect-error a key's input is a key, not anything (0.101 and before: unknown)
const badKey: RecordKeyInput = { kid: 1 };
void badKey;
// @ts-expect-error not a record kind
const notAKind: RecordKind = "financing_product";
void notAKind;

const fixtures = JSON.parse(readFileSync("conformance/quote.json", "utf8")) as { valid: { record: unknown }[] };
const r = validateRecord("quote", fixtures.valid[0].record);
if (r.ok) {
  const q: Quote = r.value;   // typed: no cast
  report(typeof q.id === "string" && r.kind === "quote", "types: validateRecord with a kind named in code returns that kind's record");
} else report(false, "types: validateRecord with a kind named in code returns that kind's record", r.issues.join("; "));
const dynamic: string = "quote";
const d = validateRecord(dynamic, fixtures.valid[0].record);
report(d.ok, "types: validateRecord still takes a kind as a string");

report(FactVerification === CoreVerification && UnderwritingVerification === Verification && FactVerification !== (Verification as unknown),
  "types: FactVerification and UnderwritingVerification name the two Verification schemas");
report(typeof protocol.keyTransition === "function" && protocol.PinnedSet === PinnedSet, "types: the protocol namespace exports key pinning");
const key = { kid: "k1", jwk: { kty: "EC", crv: "P-256", x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU", y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0" } };
report(PinnedSet.safeParse({ set: "sha256:" + "0".repeat(64), adoptedAt: "2026-12-25T00:00:00Z", how: "registered", recordKeys: [key] }).success
  && !PinnedSet.safeParse({ set: "sha256:" + "0".repeat(64), adoptedAt: "2026-12-25T00:00:00Z", how: "registered", recordKeys: [{ kid: "k1" }] }).success,
  "types: a pinned set's keys are checked as keys (they were unknown)");
report(RecordKey.safeParse(key).success, "types: RecordKey parses as before");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
