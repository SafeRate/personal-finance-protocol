/**
 * The protocol's registry, read from registry/ on disk: published limit tables, question sets and guidelines. Imported on
 * its own, as `personal-finance-protocol/registry-data`, never from the package's main entry: reading and checking about
 * 15 MB of limit tables is a cost only code that wants them should pay. Node only: a Worker
 * or browser reads the same data from the published distribution instead (see workers/api). The lookup code it feeds
 * (engine/limits.ts, extensions/questionSets.ts) touches no files, so it runs anywhere.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LimitTable, type LimitTableT } from "./core/limits";
import { QuestionSet, type QuestionSetT } from "./extensions/questionSets";
import { Guideline, type GuidelineT } from "./core/guideline";

const dir = (...p: string[]) => join(__dirname, "..", "registry", ...p);
/** A folder's JSON files; none when the folder isn't there (a fresh clone has no limit tables until scripts/fetch-registry.ts runs), so importing the package never throws. */
const jsonFiles = (sub: string) => (existsSync(dir(sub)) ? readdirSync(dir(sub)).filter((f) => f.endsWith(".json")).sort() : []);

/** FHFA's and HUD's loan limits, HUD's HECM limit, and area median income, built by scripts/build-limit-tables.ts. Pass as a context's `limits`. */
export const REGISTRY_LIMITS: LimitTableT[] = jsonFiles("limits").map((f) => LimitTable.parse(JSON.parse(readFileSync(dir("limits", f), "utf8"))));

/**
 * The protocol's own question sets. National sets leave out questions some states prohibit (such as sex or marital
 * status for auto); a carrier that may ask one adds it itself, and state sets with a cited source remove it.
 */
export const QUESTION_SETS: QuestionSetT[] = jsonFiles("question-sets").map((f) => QuestionSet.parse(JSON.parse(readFileSync(dir("question-sets", f), "utf8"))));

/**
 * Guidelines the protocol maintains, each term a fact cited to its document, section and check date (no guide text
 * is copied). A product names one in basedOn; engine/guidelines.ts shows where the product differs.
 */
export const GUIDELINES: GuidelineT[] = jsonFiles("guidelines").map((f) => Guideline.parse(JSON.parse(readFileSync(dir("guidelines", f), "utf8"))));
