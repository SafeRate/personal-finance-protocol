import { Fragment } from "react";

/**
 * An operation's REST binding: the method, then the path, which breaks only after a slash, so neither a placeholder
 * such as `{applicationId}` nor a name such as `closing-disclosures` is split across two lines. A copy of it is the
 * path whole.
 */
export function Rest({ method, path }: { method: string; path: string }) {
  const parts = path.split("/").slice(1);
  return (
    <span className="op-rest">
      <span className="op-method">{method}</span>{" "}
      <code>
        {parts.map((part, i) => (
          // a path's parts are in a fixed order and can repeat, so each is known by its place
          <Fragment key={`${i}/${part}`}>
            <span>/{part}</span>
            {i < parts.length - 1 ? <wbr /> : null}
          </Fragment>
        ))}
      </code>
    </span>
  );
}
