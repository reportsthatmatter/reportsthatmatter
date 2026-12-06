---
name: post-writing
description: Use when writing or revising the text of a Bluesky post (or an X or Threads post) for a Reports that Matter excerpt — the `hook` field of an item in marketing/queue.yaml, a launch or report-day post, a story thread, or any post whose image card already carries the quote. Covers the hook formula, the accuracy check on every claim, the 300-grapheme limit, the voice, and what never to write.
---

# Writing the post text

**Level:** judgement (Opus; Sonnet for a batch once a week's hooks are drafted). Voice: [`docs/brand-voice.md`](../../../docs/brand-voice.md). Affected-community rules (marketing repo `strategy/2026-10-strategy.md` §8) override everything here. Queue mechanics: [`docs/posts-queue.md`](../../../docs/posts-queue.md). Evidence: marketing repo `research/post-hooks.md` (what hooks people), `research/2026-10-24-post-writing-test.md` (30 variants, a four-reader panel) and `research/2026-12-05-copy-eval/` (20 posted items rewritten three ways, fact-checked, ranked blind; five draft threads).

**Why this exists.** The first live post (Challenger p. 146, 24 Oct 2026) repeated the quote that was already on the card image. Rufus: "ok but not at all compelling." The card shows the quote. The text does what the card cannot: tells a stranger what happened, who is speaking and what it cost.

**What changed on 6 Dec 2026.** The December test found the posted hooks ended on a tease pointing at the card ("Page ii says what the comparison came to") and opened on dates and commissions. A blind panel ranked the posted text last on 50 of 60 readings and never first. Hooks that stand alone, open on a detail from inside the document and end on a fact won. A sentence of our own on why it matters lost, with readers and fact-checkers alike, so there is none.

## What a post is

```
[hook: 1–3 sentences that stand on their own, at most 220 characters]

— [Report common name], p. [n]

[registry context_line, for Post Office, Grenfell, Hillsborough: added by pnpm posts]
```

You write only the hook, in the queue item's `hook:` field. `pnpm posts` adds the source line (and the context line), checks the total against 300 graphemes and puts the result in `text`, which is what posts. The link card under the post carries the quote card image and the report's name. The hook and the card split the work: the card is the report's own words; the hook is what a stranger needs for those words to land. Neither repeats the other.

## The formula

**Inside the document (the default).** Open on a detail only someone who read the pages would know, ideally someone's own words: a line from an email, the day of a phone call, the low end of an estimate. Then what was at stake, and who wrote the report, in a few words.

> "Call me back when you do it," White House Counsel Donald McGahn recalled the President saying on Saturday 17 June 2017. "It" was having the Special Counsel removed. McGahn did not do it.

> In mid-February 2020, over the school half-term, neither the UK Cabinet nor its crisis committee COBR met. The Inquiry called February a lost month.

> The low end of the cost estimate in the UK's Stern Review is a negative number: around 1% of global GDP a year by 2050 to hold greenhouse gases near 550ppm, in a range from -1%, a net gain, to +3.5%.

**Stakes first (the fallback)**, when the card's page and its neighbours have no such detail. The first sentence says what happened or what it cost; then who is speaking on the card.

> Over 90% of the AAA ratings on 2006 and 2007 subprime mortgage securities were later cut to junk. Senate investigators found S&P analysts, in a December 2006 email chain, doubting they could rate one complex product.

What won, and what lost:

- **Won:** a strange, specific fact from the card's own page or the next paragraph (vacant houses, 448 newspapers, $1.5bn made against $4.5bn lost); insiders' own words ("their own emails", "his own memo"); the mechanism that makes an odd card make sense; short hooks: the best-ranked were not the longest.
- **Lost:** timelines and biographies ("appointed in May 2017", "in four volumes", "In July 2005 Gordon Brown, then Chancellor, asked..."); jargon with no gloss; a hook that hands over the card's key phrase first; endings that point at the card; dense hooks over 220 characters; a closing line of our own about what it all means.

Write two or three hooks with different openings. Vary the shape across the week: lead with a quotation, a person, a number or a place, and don't open or close two posts in ten days the same way.

## Rules

**The post stands on its own. End on a fact.** A reader who never opens the card still learns something true and complete. Test: delete the last sentence. If the post loses nothing, it was a tease; rewrite it. Banned: any closing sentence whose subject is the report, the page or the card and whose verb is says, records, names, explains, describes, sets out, turns to or gives ("The Mueller report describes what the agency did next", "Volume II records what he decided"), and its cousins that only promise ("A Senate subcommittee later read his emails").

**Never repeat the card.** No run of six or more words in common with the card quote, no close paraphrase, and never its key phrase. Naming its subject in plain words ("the schedule NASA was aiming for") is fine.

**Every factual claim is checked.** Each name, date, number, role and causal claim is confirmed in the report's text (`reports/<id>/full.md`, or `assets/generated/reports/<id>/full-body.html` after `pnpm prerender`: the paragraph, its neighbours, the front matter, the footnote, quoted verbatim in your notes) or in the checked facts of the report's own introduction (`editorial/<id>.yaml`, approved files only: this is how a Challenger post can say its 7 crew died when the House report never gives the number). Only when neither has it, a reliable source (the official body's site, a major reference work for a basic date). Note the source of each claim in the PR. Cannot confirm it: cut it. Nothing the report does not support: no motive, no consequence, no "this led to" unless the report says it.

**The four errors to look for.** The December fact-check corrected the wording of 22 of 60 hooks, each for one of these: a **dropped hedge** ("about", "likely", "may", "around", "preliminary" left out); a **reversed or stretched sense** (a range given as a point, "could" as "would", a finding about some as about all); a **pronoun or date slip** (whose memo, which year, which volume); **who is speaking** (a witness's words given as the report's, a quoted memo as the court's view). Re-read every hook for each of the four.

**Check the critics too.** Reviewers confidently call correct facts wrong. Settle every dispute in the text, not by vote. Where the report contradicts itself (Leveson dates Mellor's "last chance saloon" to 1989 in one chapter and July 1992 in another), leave the claim out.

**Get the document right.** Say which body wrote it: the House Science and Technology Committee's Challenger report is not the Rogers Commission; Leveson is a judge-led public inquiry; US v. Philip Morris is Judge Gladys Kessler's 2006 opinion quoting the companies' own documents. When the quote is someone the report quotes (a trader, an analyst, a memo, an advert), make that unmistakable. Use the report's own verbs: "found", "wrote", "quotes", "said"; never "reveals" or "exposes". Who wrote it can sit mid-sentence; it is never the opening.

**Facts, not verdicts.** No "this shows", "proof", "damning", "shocking", no adjectives about findings, no villain framing the report doesn't make, no "you won't believe", no question hooks, and no sentence of our own on why it matters ("The denials were for the public; the memo was for the files"). The facts carry the point. An analysts' finding the report cites is attributed, not stated as fact.

**Deaths are facts, not hooks.** For an `affected_community` report with no registry context line (Challenger, Columbia, 9/11, Deepwater), the hook says plainly once what happened and how many died ("killing its 7 crew"). It need not be the first sentence, and it must not be the same sentence on every post from that report. Never a victim's name, never a bereaved family or survivor, never an anniversary of a death as the hook. A publication anniversary is allowed; put the date in the PR notes and keep the item on that date.

**No partisan pairing.** Mueller, Jack Smith, January 6th, Chilcot: describe the document in its own terms ("the President", as the report says). No current politician, election or campaign framing, even in the week of a vote.

**Length.** The hook is at most 220 characters, a hard cap. The whole post is at most 300 graphemes on Bluesky and 280 characters on X; long common names (Challenger's is 52 characters) leave less. `pnpm posts --check` fails an item over 300.

**Form.** No emoji, no exclamation marks, no hashtags in the hook. US spelling in our words, the report's spelling for its names and quotations. Figures for numbers. Dates day-month-year. End on a full stop.

## Threads

A queue item is one post. A story thread (4–6 posts, one report, a card on each) is drafted in the marketing repo and posted by Rufus until the poster supports threads. Drafts, and what poster support needs: marketing repo `research/2026-12-05-copy-eval/threads/` and its `notes.md`.

- **Events and voices only.** A thread works for a chain of events with people speaking (Duelfer on Iraq's weapons, Lehman's Repo 105). It does not work for an argument or a set of estimates (Stern): those stay single posts.
- **Post 1 carries the whole story in small**, with a finding in it, and works alone: most people see only it. One plain sentence of explanation early (what Repo 105 was) beats jargon later.
- **Each later post is one step**, in order, with its own card; it names the firm or person, not "they", so it stands alone if reposted.
- **The last post** says where the story ended and carries the one link. No "1/", no thread emoji.
- Prefer cards made for the story; a card chosen for a single post often repeats the step before it.

## Procedure

1. Read the card quote, its paragraph and neighbours in `full.md`, the footnotes for any quoted document, and the report's `editorial/<id>.yaml`.
2. Write two or three hooks: at least one from inside the document and one stakes first.
3. Check every claim and note its source; re-read for the four errors; settle any doubt in the text.
4. Delete the last sentence of each: if nothing is lost, rewrite it. Read each hook, then the card. Keep the one a stranger would stop for and a journalist could not fault.
5. Set `hook:` on the item in `marketing/queue.yaml` (never edit `text` by hand; quote the value if it contains ": "), run `pnpm posts`, then `pnpm posts --check` and `pnpm posts --verify`, and read the composed `text`.
6. Read the week's hooks together for repeated openings and closings.
7. PR with the checks. The poster reads `queue.yaml` from main: merge before 13:40 UTC on the item's day.

## Exit gate

- [ ] The hook stands alone and ends on a fact; it does not repeat the card quote or its key phrase.
- [ ] The hook is at most 220 characters; the post fits 300 graphemes and 280 X characters.
- [ ] Every claim has a source noted in the PR, quoted from the report or the approved introduction where it can be, and the four errors were checked.
- [ ] `pnpm posts --check` and `pnpm posts --verify` pass.
- [ ] Nothing breaks the brand voice doc or strategy §8; no two posts in ten days open or close the same way.
