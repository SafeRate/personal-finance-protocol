import { useRouter } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { routable } from "#/lib/links";

/** A plain click on a link the router can show, as opposed to one meant for a new tab or a download. */
export const plainClick = (e: MouseEvent | globalThis.MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented;

/**
 * A link to a page of this site, by its address. It is a real link, so it works before the page's scripts load. Once
 * they have, the router shows the page without loading a new document, where the page allows it.
 */
export function SiteLink({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const router = useRouter();
  return (
    <a
      href={href}
      {...rest}
      onClick={(e) => {
        if (!plainClick(e) || !routable(href)) return;
        e.preventDefault();
        router.navigate({ href });
      }}
    />
  );
}
