# Brand

Status: adopted on the `simulator` branch, 2026-12-02. This file is the identity: the mark, the wordmark, the colors and
the type. site/DESIGN.md has the rules for pages, demos and videos, and it points here for these four things.

## 1. The story

The mark is a seedling: two leaves on one stem.

- **The two leaves** are the two parties to a deal: a person and a provider. They are the same size, so neither looks
  ranked above the other.
- **The stem** is the protocol: the schemas, consents, mandates and signatures both parties stand on. It belongs to
  neither of them.
- **The hole** is the point where the leaves meet. That is where an agreement is signed: a consent, a mandate, two
  borrowers' two signatures. It is cut out of the mark, like the punch in a sealed document.
- **A seedling** because the standard is young, before 1.0, and grows by contribution.

The single-color mark is the logo. A two-tone mark, one leaf canopy and one sprout, is for diagrams and videos that show
the two parties apart. It is never the logo, so the parties never look ranked.

## 2. The mark

The mark is drawn on a 64-unit grid from circle arcs and straight lines. It is one path with an even-odd fill:

```
M10 14H18A14 14 0 0 1 32 28A14 14 0 0 1 46 14H54V22A14 14 0 0 1 40 36H36V54H28V36H24
A14 14 0 0 1 10 22ZM32 29a3 3 0 1 0 0 6a3 3 0 1 0 0-6Z
```

| Part | Geometry |
| --- | --- |
| Each leaf | A 22 by 22 square with two opposite corners rounded at radius 14 |
| The leaves | Mirror images, touching at the center line |
| The hole | A circle of radius 3, its top edge 1 unit below the point where the leaves meet |
| The stem | 8 units wide, 18 units below the leaves |
| Visual bounds | x 10 to 54, y 14 to 54: 44 wide, 40 tall |

- **Clear space** on every side is two stem widths: 16 units on the grid.
- **Smallest size:** the mark 24 pixels tall, or 16 pixels as a favicon. Below 24 the hole closes up, and the mark reads
  as a plain sprout. That is accepted at favicon size only.
- The mark takes one color: canopy on paper, leaf on night, or paper on canopy.

Don't:

- Draw a dot or a head between the leaves. A figure with leaf arms and a round head is a common stock logo.
- Add an outline, a gradient, a shadow or a second green inside the logo.
- Rotate it, stretch it, or move the hole.
- Set it on a photograph or a pattern.

## 3. The wordmark

The wordmark is the name in lowercase, "personal finance protocol", in Inter Tight 500, tracked −0.025em. In the logo
files the letters are outlines, so no file depends on the font being installed.

- In copy, the name is written in full with capitals: Personal Finance Protocol. Lowercase is for the wordmark only.
- The site header sets the wordmark live in the same face and tracking, next to the mark.
- **Stacked lockup:** the mark above the name on two lines, "personal finance" and "protocol", centered. For covers,
  title cards and the social card.
- **Horizontal lockup:** the mark beside the name on one line. For the site header, documents and footers.

## 4. Color

Each color is a part of the plant or the page it grows on.

| Name | Hex | OKLCH | Role |
| --- | --- | --- | --- |
| Canopy | #2E6B4E | 0.479 0.080 161 | The mark, links, the primary button. The one accent. |
| Sprout | #9DC4A8 | 0.784 0.057 154 | The second leaf in diagrams, and fills with ink text or none. Never text: 1.74 to 1 on paper. Never under canopy text: 3.27 to 1. |
| Sprout tint | #D7EFE0 | 0.930 0.032 158 | The site's tint: behind a chosen control, a known fact in a ledger and the "Eligible" label. Pale enough to carry canopy text. |
| Paper | #F6F3EA | 0.964 0.012 92 | The page in the light theme. |
| Ink | #17201B | 0.233 0.016 161 | Text, tinted toward canopy. |
| Night | #111A15 | 0.207 0.017 160 | The page in the dark theme, and the logo's dark ground. |
| Leaf | #8FCBA5 | 0.791 0.082 156 | The accent and the mark in the dark theme. |
| Sprout shade | #193124 | 0.290 0.040 158 | The tint in the dark theme: the same places, under ink or leaf text. |
| Soil | #8A5A3B | 0.513 0.078 53 | Print and slides only. Not on the site, where its hue would sit beside the warning labels. |

