# The design of Upwind

What to read before you draw, write or build anything a reader sees: the site, the documentation, the README, a release. It is written for people and coding agents alike.

- `tokens.css`, `palette.ts`: colours, type, spacing, corners. General; nothing in them is about Upwind.
- `upwind/`: what makes it Upwind: the mark, the boundary, the sand, and the card every picture is made from.

## What a reader should remember

A black field that breaks into sand. The rest is quiet, so that one thing is seen.

1. **The mark** is one sheet bent into a U, next to the word Upwind in Geist. `components/brand/mark.tsx` draws it.
2. **The boundary** is a straight 45° run and then the arc of the mark. `upwind/boundary.ts` holds its three proportions: a page, stacked fields, a card.
3. **The sand** is single grains of one colour. A field ends by thinning into it, and wind ripples are drawn with it. `upwind/sand.ts` draws the grains, and `upwind/pieces.ts` says what each canvas on a page shows.
4. **The vertical label** is the title slip of a woodblock print. It names something real: a step, a part of the documentation, a version. `components/brand/label.tsx`.

## Decided

- The name is Upwind in every language. It is never translated or written in kanji.
- Latin and code are Geist and Geist Mono. Japanese is Noto Sans JP.
- Black, white and grey. Green, amber and red only say what a state means, beside a word and an icon that say it too.
- Corners are square. A circle is a step's number.
- Pictures are still. Nothing drawn in sand moves.
- The everyday picture is wind ripples. A print from Hokusai's _Thirty-six Views of Mount Fuji_ is for a release that should stop somebody scrolling, and not for every one.

## Do and don't

| Do                                                                     | Don't                                                             | Because                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| Put text on a flat field                                               | Set text over the ripples, the sand or an edge                    | A picture is not worth a word nobody can read             |
| Let the sand end before the text starts                                | Let grains fall behind a line of text                             | The same                                                  |
| Say one thing on one field                                             | Line up cards with shadows and rounded corners                    | The page should look sorted at a glance                   |
| Draw with grains, more or fewer of them                                | Fill an area with evenly spaced lines or a repeating pattern      | Even stripes over a large area are uncomfortable to watch |
| End a field with the 45° run, the arc and sand                         | Invent another outline, or cut a field off with an ornament       | One shape, everywhere, is what gets remembered            |
| Put a real name on a vertical label, second only to the headline       | Use kanji as decoration, or a label with nothing to name          | It works because it is a label                            |
| Choose a picture about wind or water                                   | Make people or scenery with no link to Upwind the main thing      | The picture competes with what the page says              |
| Rule rows off with a hairline; frame what holds something with 1px ink | Add a grey box, a tint, a gradient or a shadow to separate things | Space and lines already do it                             |

## Who a page is for

Most readers hand the work to a coding agent, and read as little as they can. A page is built for that, and is still a page a person can judge at a glance.

- **The first screen says what Upwind is.** A Next.js adapter, and where the app runs. No slogan in its place: a reader who cannot tell what it is leaves.
- **One filled button to a screen**, and it hands the page's task to the reader's agent: it copies a prompt. Running it by hand is a text link beside it.
- **A prompt says where to stop.** What to read, what to run, what to report, and what not to touch. The first prompt for an existing app diagnoses and edits nothing. The whole prompt is on the page, readable before it is copied and without JavaScript.
- **Nothing on the page pretends to be a result.** A copy is a copy: the page says where to paste it, and never "checked" or "ready". A sample of a reply is labelled as its shape.
- **Order is the explanation.** What matters most comes first and largest; a section that needs a label to be understood needs restructuring instead. Details live in the documentation, and every list on the landing page links there (`lib/landing.ts`).
- **Write short and straight.** One fact to a sentence, the verb in it. In Japanese, end a sentence with its verb: a noun left hanging at the end of a line reads as a slogan. The same for both languages: say what happens after a click.

## Building a page

- **Landing page.** The route is a list, `STEPS` in `app/[locale]/page.tsx`. Its field, its sand and where each step stands follow from the list. Below it, `Ledger` sections stand on plain paper: label, heading, one paragraph, ruled rows.
- **Documentation.** The sidebar's field has the boundary but no sand, because a reader works beside it all day. The one picture on a page is the link to the next page.
- **Narrow screens.** Fields are stacked and joined by `Crest`. Where there is no room beside the words, drop the picture, not the words.
- **Dark.** The field stays the darkest thing on the page. Over ripples its sand is black; over plain dark paper it is light, and there is less of it.
- **Words.** Say what a command does and what comes out. Every claim is one the documentation backs.

## Pictures

One template, `upwind/card.ts`, draws the Open Graph card, the README's banners and releases. Change the template, never a picture.

```bash
node scripts/brand/render.mjs        # banners and icons, in place
node scripts/brand/render.mjs release --version 0.8.0 \
  --en "Migrate, inspect,|deploy." --ja "移行し、確かめ、|デプロイする。"
```

Add `--print great-wave` or `--print ejiri` for a release that should carry a print. Both are public domain, from The Metropolitan Museum of Art's Open Access collection, _The Great Wave off Kanagawa_ and _Ejiri in Suruga Province_.

## Checking

1. `node scripts/brand/check.mjs` finds what a machine can: a colour that is not a token, a rounded corner, a shadow, too little contrast, the name in kanji, a character the card has no font for.
2. `node scripts/brand/render.mjs --check` finds a picture that is not what the template draws.
3. Look. Wide and narrow, English and Japanese, light and dark. At arm's length on a phone, does the sand sit still? Is any word touching a grain? Passing the first two is not done.

A new picture, a new headline or an exception to this page is a maintainer's decision. When one is made, change this page in the same pull request and say why.
