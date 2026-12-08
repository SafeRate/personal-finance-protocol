/**
 * Person keys and alert channels: key bindings from enrollers, and where a person's security alerts go.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { canonicalHash } from "../mandates";
import { ShopperChannel } from "../shopper";
import { PersonKeyBinding, verifyKeyBinding, didBindingIssues, didBindingProvisional, type PersonKeyBindingT } from "../keyBindings";
import { isDid, PLC_RECOVERY_HOURS } from "../did";
import type { ReferenceRouter } from "../router";
import { zodIssues } from "../../core/primitives";

export const personKeyMethods = {
  /**
   * Where a person's security alerts go (a new or removed signing key, a consent recorded for them), set by their own
   * household's agent or by the enroller when they sign in. Replaces any earlier setting for that person.
   */
  setAlertChannels(this: ReferenceRouter, personId: string, householdRef: string, channels: z.input<typeof ShopperChannel>[]): string[] {
    const parsed = z.array(ShopperChannel).min(1).safeParse(channels);
    if (!parsed.success) return zodIssues(parsed.error);
    this.alertChannels.set(`${householdRef}|${personId}`, parsed.data.map((c) => ({ kind: c.kind, to: c.kind === "webhook" ? c.url : c.to })));
    return [];
  },

  /**
   * An enroller registers a person-key binding (signed with a key its domain lists), or revokes one by sending it again
   * with revokedAt. A key already bound to someone else is refused. The person is told at once on every channel: a new
   * key ("if this wasn't you...") or a removed one.
   */
  registerKeyBinding(this: ReferenceRouter, input: z.input<typeof PersonKeyBinding>): string[] {
    const parsed = PersonKeyBinding.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const b = parsed.data, keys = this.o.enrollerKeys?.[b.enroller.domain];
    // a binding for a DID is checked against the DID as this router last resolved it (0.74.0); a revocation needs no DID
    const did = isDid(b.personId) && !b.revokedAt ? this.o.didDocuments?.(b.personId) : undefined;
    const issues = verifyKeyBinding(input, keys, undefined, this.o.now(), did);   // as received: unknown fields refused, not dropped
    if (issues.length) return issues;
    const prev = this.keyBindings.get(b.id);
    if (b.revokedAt) {
      // A revocation is the same binding with revokedAt added, from the same enroller: it can't carry another key or household.
      const same = (x: PersonKeyBindingT) => canonicalHash({ ...x, revokedAt: undefined, signature: undefined, cosignatures: undefined, didProof: undefined });   // a revocation needs no didProof
      if (!prev || same(prev) !== same(b) || prev.enroller.domain !== b.enroller.domain) return ["no such binding to revoke"];
      if (Date.parse(b.revokedAt) > Date.parse(this.o.now()) + 5 * 60_000) return ["a revocation takes effect when it's sent: revokedAt can't be in the future"];
      this.keyBindings.set(b.id, b);
      this.alertPerson(b.personId, b.householdRef, "A signing key was removed from your account", `${b.enroller.name} removed a signing key (${b.key.format === "webauthn" ? "a passkey" : "a key"}) from your account. It can't sign anything for you now.`);
      return [];
    }
    if (prev) return ["a binding with that id exists; a new one supersedes it"];
    // a key id names one key: not one already bound (except the binding this one supersedes), a configured person key, or a host's
    const clash = [...this.keyBindings.values()].find((x) => x.key.kid === b.key.kid && x.id !== b.supersedes && !x.revokedAt);
    if (clash) return [clash.personId === b.personId ? "that key id is already bound; supersede that binding instead" : "that key is already bound to someone else"];
    if (this.o.personKeys?.[b.key.kid] || Object.values(this.o.attestingHosts ?? {}).some((k) => Object.hasOwn(k, b.key.kid))) return ["that key id is already in use"];
    const superseded = b.supersedes ? this.keyBindings.get(b.supersedes) : undefined;
    if (b.supersedes && superseded?.personId !== b.personId) return ["it supersedes a binding of someone else's"];
    // only the enroller that made a binding can replace it; another enroller adds its own binding instead
    if (superseded && superseded.enroller.domain !== b.enroller.domain) return [`only ${superseded.enroller.domain}, which made that binding, can supersede it`];
    this.keyBindings.set(b.id, b);
    if (did) this.didChecks.set(b.id, { did: did.did, checkedAt: this.o.now(), ...(did.opAt ? { didOpAt: did.opAt } : {}), provisional: didBindingProvisional(b, did, this.o.now()) });
    this.alertPerson(b.personId, b.householdRef, "A new signing key was added to your account",
      `${b.enroller.name} added a ${b.key.format === "webauthn" ? "passkey" : "signing key"} that can sign consents for you (identity check: ${b.identityCheck.level.replace(/_/g, " ")}). If this wasn't you, contact ${b.enroller.name} at once, at a number you already have.`);
    return [];
  },

  /**
   * Checks again each binding accepted while its DID's last change was inside did:plc's 72-hour recovery window, once
   * the window has passed (0.74.0), from a resolution made after it closed (0.74.1). If the DID still vouches for it,
   * it's final once the operation in force is 72 hours old; a later operation that kept the custodian key restarts the
   * window. If the DID no longer vouches for it, the binding is suspended: its key signs nothing more, and the person is
   * told. Returns the ids of bindings suspended. Run it on a schedule, after refreshing the DIDs it reads.
   */
  recheckDids(this: ReferenceRouter): string[] {
    const now = this.o.now(), suspended: string[] = [];
    for (const [id, c] of this.didChecks) {
      if (!c.provisional || c.suspended || !c.didOpAt || Date.parse(now) - Date.parse(c.didOpAt) < PLC_RECOVERY_HOURS * 3600_000) continue;
      const b = this.keyBindings.get(id);
      if (!b || b.revokedAt) { this.didChecks.set(id, { ...c, provisional: false }); continue; }
      const did = this.o.didDocuments?.(c.did);
      // only a resolution made after the window closed can say the change stood: an older cached one can't (0.74.1)
      if (!did || Date.parse(did.resolvedAt) - Date.parse(c.didOpAt) < PLC_RECOVERY_HOURS * 3600_000) continue;
      if (!didBindingIssues(b, did).length) {
        // the DID still vouches for the binding. A later operation that kept the custodian key (a benign update) restarts
        // the window from that operation; the binding is final once the operation in force is 72 hours old.
        const settled = !did.opAt || Date.parse(did.resolvedAt) - Date.parse(did.opAt) >= PLC_RECOVERY_HOURS * 3600_000;
        this.didChecks.set(id, { ...c, ...(did.opAt ? { didOpAt: did.opAt } : {}), provisional: !settled, checkedAt: now });
        continue;
      }
      this.didChecks.set(id, { ...c, provisional: false, suspended: true, checkedAt: now });
      suspended.push(id);
      this.alertPerson(b.personId, b.householdRef, "A signing key was suspended",
        `A recent change to your digital identity (${c.did}) was undone or no longer vouches for a key ${b.enroller.name} added, so that key can't sign anything for you. If you didn't expect this, contact ${b.enroller.name} at a number you already have.`);
    }
    return suspended;
  },
};