| Pair | Contrast |
| --- | --- |
| Ink on paper | 15.03 to 1 |
| Canopy on paper | 5.69 to 1 |
| Paper on canopy | 5.69 to 1 |
| Leaf on night | 9.52 to 1 |
| Ink on sprout tint | 13.73 to 1 |
| Canopy on sprout tint | 5.19 to 1 |
| Leaf on sprout shade | 7.45 to 1 |

The ratios are WCAG 2 contrast computed from the hex values. The site's tokens in `site/style.css` are these colors in
`oklch()`, and `scripts/design-checks.ts` checks every text pair at 4.5 to 1 in both themes when the site is built.
The figures for the tint and the shade are that check's own.

The tint and the shade are sprout's green made paler and darker, with the hue drawn four degrees toward canopy. They
are the token `--accent-soft`. Sprout itself is too deep to sit under canopy text, so the site's fills use the tint.
On the primary button the text is paper on canopy, and night on leaf in the dark theme.
The stability label "stable" is blue, so a label is never mistaken for a link.

## 5. Type

| Role | Face | Weights |
| --- | --- | --- |
| Wordmark | Inter Tight | 500 |
| Headings: h1 and h2 | Inter Tight | 600 |
| Text, h3 and smaller headings, buttons, labels | Inter | 400, 500, 600, and 400 italic |
| Code, field names, operation names | IBM Plex Mono | 400, 500, 600 |

- Inter Tight is Inter drawn with tighter spacing for large sizes, so the headings and the text are one family.
- IBM Plex Mono stays for code. Its shapes differ from Inter's, so code reads as code at a glance.
- All three are under the SIL Open Font License 1.1. The site serves them itself from `@fontsource` packages and loads
  nothing from another origin.
- Sizes and the rest of the type rules are in site/DESIGN.md, section 4.

## 6. Files

All in `site/brand/`. The build copies them to `/brand/` on the site, and the icon and favicons to the site's root.

| File | Use |
| --- | --- |
| `pfp-mark.svg`, `pfp-mark-dark.svg` | The mark in canopy, and in leaf for dark grounds |
| `pfp-mark-currentcolor.svg` | The mark in the color of the text around it |
| `pfp-lockup-stacked.svg`, `-dark.svg` | Stacked lockup |
| `pfp-lockup-horizontal.svg`, `-dark.svg` | Horizontal lockup |
| `pfp-icon.svg`, `pfp-icon-512.png` | App icon: the mark in paper on a canopy rounded square |
| `favicon.ico`, `apple-touch-icon.png` | Favicons at 16, 32 and 180 pixels |
| `pfp-social-card.svg`, `.png` | Link preview, 1200 by 630 |

`site/badges/runs-on-pfp.svg` is the badge a listed provider puts on its own site: the mark and "Runs on PFP" in paper on
canopy, so it reads on a light or dark page. `runs-on-pfp-light.svg` is the quieter one for a light page: the mark in canopy and
the words in ink, on white with a thin line around it. Their letters are outlines of Inter Tight 500. The build copies them to
`/badges/`, addresses other sites point at, so the files keep their names.

## 7. Where it came from

The direction was explored with an image model on a maintainer's own machine. The mark was then drawn by hand from
circles and lines; no generated image was traced or included. The wordmark is set in Inter Tight. A short web search on
2026-12-02 found no logo with the same construction. That was not a trademark search.

## 8. Open

1. Whether the name or the mark is registered as a trademark, and a clearance search before that.
2. A drawing made for 16 pixels, with a larger hole or none.
3. Whether the short form "pfp" in the phone-width header stays (site/DESIGN.md section 17).
