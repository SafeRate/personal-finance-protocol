/** Whether the router can show this address itself: a page of this site, as opposed to a file or another site. */
export function routable(href: string): boolean {
  if (!href.startsWith("/") || href.startsWith("//")) return false;
  // a file, such as a schema or a page's markdown twin
  return !/\.[a-z0-9]+$/i.test(href.split(/[?#]/)[0]);
}
