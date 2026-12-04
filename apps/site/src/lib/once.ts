import { createIsomorphicFn } from "@tanstack/react-start";
import { getChangelog, getChangelogOutline, getDoc, getDocOutline } from "#/server/content.functions";
import { htmlOf } from "#/server/content.server";

// Long text, sent once. A document or a changelog is hundreds of kilobytes of HTML. The server writes it into the page
// it renders, and it is not sent a second time among the data a browser starts from. A browser asks for it only when
// the router shows a page it has no document for.

/** A markdown page, for a route's loader: without its text on the server, whole in a browser. */
export const loadDoc = createIsomorphicFn()
  .server((path: string) => getDocOutline({ data: path }))
  .client((path: string) => getDoc({ data: path }));

/** The changelog, for its route's loader: without what each release changed on the server, whole in a browser. */
export const loadChangelog = createIsomorphicFn()
  .server(() => getChangelogOutline())
  .client(() => getChangelog());

/** Text that came with the document, kept from the document itself the first time it is asked for. */
const kept = new Map<string, string>();

/**
 * The text that a page's data came without, by its key: "doc:" and a document's address, or "release:" and the id of
 * a release's heading. The server has it at hand. A browser reads it from the element that carries the key as
 * `data-html`, before React takes the page over, and keeps it, so the page can be shown again after the reader has
 * been elsewhere.
 */
export const htmlOnce = createIsomorphicFn()
  .server((key: string) => htmlOf(key))
  .client((key: string) => {
    if (!kept.has(key)) kept.set(key, document.querySelector(`[data-html="${CSS.escape(key)}"]`)?.innerHTML ?? "");
    return kept.get(key) ?? "";
  });
