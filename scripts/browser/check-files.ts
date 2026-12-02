/**
 * The file checker for the browser: the website's check page loads this bundle (built by scripts/build-check-bundle.ts)
 * and calls `pfpVerifyFiles` on what the visitor pastes or drops. Everything runs on the page; nothing is uploaded.
 * The registry's question sets, and each guideline's id, version and vertical, are compiled in at build time.
 */
import "./buffer-global";
import { config } from "zod";
import { verifyFiles, type VerifyFilesOptions } from "../../src/check/files";
import type { QuestionSetT } from "../../src/extensions/questionSets";
import type { GuidelineT } from "../../src/core/guideline";

// the site's content security policy allows no eval, so zod parses without compiling its fast paths
config({ jitless: true });

declare const __PFP_QUESTION_SETS__: QuestionSetT[];
declare const __PFP_GUIDELINES__: GuidelineT[];

(globalThis as { pfpVerifyFiles?: unknown }).pfpVerifyFiles = (files: unknown, opts: VerifyFilesOptions = {}) =>
  verifyFiles(files, { questionSets: __PFP_QUESTION_SETS__, guidelines: __PFP_GUIDELINES__, ...opts });
