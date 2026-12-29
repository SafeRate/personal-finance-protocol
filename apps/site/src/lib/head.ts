import type { Meta } from "#/model";
import { NAME, ORIGIN } from "./site";

/** What a page puts in the document's head: its title, its description, its link preview and its markdown twin. */
export function pageHead(page: (Omit<Meta, "twin"> & { twin?: string }) | undefined) {
  if (!page) return {};
  const home = page.path === "/";
  return {
    meta: [
      { title: home ? NAME : `${page.title} · ${NAME}` },
      { name: "description", content: page.description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: NAME },
      { property: "og:title", content: home ? NAME : page.title },
      { property: "og:description", content: page.description },
      { property: "og:url", content: ORIGIN + page.path },
      { property: "og:image", content: `${ORIGIN}/brand/pfp-social-card.png` },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: `The ${NAME} mark: two leaves on one stem, with a hole where they meet.` },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "canonical", href: ORIGIN + page.path },
      ...(page.twin ? [{ rel: "alternate", type: "text/markdown", href: page.twin }] : []),
    ],
  };
}
