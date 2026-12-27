# The design of Upwind

What to read before you draw, write or build anything a reader sees: the site, the documentation, the README, a release. It is written for people and coding agents alike.

- `tokens.css`, `palette.ts`: colours, type, spacing, corners. General; nothing in them is about Upwind.
- `upwind/`: what makes it Upwind: the mark, the boundary, the sand, and the card every picture is made from.

## What a reader should remember

A black field that breaks into sand. The rest is quiet, so that one thing is seen.

1. **The mark** is one sheet bent into a U, next to the word Upwind in Geist. `components/brand/mark.tsx` draws it.
2. **The boundary** is a straight 45° run and then the arc of the mark. `upwind/boundary.ts` holds its proportions: a page, stacked fields, a field with the paper beside it, a card.
3. **The sand** is single grains of one colour. A field ends by thinning into it, and wind ripples are drawn with it. `upwind/sand.ts` draws the grains, and `upwind/pieces.ts` says what each canvas on a page shows.
4. **The vertical label** is the title slip of a woodblock print. It names something real, a part of the documentation or a version, in the page's own language and no other. A section that a heading already names gets none. `components/brand/label.tsx`.

## Decided

- The name is Upwind in every language. It is never translated or written in kanji.
- Latin and code are Geist and Geist Mono. Japanese is Noto Sans JP.
- Black, white and grey. Green, amber and red only say what a state means, beside a word and an icon that say it too. The one exception is a person's own picture, on the community page and on its card, in the colours its owner gave it: people are known by it, and drawn in sand or in grey the photographs could not be told apart (decided 2026-12-27).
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

- **The first screen has five parts, in this order.** What Upwind is: "The open-source Next.js adapter.", the same line in both languages, on every banner and release picture, and on the card of every page that has none of its own. Where it runs and what the reader keeps. What the button gets them: Upwind tried on a copy of their own app. One button, and under it the next thing to do. Two quieter ways: an example of the results, and the CLI. Until the product is widely known, say what it is before anything clever: a reader who cannot tell what it is leaves.
- **What backs a claim stands away from the controls.** On a phone it is on the black beside the rock, and wide it is under the panel. It says that Upwind is tested and what came of it, 0 failures in Next.js's own deployment tests, never that the reader's app is (decided 2026-12-26).
- **Show the answer before asking for the work.** The example results are what the released `upwind try` said about three made-up apps, with nothing added: one that passed, one that did not build, one that Upwind stopped before. The outcome is the one large line, then what was seen, then what was not. A mark is a tick or a cross and never a colour, there is no score, and a run that stopped is not shown as a failure (`components/landing/example-report.tsx`, decided 2026-12-26).
- **Trying comes before checking.** The first screen offers `upwind try`, by an agent or by hand, because it answers whether the app runs. It runs the app's code, and the prompt and the command say so. The diagnosis that only reads is one step behind the command, and second in the list of prompts (decided 2026-12-26).
- **Upwind is not one host's.** It runs on Cloudflare Workers, on a Node.js server and on hosts that take the bundle. Name the hosts in the second line and in the guides, not in the headline.
- **Under the first screen, answer "Why Upwind?"** for a reader who knows Vercel, OpenNext and vinext: the reasons, then what was measured, with its date, its versions and a link to the method. A claim stands beside its evidence or is left out. The price beside Vercel Pro's is one of the reasons: it is why most readers look for another host. The table opens with Next.js's own deployment tests, where the three are furthest apart, and Upwind's column is the one set large (decided 2026-12-26; the tests stood on a page of their own before, where few saw them).
- **One control hands a prompt over.** It is one filled button: the agents' marks in it say who the prompt is for, and a press copies it (`components/landing/agent-button.tsx`). One to a screen. A choice between prompts is a list of words, not a row of buttons. The prompt is folded away until it is asked for, and says where to stop: what to read, what to run, what to report and what not to touch.
- **Say nothing the page already shows.** No sentence that describes the list under it, no label that repeats a heading, no note on a choice the reader can see.
- **Set a list in space, not in rules.** Rows are told apart by their weight and the room between them. A link is told from text by its weight and its arrow, and is underlined when pointed at. Rules and frames are for controls.
- **The action that matters most looks it.** The star on GitHub and the prompt are the largest controls of their sections; the rest sit together as one quieter group.
- **The first screen says what Upwind does, then what it asks of the reader.** Under the headline: which hosts it builds for, and on a line of its own, what the app keeps (decided 2026-12-26; it said before that no code changes, and the example results now show which files do).
- **Each other reader has one door, at the end of the section they are reading.** Agencies leave from “Is your app supported?”, and who runs a hosting platform from the commands, after `deploy`. The two pages answer different questions and do not share a link.
- **Order is the explanation.** What matters most comes first and largest. Details live in the documentation, and every list on the landing page links there (`lib/landing.ts`).
- **Write short and straight.** One fact to a sentence, the verb in it. In Japanese, end a sentence with its verb: a noun left hanging at the end of a line reads as a slogan.

## Building a page

