# The design of Upwind

What to read before you draw, write or build anything a reader sees: the site, the documentation, the README, a release. It is written for people and coding agents alike.

- `tokens.css`, `palette.ts`: colours, type, spacing, corners. General; nothing in them is about Upwind.
- `upwind/`: what makes it Upwind: the mark, the boundary, the sand, and the card every picture is made from.

## What a reader should remember

A black field that breaks into sand. The rest is quiet, so that one thing is seen.

1. **The mark** is one sheet bent into a U, next to the word Upwind in Geist. `components/brand/mark.tsx` draws it.
2. **The boundary** is a straight 45° run and then the arc of the mark. `upwind/boundary.ts` holds its three proportions: a page, stacked fields, a card.
3. **The sand** is single grains of one colour. A field ends by thinning into it, and wind ripples are drawn with it. `upwind/sand.ts` draws the grains, and `upwind/pieces.ts` says what each canvas on a page shows.
4. **The vertical label** is the title slip of a woodblock print. It names something real, a part of the documentation or a version, in the page's own language and no other. A section that a heading already names gets none. `components/brand/label.tsx`.

## Decided

- The name is Upwind in every language. It is never translated or written in kanji.
- Latin and code are Geist and Geist Mono. Japanese is Noto Sans JP.
- Black, white and grey. Green, amber and red only say what a state means, beside a word and an icon that say it too.
- Corners are square. A circle is a step's number.
- Pictures are still. Nothing drawn in sand moves.
- The everyday picture is wind ripples. A print from Hokusai's _Thirty-six Views of Mount Fuji_ is for a release that should stop somebody scrolling, and not for every one. The landing page carries one, at its foot, drawn as sand on the field (`components/brand/print.tsx`); no other page does. The mascot is cut by the edge of the field under it, large, and never set down on a picture.

## Do and don't

| Do                                                                     | Don't                                                             | Because                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| Put text on a flat field                                               | Set text over the ripples, the sand or an edge                    | A picture is not worth a word nobody can read             |
| Let the sand end before the text starts                                | Let grains fall behind a line of text                             | The same                                                  |
| Say one thing on one field                                             | Line up cards with shadows and rounded corners                    | The page should look sorted at a glance                   |
| Draw with grains, more or fewer of them                                | Fill an area with evenly spaced lines or a repeating pattern      | Even stripes over a large area are uncomfortable to watch |
| End a field with the 45° run, the arc and sand                         | Invent another outline, or cut a field off with an ornament       | One shape, everywhere, is what gets remembered            |
| Put a real name on a vertical label, second only to the headline       | Use kanji as decoration, or a label that repeats a heading        | It works because it is a label                            |
| Choose a picture about wind or water                                   | Make people or scenery with no link to Upwind the main thing      | The picture competes with what the page says              |
| Rule rows off with a hairline; frame what holds something with 1px ink | Add a grey box, a tint, a gradient or a shadow to separate things | Space and lines already do it                             |

## Who a page is for

Most readers hand the work to a coding agent, and read as little as they can. A page is built for that, and is still a page a person can judge at a glance.

- **The first screen has four parts, in this order.** What Upwind is: "The open-source Next.js adapter.", the same line in both languages and on every banner, card and release picture. Where it runs and what the reader keeps. One button. One line that takes the fear out of pressing it. Until the product is widely known, say what it is before anything clever: a reader who cannot tell what it is leaves.
- **Upwind is not one host's.** It runs on Cloudflare Workers, on a Node.js server and on hosts that take the bundle. Name the hosts in the second line and in the guides, not in the headline.
- **Under the first screen, answer "Why Upwind?"** for a reader who knows OpenNext and vinext: the reasons, then what was measured, with its date, its versions and a link to the method. A claim stands beside its evidence or is left out.
- **One control hands a prompt over.** It is one filled button: the agents' marks in it say who the prompt is for, and a press copies it (`components/landing/agent-button.tsx`). One to a screen. A choice between prompts is a list of words, not a row of buttons. The prompt is folded away until it is asked for, and says where to stop: what to read, what to run, what to report and what not to touch.
- **Say nothing the page already shows.** No sentence that describes the list under it, no label that repeats a heading, no note on a choice the reader can see.
- **Set a list in space, not in rules.** Rows are told apart by their weight and the room between them. A link is told from text by its weight and its arrow, and is underlined when pointed at. Rules and frames are for controls.
- **The action that matters most looks it.** The star on GitHub and the prompt are the largest controls of their sections; the rest sit together as one quieter group.
- **The first screen says what Upwind does, then what it asks of the reader.** Under the headline: which hosts it builds for and through which API, and on a line of its own, that no code changes and `next build` works as before (decided 2026-12-25; it opened with the reader's `next build` before).
- **Each other reader has one door, at the end of the section they are reading.** Agencies leave from “Is your app supported?”, and who runs a hosting platform from the commands, after `deploy`. The two pages answer different questions and do not share a link.
- **Order is the explanation.** What matters most comes first and largest. Details live in the documentation, and every list on the landing page links there (`lib/landing.ts`).
- **Write short and straight.** One fact to a sentence, the verb in it. In Japanese, end a sentence with its verb: a noun left hanging at the end of a line reads as a slogan.

## Building a page

- **Landing page.** The route is a list, `STEPS` in `app/[locale]/page.tsx`. Its field, its sand and where each step stands follow from the list. Below it, `Ledger` sections stand on plain paper: a heading and what a reader looks up under it.
- **The bar.** The repository is GitHub's mark and how many have starred it, with no frame (`lib/github-stars.ts` asks GitHub from the server, once an hour; with no answer the mark stands alone). The bar says “Docs” in both languages, so that the count fits on a Japanese phone too; below 360px it gives way before the bar breaks into two lines.
- **Documentation.** The sidebar's field has the boundary but no sand, because a reader works beside it all day. The one picture on a page is the link to the next page.
- **Narrow screens.** Fields are stacked and joined by `Crest`. Where there is no room beside the words, drop the picture, not the words.
- **Dark.** The field stays the darkest thing on the page. Over ripples its sand is black; over plain dark paper it is light, and there is less of it. Light sand is an outline, so it never lies along a straight line between two sections: under a stacked field it comes up with the field's depth, and ripples under a black field come up from the line.
- **No sand ends on a straight line.** A picture's sand thins to nothing before the edge of its canvas, at the top as at the foot. A row of grains that stops on a line reads as a picture torn off (decided 2026-12-25).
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

## The check panel

The landing page and the documentation overview open with the same panel (`src/components/check-panel.tsx`, text in `src/content/check.ts`). What it shows and what lands on the clipboard are one string, so nothing is added out of sight. The panel has no heading in sight and no line on what comes back: where a prompt goes needs no telling, and the prompt says what it reports (decided 2026-12-25; the heading is still there for a screen reader). What a copy does say is the one thing that is not obvious, that the app has to be open, and a prompt that makes a new app does not say it. On the documentation overview the prompt stands open. On the landing page it is folded under the button, behind “Show the prompt”, as the goal picker's is: open above the button it was the first thing a phone showed, a box of text before the one thing to press (decided 2026-12-25). One switch in the same place turns it into the commands that do the same read-only check, and a refused copy selects the text for the reader to copy by hand. No other place on these pages opens with the check. Two repeat it lower down: the goal picker under “Agents”, where the check is the first of the goals and its prompt is the same string, and the one-line command under “Is your app supported?”, which is the short form for a reader already in a terminal and carries its own note on Node.js and usage data.
