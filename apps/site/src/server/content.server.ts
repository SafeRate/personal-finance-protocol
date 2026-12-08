// The site's content, as the content build left it (scripts/site/build.ts, run by the plugin in vite.config.ts).
// Each file is read as text and parsed the first time it is asked for, so TypeScript is not asked to infer a type
// from megabytes of JSON and a request pays only for what it reads. This module is for the server only: the content is
// far too large to send to a browser all at once.
import type {
  Capabilities,
  Capability,
  Changelog,
  Check,
  Demos,
  Doc,
  Explorer,
  Fields,
  Home,
  Index,
  Registry,
  Schema,
  Schemas,
  SearchItem,
  Story,
  Validator,
  Videos,
} from "#/model";
import capabilitiesRaw from "../generated/capabilities.json?raw";
import changelogRaw from "../generated/changelog.json?raw";
import checkRaw from "../generated/check.json?raw";
import demosRaw from "../generated/demos.json?raw";
import docsRaw from "../generated/docs.json?raw";
import fieldsRaw from "../generated/fields.json?raw";
import homeRaw from "../generated/home.json?raw";
import indexRaw from "../generated/index.json?raw";
import registryRaw from "../generated/registry.json?raw";
import schemasRaw from "../generated/schemas.json?raw";
import searchRaw from "../generated/search.json?raw";
import searchFieldsRaw from "../generated/search-fields.json?raw";
import videosRaw from "../generated/videos.json?raw";

const parsed = <T>(raw: string) => {
  let value: T | undefined;
  return () => {
    value ??= JSON.parse(raw) as T;
    return value;
  };
};

export const index = parsed<Index>(indexRaw);
/** The pages written in markdown, by address. */
export const docs = parsed<Record<string, Doc>>(docsRaw);
export const home = parsed<Home>(homeRaw);
export const check = parsed<Check>(checkRaw);
/** The field dictionary, as data: its fields in their groups, and the message codes. */
export const fields = parsed<Fields>(fieldsRaw);
/** The registry, as data: its records by kind, with what its README says of each. */
export const registry = parsed<Registry>(registryRaw);
export const schemas = parsed<{ index: Schemas; records: Record<string, Schema> }>(schemasRaw);
export const capabilities = parsed<{ index: Capabilities; items: Record<string, Capability> }>(capabilitiesRaw);
export const demos = parsed<{ index: Demos; stories: Record<string, Story>; explorer: Explorer; validator: Validator }>(
  demosRaw,
);
export const videos = parsed<Videos>(videosRaw);
export const changelog = parsed<Changelog>(changelogRaw);
/** What the site's search looks through: every page and the sections of those that have them (scripts/site/search.ts). */
export const search = parsed<SearchItem[]>(searchRaw);
/** Every field of every schema and every attribute, which the search page finds for the words asked (0.76.0). */
export const searchFields = parsed<SearchItem[]>(searchFieldsRaw);
/** Both, joined once rather than for every search. */
let joined: SearchItem[] | undefined;
export const searchAll = () => (joined ??= [...search(), ...searchFields()]);
/** The start of the first story, for the home page. */

/**
 * Long text the server writes into a page as HTML and nowhere else (lib/once.ts): a document's, by "doc:" and its
 * address, or a release's, by "release:" and the id of its heading.
 */
export function htmlOf(key: string): string {
  const at = key.indexOf(":"),
    kind = key.slice(0, at),
    id = key.slice(at + 1);
  if (kind === "doc") return Object.hasOwn(docs(), id) ? (docs()[id].html ?? "") : "";
  if (kind === "release") return changelog().releases.find((r) => r.id === id)?.html ?? "";
  return "";
}
