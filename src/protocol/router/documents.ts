/**
 * Shared documents: what a household holds, shares with providers under consent, and who fetched what.
 * Methods of ReferenceRouter (src/protocol/router.ts), kept in their own module; they share the router's state.
 */
import { z } from "zod";
import { Document, zodIssues } from "../../core/primitives";
import type { ReferenceRouter } from "../router";
import type { SignedMandate } from "../mandates";
import type { DocumentT } from "../../core/primitives";
import { instant } from "../../core/primitives";

export const documentMethods = {

  /**
   * Keeps a shopper's document (the 1003 as a PDF or MISMO file, a pay stub, a statement): its record, with the bytes at
   * storageRef. A new version names the one it supersedes, in the same household, with the next version number; where
   * a grant on the earlier version asked for updates, the provider gets the new one too (document.updated).
   */
  holdDocument(this: ReferenceRouter, input: z.input<typeof Document>, householdRef: string): string[] {
    const parsed = Document.safeParse(input);
    if (!parsed.success) return zodIssues(parsed.error);
    const doc = parsed.data;
    if (this.documents.has(doc.id)) return ["a document with that id is held; a new version has its own id and supersedes it"];
    const prev = doc.supersedes ? this.documents.get(doc.supersedes) : undefined;
    if (doc.supersedes && (!prev || prev.householdRef !== householdRef)) return ["it supersedes a document this household doesn't hold"];
    if (prev && doc.version !== prev.doc.version + 1) return [`the next version of ${prev.doc.id} is ${prev.doc.version + 1}`];
    this.documents.set(doc.id, { doc, householdRef });
    // a new version is shared under the old grant only if it's the same kind of document about no one new: one that adds a
    // person (a coborrower on a new 1003) or changes kind (a pay stub replaced by a tax return) needs consent of its own
    const whose = (d: typeof doc) => [...(d.people ?? []), ...(d.subject?.personId ? [d.subject.personId] : [])];
    const sameScope = prev && doc.kind === prev.doc.kind && whose(doc).every((p) => whose(prev.doc).includes(p));
    if (prev && sameScope) {
      const now = this.o.now();
      for (const g of [...this.documentGrants.values()].filter((x) => x.documentId === prev.doc.id && x.updates === "share" && !x.revokedAt && instant(x.expiresAt) > instant(now))) {
        this.documentGrants.set(`${g.providerId}|${doc.id}`, { ...g, documentId: doc.id });
        const p = this.profiles.get(g.providerId);
        const ev = this.event("document.updated", { providerId: g.providerId }, { documentId: doc.id, supersedes: prev.doc.id, version: doc.version, kind: doc.kind, sha256: doc.sha256, fetch: this.documentLink(doc.id) });
        if (p) this.dispatch(p, ev);
      }
    }
    return [];
  },

  shareDocuments(this: ReferenceRouter, providerId: string, consents: z.infer<typeof SignedMandate>[], householdRef: string): string[] {
    const p = this.profiles.get(providerId);
    if (!p) return [`${providerId} has no profile`];
    const signed = this.verifyConsents(consents, householdRef);
    if (typeof signed === "string") return [signed];
    const problems = this.documentShareIssues(providerId, signed, householdRef);
    if (problems.length) return problems;
    const ids = [...new Set(signed.flatMap((c) => c.documents!.ids!))];
    const shared = [];
    for (const id of ids) {
      const covering = signed.filter((c) => c.documents!.ids!.includes(id)), doc = this.documents.get(id)!.doc;
      this.documentGrants.set(`${providerId}|${id}`, { providerId, documentId: id, consentIds: covering.map((c) => c.id), expiresAt: covering.map((c) => c.expiresAt).sort()[0],
        updates: covering.every((c) => c.documents!.updates === "share") ? "share" : "none" });
      shared.push({ documentId: id, kind: doc.kind, version: doc.version, sha256: doc.sha256, ...(doc.contentType ? { contentType: doc.contentType } : {}), fetch: this.documentLink(id) });
    }
    this.dispatch(p, this.event("documents.shared", { providerId }, { documents: shared }));
    this.audit(providerId, "documents_shared", { actor: { role: "shopper" }, refs: { documents: shared.length, documentIds: shared.map((d) => d.documentId).join(" ") } });
    return [];
  },

  /**
   * 0.103.0: the shopper takes documents out of a share, keeping the rest. Narrowing needs no new consent; adding a
   * document always does (share_documents, with the person present). The provider is told which it can no longer fetch.
   */
  narrowDocumentShare(this: ReferenceRouter, providerId: string, documentIds: string[], householdRef: string): string[] {
    const p = this.profiles.get(providerId);
    if (!p) return [`${providerId} has no profile`];
    const now = this.o.now();
    const live = (id: string) => { const g = this.documentGrants.get(`${providerId}|${id}`), held = this.documents.get(id);
      return g && held && held.householdRef === householdRef && !g.revokedAt && instant(g.expiresAt) > instant(now) ? g : undefined; };
    const missing = documentIds.filter((id) => !live(id));
    if (missing.length) return [`not shared with ${providerId} by this household: ${missing.join(", ")}`];
    for (const id of documentIds) this.documentGrants.set(`${providerId}|${id}`, { ...live(id)!, revokedAt: now });
    this.dispatch(p, this.event("documents.unshared", { providerId }, { documentIds, at: now }));
    this.audit(providerId, "documents_unshared", { actor: { role: "shopper" }, refs: { documents: documentIds.length, documentIds: documentIds.join(" ") } });
    return [];
  },

  /** A provider fetches a shared document through the holder: its record and where to get the bytes, while the grant lasts. Logged. */
  fetchDocument(this: ReferenceRouter, providerId: string, documentId: string): { document: DocumentT; url: string } | undefined {
    const g = this.documentGrants.get(`${providerId}|${documentId}`), held = this.documents.get(documentId);
    if (!g || !held || g.revokedAt || g.expiresAt <= this.o.now()) return undefined;
    this.documentAccess.push({ providerId, documentId, householdRef: held.householdRef, at: this.o.now() });
    this.audit(providerId, "document_fetched", { actor: { role: "provider", id: providerId }, refs: { documentId, sha256: held.doc.sha256 } });
    return { document: held.doc, url: this.documentLink(documentId) };
  },

  /** Who fetched which of a household's documents, and when. */
  documentAccessLog(this: ReferenceRouter, householdRef: string) { return this.documentAccess.filter((a) => a.householdRef === householdRef); },
};
