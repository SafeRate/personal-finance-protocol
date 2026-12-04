import { useRouter } from "@tanstack/react-router";
import { type HTMLAttributes, type MouseEvent, useMemo } from "react";
import { routable } from "#/lib/links";
import { plainClick } from "./SiteLink";

/**
 * A block of code's Copy button, which the content build writes into the HTML (scripts/site/markdown.ts): it copies
 * the block's text, as it was written, and says so for two seconds.
 */
function copySnippet(button: Element) {
  const code = button.closest("figure")?.querySelector("pre code");
  if (!code || !navigator.clipboard) return;
  navigator.clipboard.writeText((code.textContent ?? "").replace(/\n$/, "")).then(
    () => {
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = "Copy";
      }, 2000);
    },
    () => {},
  );
}

/**
 * For an element whose content is HTML the content build rendered. Its links are plain HTML, so a click on one that
 * the router can show is handed to the router, and a block of code's Copy button copies it. The click is only listened
 * for here: the links and buttons inside are what a keyboard reaches.
 */
export function useRoutedLinks() {
  const router = useRouter();
  return (e: MouseEvent<HTMLElement>) => {
    const copy = e.target instanceof Element ? e.target.closest(".snippet-copy") : null;
    if (copy) return copySnippet(copy);
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    const href = a?.getAttribute("href");
    if (!a || !href || href.startsWith("#") || a.hasAttribute("target") || a.hasAttribute("download")) return;
    if (!plainClick(e) || !routable(href)) return;
    e.preventDefault();
    router.navigate({ href });
  };
}

/** Text the content build rendered from markdown, in an <article> or the element named. */
export function Prose({
  html,
  as: Tag = "article",
  ...rest
}: { html: string; as?: "article" | "div" } & HTMLAttributes<HTMLElement>) {
  const onClick = useRoutedLinks();
  const inner = useMemo(() => ({ __html: html }), [html]);
  return <Tag {...rest} dangerouslySetInnerHTML={inner} onClick={onClick} />;
}
