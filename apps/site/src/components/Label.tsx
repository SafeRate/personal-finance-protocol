import { STABILITY } from "#/lib/words";
import type { Stability } from "#/model";

/** How settled a record type is, as a label. */
export const Label = ({ stability }: { stability: Stability }) => (
  <span className={`label ${stability}`}>{STABILITY[stability]}</span>
);