- **Landing page.** The route is a list, `STEPS` in `app/[locale]/page.tsx`. Its field, its sand and where each step stands follow from the list. Below it, `Ledger` sections stand on plain paper: a heading and what a reader looks up under it.
- **The first screen of a phone.** The sand is one rock that comes in from the lower right, higher than the last lines, which stand on the black beside it, and it runs out into the paper below. Two others were drawn: type alone at twice the size, which left no picture on the screen, and the button's promise as the headline, which no longer said what Upwind is. The rock was chosen, with that promise over the button (decided 2026-12-26). It is drawn once and does not move.
- **The community page.** The people come first and largest: each by their own picture, their name as they spell it, and one thing they did, with a link to it. The wall is a checkerboard (_ichimatsu_, a pattern of Hokusai's time): two pictures meet only at a corner, so each stands on the black however loud its neighbour is, and together they run at 45° like every edge here. What is said of somebody stands in the tile beside their picture, half way down it. Under the picture, it was read as the words of whoever stood beside it. The last place is empty, drawn in sand, and says how it is taken. A note under the wall, where a print has its credit, says that the names and pictures are public on GitHub and shown as they are there, and invites whoever would rather not be listed to reach out (decided 2026-12-27). GitHub and Discord stand under it side by side and equal, one on the field and one on the paper. Lucide has no logo of Discord, so its two speech bubbles stand for it, always beside the name.
- **A sheet.** What opens over the page is a `<dialog>`: the field with the one large fact, the paper with the details. A phone gets the whole screen, with the way on held at the foot; a wide window lays the two side by side. Opened in place instead, the results pushed the page's own steps two screens down.
- **Behind the page.** A page that opens on the field has the field behind it, so the strip behind a phone's clock and what shows when the page is pulled past its end are black too (`data-opens-on-field`, decided 2026-12-26). Its paper is laid by the page itself.
- **The bar.** The repository is GitHub's mark and how many have starred it, with no frame (`lib/github-stars.ts` asks GitHub while the site is built; with no answer the mark stands alone). The bar says “Docs” in both languages, so that the count fits on a Japanese phone too; below 360px it gives way before the bar breaks into two lines.
- **Documentation.** The sidebar's field has the boundary but no sand, because a reader works beside it all day. The one picture on a page is the link to the next page.
- **Narrow screens.** Fields are stacked and joined by `Crest`. Where there is no room beside the words, drop the picture, not the words.
- **Dark.** The field stays the darkest thing on the page. Over ripples its sand is black; over plain dark paper it is light, and there is less of it. Light sand is an outline, so it never lies along a straight line between two sections: under a stacked field it comes up with the field's depth, and ripples under a black field come up from the line.
- **No sand ends on a straight line.** A picture's sand thins to nothing before the edge of its canvas, at the top as at the foot. A row of grains that stops on a line reads as a picture torn off (decided 2026-12-25).
- **Words.** Say what a command does and what comes out. Every claim is one the documentation backs.

## Pictures

`upwind/card.ts` draws the Open Graph cards, the README's banners and releases, and `upwind/tally.ts` the README's test results. Change the template, never a picture.

```bash
node scripts/brand/render.mjs        # the README's pictures and the icons, in place
node scripts/brand/render.mjs release --version 0.8.0 \
  --en "Migrate, inspect,|deploy." --ja "移行し、確かめ、|デプロイする。"
```

Add `--print great-wave` or `--print ejiri` for a release that should carry a print. Both are public domain, from The Metropolitan Museum of Art's Open Access collection, _The Great Wave off Kanagawa_ and _Ejiri in Suruga Province_.

**A page's own card.** Where a link is posted, the card is all of the page that most people see. A page with a picture of its own to show has a card that shows it, beside the page's own headline; every other page has the site's. The build draws them all (`lib/share-card.ts`). On the community page's card its people stand as they do on the page: a checkerboard from the right edge, the empty place in the lower right corner, and towards the words an edge that runs at 45°. The headline is two short lines, set larger than the site's, so that it holds its own beside pictures this loud. The squares get smaller as people join, and past 28 the card shows the first 28 on the page (decided 2026-12-27).

**The test results are counted in sand.** The README's picture has one grain for each of Next.js's own deployment tests that failed, so Upwind's column is bare and the other two have a dune each. No two grains touch, and there is no other sand in it: a grain that stood for nothing would make decoration of the rest. The figures are the ones the landing page shows (`lib/landing.ts`), so after changing them there, draw the picture again (decided 2026-12-27: a table gives the numbers, and the sand shows how far apart they are).

## Checking

1. `node scripts/brand/check.mjs` finds what a machine can: a colour that is not a token, a rounded corner, a shadow, too little contrast, the name in kanji, a character a card has no font for.
2. `node scripts/brand/render.mjs --check` finds a picture that is not what the template draws.
3. Look. Wide and narrow, English and Japanese, light and dark. At arm's length on a phone, does the sand sit still? Is any word touching a grain? Passing the first two is not done.

A new picture, a new headline or an exception to this page is a maintainer's decision. When one is made, change this page in the same pull request and say why.

## The check panel

The landing page and the documentation overview open with the same panel (`src/components/check-panel.tsx`, text in `src/content/check.ts`). What it shows and what lands on the clipboard are one string, so nothing is added out of sight. Over the button stands what a press gets the reader, and under it where the prompt goes; a copy turns that line into the next step, in the same place, so nothing moves (decided 2026-12-26: “Copy prompt” alone did not say what it was for). On the documentation overview the prompt stands open. On the landing page it is folded under the button and opens from the arrow at the button's end: open above the button it was the first thing a phone showed, a box of text before the one thing to press (decided 2026-12-25). One switch in the same place turns it into the command that does the same trial, and from there a quieter one to the command that only reads. A refused copy selects the text for the reader to copy by hand. The goal picker under “Agents” repeats the prompt as the first of its goals, the same string, with the check that only reads as the second. The one-line command under “Is your app supported?” is that check, for a reader already in a terminal, and carries its own note on Node.js and usage data. It is started in the app's directory, as the trial is. Only the Agent Skill starts it from an empty one, for an agent that was handed a project nobody has vouched for (decided 2026-12-26).
