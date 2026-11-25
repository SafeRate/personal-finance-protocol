/**
 * Question sets: shared insurance risk questions, published once so carriers point to them and add their own.
 *
 *  - A national set (scope "national") lists the questions most carriers ask for a line: homeowners, auto, and so on.
 *  - A state set (scope "state") is based on a national set and version, and lists only the state's differences:
 *    questions it removes (prohibited there, or not applicable) and questions it adds (required there). Every
 *    difference cites its source and the date it was checked, and says whether counsel has reviewed it.
 *  - A product's questionnaire points to a set (basedOn), omits the set's questions it doesn't use, and adds its own.
 *
 * resolveQuestionnaire gives the questions a product asks in a state. A question the state prohibits is dropped even
 * when the product adds it itself, and reported, so no one asks it there.
 */
import { z } from "zod";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { IsoDate, QuestionnaireItem, RecordId, SchemaVersion, type Questionnaire } from "../core/primitives";

const Citation = {
  source: z.object({ document: z.string().min(1), section: z.string().min(1), url: z.url().optional() }),
  checkedAt: IsoDate,
  reviewStatus: z.enum(["sourced", "needs_counsel_review"]),
};

export const QuestionSet = z.object({
  id: RecordId,
  schemaVersion: SchemaVersion,
  version: z.string().min(1),
  title: z.string(),
  line: z.enum(["homeowners", "condo", "renters", "landlord", "flood", "earthquake", "umbrella", "auto", "boat"]),
  maintainer: z.string(),
  scope: z.enum(["national", "state"]),
  state: z.string().length(2).optional(),
  basedOn: z.object({ setId: RecordId, version: z.string().min(1) }).optional(),
  /** A national set's questions. */
  items: z.array(QuestionnaireItem).default([]),
  /** A state set: questions it removes, and why. */
  removes: z.array(z.object({ attributeId: z.string(), reason: z.enum(["prohibited", "not_applicable"]), ...Citation })).default([]),
  /** A state set: questions it adds because the state requires them. */
  adds: z.array(z.object({ item: QuestionnaireItem, ...Citation })).default([]),
}).superRefine((s, ctx) => {
  const issue = (path: string[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (s.scope === "national") {
    if (s.state || s.basedOn) issue(["scope"], "a national set has no state and isn't based on another set");
    if (s.removes.length || s.adds.length) issue(["removes"], "a national set lists questions, not differences");
    if (!s.items.length) issue(["items"], "a national set lists its questions");
  } else {
    if (!s.state || !s.basedOn) issue(["basedOn"], "a state set names its state and the national set it's based on");
    if (s.items.length) issue(["items"], "a state set lists differences (removes, adds), not questions");
    if (!s.removes.length && !s.adds.length) issue(["removes"], "a state set lists at least one difference");
  }
  const ids = [...s.items.map((i) => i.attributeId), ...s.adds.map((a) => a.item.attributeId)];
  for (const d of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) issue(["items"], `${d} is listed twice`);
});
export type QuestionSetT = z.infer<typeof QuestionSet>;
type Item = z.infer<typeof QuestionnaireItem>;

/** Attributes the state set for `state` prohibits, among sets based on `nationalId`. */
export function prohibitedIn(sets: QuestionSetT[], state: string, nationalId?: string): Map<string, QuestionSetT["removes"][number]> {
  const out = new Map<string, QuestionSetT["removes"][number]>();
  for (const s of sets) if (s.scope === "state" && s.state === state && (!nationalId || s.basedOn?.setId === nationalId))
    for (const r of s.removes) if (r.reason === "prohibited") out.set(r.attributeId, r);
  return out;
}

/** The questions a product asks in a state, the questions it would have asked but the state prohibits, and problems. */
export function resolveQuestionnaire(q: z.infer<typeof Questionnaire> | undefined, sets: QuestionSetT[], state: string):
  { items: Item[]; dropped: { attributeId: string; source: string; item: Item }[]; issues: string[] } {
  if (!q) return { items: [], dropped: [], issues: [] };
  const issues: string[] = [];
  const dropped: { attributeId: string; source: string; item: Item }[] = [];
  let base: Item[] = [];
  let nationalId: string | undefined;
  if (q.basedOn) {
    const national = sets.find((s) => s.id === q.basedOn!.setId);
    if (!national) issues.push(`unknown question set ${q.basedOn.setId}`);
    else {
      if (national.version !== q.basedOn.version) issues.push(`the product follows ${national.id} version ${q.basedOn.version}; the set is version ${national.version}`);
      nationalId = national.id;
      base = [...national.items];
      const st = sets.find((s) => s.scope === "state" && s.state === state && s.basedOn?.setId === national.id);
      if (st) {
        for (const r of st.removes) {
          const it = base.find((i) => i.attributeId === r.attributeId);
          if (it && r.reason === "prohibited") dropped.push({ attributeId: r.attributeId, source: `${r.source.document}, ${r.source.section}`, item: it });
        }
        // A state's added question replaces the national set's version of it (e.g. making an optional question required).
        const removed = new Set([...st.removes.map((r) => r.attributeId), ...st.adds.map((a) => a.item.attributeId)]);
        base = [...base.filter((i) => !removed.has(i.attributeId)), ...st.adds.map((a) => a.item)];
      }
    }
    for (const o of q.omit ?? []) if (!base.some((i) => i.attributeId === o)) issues.push(`omits ${o}, which the set doesn't ask`);
    base = base.filter((i) => !(q.omit ?? []).includes(i.attributeId));
  }
  const banned = prohibitedIn(sets, state, nationalId);
  const items: Item[] = [];
  for (const i of [...base, ...q.items]) {
    const ban = banned.get(i.attributeId) ?? prohibitedIn(sets, state).get(i.attributeId);
    if (ban) { if (!dropped.some((d) => d.attributeId === i.attributeId)) dropped.push({ attributeId: i.attributeId, source: `${ban.source.document}, ${ban.source.section}`, item: i }); continue; }
    if (!items.some((x) => x.attributeId === i.attributeId)) items.push(i);   // a product's own item doesn't repeat the set's
  }
  return { items, dropped, issues };
}

/**
 * The protocol's own question sets, from registry/question-sets/. National sets leave out questions some states
 * prohibit (such as sex or marital status for auto); a carrier that may ask one adds it itself, and state sets with a
 * cited source remove it where it isn't allowed.
 */
export const QUESTION_SETS: QuestionSetT[] = readdirSync(join(__dirname, "..", "..", "registry", "question-sets")).filter((f) => f.endsWith(".json")).sort()
  .map((f) => QuestionSet.parse(JSON.parse(readFileSync(join(__dirname, "..", "..", "registry", "question-sets", f), "utf8"))));
