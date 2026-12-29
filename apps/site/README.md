# The website, as an app

personalfinanceprotocol.org on [TanStack Start](https://tanstack.com/start), built to run as a Cloudflare Worker,
`pfp-site` (`pfp-site-staging` on staging). It has no route: `workers/api` keeps the bare domain and hands it every page
request over a service binding. Until `workers/api` is deployed with that binding, the live site is still the old build
(`scripts/build-site.ts`) that `workers/api` serves as static files.

## Run it

```sh
bun install --frozen-lockfile   # at the repository's root
cd apps/site
bun run dev                     # http://127.0.0.1:4323, on this machine only
```

- `bun run build` builds the Worker and its files into `dist/`.
- `bun run preview` serves that build, with the security policy the live site would send.
- `bun run check` reads every page from a running copy and checks its links and anchors.
- `bun run typecheck` and `bun run lint` check the code.

## Where a page comes from

`scripts/site/build.ts` is the content build. It turns the repository's own documents, schemas and reference code into
data, and plays the demo stories, so the site can't drift from the spec. The plugin in `vite.config.ts` runs it before
the app starts or builds. It leaves two things here, neither of which is committed:

- `src/generated/`: every page as data. `scripts/site/model.ts` says what each kind of page holds.
- `.generated/public/`: the files served as they are, such as the JSON Schemas, the fonts, the kit and each page's
  markdown twin.

The registry's page lists the published limit tables, which are not kept in git. With none in `registry/limits/` the
content build stops and says so: `bun run scripts/fetch-registry.ts` downloads them, and `bun run test` does that by
itself when they are missing.

Every page is a route in `src/routes/`, rendered by components:

| Address | Route | What it renders |
| --- | --- | --- |
| `/` | `index.tsx` | `site/pages/home.md`, in its parts: words and links, with nothing to press and no JSON |
| `/spec/` and the other documents | `$.tsx` | a document of the repository, as HTML, between the list of documents and its own sections |
| `/fields/` | `fields.tsx` | the field dictionary as data, from the definitions `FIELDS.md` is generated from: grouped, filtered, an address for each field |
| `/directory/`, `/directory/<domain>/` | `directory.tsx`, `directory_.$domain.tsx` | `site/pages/directory.md` with the live directory, and one domain's listing, both read from the registry in the browser. A domain's page is the address a badge links to, and isn't indexed |
| `/registry/` | `registry.tsx` | the registry as data: its records by kind from `registry/`, with what `registry/README.md` says of each and the lookup API's requests from `workers/api/README.md` |
| `/changelog/` | `changelog.tsx` | `CHANGELOG.md`, release by release, with a feed at `/changelog.xml` |
| `/check/` | `check.tsx` | `site/pages/check.md`, with its two forms as components |
| `/schemas/`, `/schemas/<name>/` | `schemas/` | the record types, from `json-schema/` and the conformance suite |
| `/spec/<version>/`, `/spec/<version>/<capability>/` | `spec/$version/` | the capabilities and their operations, from `src/protocol/protocol.ts`, with what each requires from the specification's table of operations (`scripts/site/capabilities.ts`) |
| `/demos/`, `/demos/<story>/` | `demos/` | the recorded stories, with stepping, views and the ledger |
| `/demos/explorer/`, `/demos/validator/` | `demos/` | the two tools, which run in the browser |
| `/videos/` | `videos.tsx` | each narration, and its video when the files were made |

A page's data is fetched by a server function. The server sends a document's text, and a release's, once, as HTML. A
browser asks for it only when the router shows a page it has no document for (`src/lib/once.ts`).

## What changes show, and how fast

- A component or a stylesheet (`src/`, `site/style.css`, `site/demo.css`): at once, with no reload.
- A document, a page in `site/pages/`, a story or the protocol's code: the content is rebuilt, which takes about a
  second, and the page reloads.

## Styles

The site's look is `site/style.css` and `site/demo.css`, which `site/DESIGN.md` governs. Tailwind is here too, for new
work. Its utilities carry the prefix `tw:`, because the site's class names were chosen without Tailwind in mind.

## Lighthouse

Run against `bun run preview`, at Lighthouse's phone setting, on 2026-12-03: accessibility, best practices and SEO were
100 on all fourteen pages checked, and performance was 100 on eleven. The specification and a story scored 97 and the
changelog 93: each is a large document, and the local preview sends it uncompressed, which the live host would not.

## Without scripts

Every page is rendered on the server and reads without scripts. A story is then its whole transcript, with the ledger
as it stands after the last step (`src/noscript.css`). The tools say that they need scripts, and where to read the same
thing without them.

## Before it can replace the live site

- **How it shares the domain.** `workers/api` keeps the bare domain: it answers the manifest, the UCP documents and
  `security.txt` itself, runs the password gate, and hands every other request to this app over the service binding
  `SITE`. It keeps adding CORS, HSTS and `nosniff`, and `noindex` and `no-store` while gated, and passes the app's own
  security policy through, since that policy names a nonce made for each response (`src/start.ts`). Its setting
  `SITE_SOURCE` set to `"files"` serves the old build instead, without a redeploy of the app.
- **Deploying.** `scripts/deploy-site.ts staging|production`, under the `personal-finance-protocol-api` Doppler token:
  the content build, the app built for that environment, then `wrangler deploy`. `scripts/deploy-data.ts` runs it
  before it deploys `workers/api`, since a binding needs its Worker to exist. Nothing has been deployed yet.
- **Both Workers on one machine.** Build the app, then from the repository's root run this app's Wrangler (the root's,
  4.160, is too old for the compatibility date): `apps/site/node_modules/.bin/wrangler dev -c workers/api/wrangler.jsonc
  -c apps/site/dist/server/wrangler.json --ip 127.0.0.1 --port 4325 --local-upstream personalfinanceprotocol.org
  --var SITE_PASSWORD:<a test value>`. `bun run scripts/site/check.ts http://127.0.0.1:4325` checks every page through
  both, with `--var SITE_PUBLIC:true` in place of the password.
- **The videos.** `scripts/build-videos.ts` takes its frames from this app: it builds it, serves it with `vite preview`
  on a free port, and puts a server of its own in front that answers the title and end cards and passes the rest to
  the app, so the cards take the app's stylesheet and the app gains no route. It writes the files to `out/videos/`,
  which isn't in git. `scripts/deploy-videos.ts staging` uploads them to R2 (the data bucket, under `media/`) and
  records each in `site/videos/published.json`, committed, with its length and caption times; `workers/api` serves
  them at `/media/<name>`, where a name carries its content's hash. A deployed build (`PFP_SITE_DEPLOY`, set by
  `scripts/deploy-site.ts`) shows only the published videos and copies none into the app; a build here also shows a
  render not yet published, and copies the files it shows into `/media/` so they play offline.
  `scripts/deploy-data.ts` uploads any published file a bucket lacks before it deploys, so production follows staging.
- **The old build.** `scripts/build-site.ts`, the page scripts in `site/` and the HTML in `site/pages/check.md` stay
  until the switch, so the live site keeps building.
