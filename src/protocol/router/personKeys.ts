/**
 * Person keys and alert channels: key bindings from enrollers, and where a person's security alerts go.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { canonicalHash } from "../mandates";
import { ShopperChannel } from "../shopper";
import { PersonKeyBinding, verifyKeyBinding, type PersonKeyBindingT } from "../keyBindings";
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
    const issues = verifyKeyBinding(input, keys, undefined, this.o.now());   // as received: unknown fields refused, not dropped
    if (issues.length) return issues;
    const prev = this.keyBindings.get(b.id);
    if (b.revokedAt) {
      // A revocation is the same binding with revokedAt added, from the same enroller: it can't carry another key or household.
      const same = (x: PersonKeyBindingT) => canonicalHash({ ...x, revokedAt: undefined, signature: undefined, cosignatures: undefined });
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
    this.alertPerson(b.personId, b.householdRef, "A new signing key was added to your account",
      `${b.enroller.name} added a ${b.key.format === "webauthn" ? "passkey" : "signing key"} that can sign consents for you (identity check: ${b.identityCheck.level.replace(/_/g, " ")}). If this wasn't you, contact ${b.enroller.name} at once, at a number you already have.`);
    return [];
  },
};
