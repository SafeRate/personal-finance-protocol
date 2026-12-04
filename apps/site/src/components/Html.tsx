import type { HTMLAttributes, JSX } from "react";
import { useRoutedLinks } from "./Prose";

/**
 * Text the content build rendered from a line of markdown, in the element named. The build made it from the
 * repository's own files, so it is trusted as the rest of the page is.
 */
export function Html({
  as: Tag,
  html,
  ...rest
}: { as: keyof JSX.IntrinsicElements; html: string } & HTMLAttributes<HTMLElement>) {
  const onClick = useRoutedLinks();
  // @ts-expect-error every element named here takes these attributes; TypeScript can't tell that from a union of tags
  return <Tag {...rest} dangerouslySetInnerHTML={{ __html: html }} onClick={onClick} />;
}
