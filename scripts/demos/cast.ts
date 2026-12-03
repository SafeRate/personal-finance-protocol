/**
 * The cast: the companies in the demo stories and the videos made from them.
 *
 * They are the institutions of the conformance fixtures (conformance/licenses.json), with their ids, kinds, licenses
 * and plainly fake license numbers kept, under names a reader can tell apart. Each name says what the company is, and
 * each is a thing that can be drawn, so that a video can show a company by a simple mark. The fixtures keep their own
 * names: tests and the specification's examples read those.
 *
 * Every name is invented. A web search on 2026-12-02 found no bank or lender using any of them. One search each cannot
 * rule that out, so a name should be searched again, and against the licensing registries, before the site is public.
 */
import { readFileSync } from "node:fs";

/** A fixture institution's id, and the legal name the stories give it. */
const NAMES: Record<string, string> = {
  "example:inst_first_bank": "Pine Tree Bank, N.A.",
  "example:inst_chicago_broker": "Copper Kettle Mortgage Brokers LLC",
};
/** Companies a story adds to the fixture's: a broker that answers by email, and a lender with no license in the shopper's state. */
export const EMAIL_BROKER = "Paper Lantern Home Loans LLC", UNLICENSED_LENDER = "Snowshoe Lending Inc";
/** The service a shopper's agent signs in to. */
export const PUBLISHER_NAME = "Weathervane Loan Marketplace";

type Fixture = { institutions: { id: string; legalName: string }[] } & Record<string, unknown>;
/** The licenses fixture, as the stories use it: every institution under its cast name. */
export function cast() {
  const fixture = JSON.parse(readFileSync("conformance/licenses.json", "utf8")) as Fixture;
  for (const id of Object.keys(NAMES)) if (!fixture.institutions.some((i) => i.id === id)) throw new Error(`the cast names ${id}, which conformance/licenses.json no longer has`);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the stories read the fixture loosely, as the tests do
  return { ...fixture, institutions: fixture.institutions.map((i) => NAMES[i.id] ? { ...i, legalName: NAMES[i.id] } : i) } as any;
}
/**
 * A company's mark: a drawing in site/marks/, one shape that takes the color of the text around it. Each was drawn
 * for this project by an image model on a maintainer's own machine and traced to a vector, then stripped of the
 * generator's notes.
 *
 * A person has a portrait: a flat cartoon drawing with a face, in its own colors, drawn by the same model and kept as
 * a small picture, since tracing a face to a vector blotched it. The clothing is in the site's accent hue. Each is
 * invented and is nobody's likeness.
 *
 * An agent is not a person, so it has no portrait. It has a mark of its own: a robot with no human features and a
 * sprout for an antenna, drawn by hand in the brand mark's leaf shape, with nothing generated or traced.
 */
const MARKS: Record<string, string> = { "example:inst_first_bank": "pine-tree", "example:inst_chicago_broker": "kettle", "example:inst_email_broker": "lantern",
  "example:inst_wi_lender": "snowshoe", "example:pub_market": "weathervane", "agent:muse": "agent" };
const PORTRAITS: Record<string, string> = { "example:pat": "pat", "example:sam": "sam", "example:lo_jane": "jane", "example:listing_agent": "sellers-agent" };
/**
 * The picture of a party, as markup to put in a page, when it has one: a company's mark as inline SVG, or a person's
 * portrait as an image that carries its own data, so a page needs no other file to show it.
 */
export const markOf = (partyId: string): string | undefined =>
  MARKS[partyId] ? readFileSync(`site/marks/${MARKS[partyId]}.svg`, "utf8").trim()
  : PORTRAITS[partyId] ? `<img data-portrait alt="" src="data:image/png;base64,${readFileSync(`site/marks/${PORTRAITS[partyId]}.png`).toString("base64")}">`
  : undefined;

/** Every name the cast gives, for the checks that hold the stories to them. */
export const CAST_NAMES = [...Object.values(NAMES), EMAIL_BROKER, UNLICENSED_LENDER, PUBLISHER_NAME];
