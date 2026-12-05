Delete this file before merging.

# Review: card videos (brief 23, bead reportsthatmatter-y2y8.15)

Branch `card-videos`, from `origin/main` at 654b7d8a. Not merged, nothing posted or deployed, Beads untouched, `marketing/queue.yaml` and `marketing/poster-live.yaml` not edited.

## Look at this first

Six videos, on this Mac only (`out/` is git-ignored). **Listen to them: nobody has heard the audio.** No Whisper tool is installed on this machine (no `whisper-cli`, `whisper`, `mlx_whisper` or `faster_whisper`; ffmpeg has no whisper filter), so the transcription check in the brief was not done.

| Report | Vertical 1080x1920 | Wide 1920x1080 | Length |
|---|---|---|---|
| United States v. Philip Morris (2006) | `/Users/rgrp/.config/superpowers/worktrees/reportsthatmatter/card-videos/out/video/us-v-philip-morris-vertical.mp4` | `/Users/rgrp/.config/superpowers/worktrees/reportsthatmatter/card-videos/out/video/us-v-philip-morris-wide.mp4` | 84.5s |
| Levin–Coburn financial crisis report (2011) | `/Users/rgrp/.config/superpowers/worktrees/reportsthatmatter/card-videos/out/video/us-psi-financial-crisis-vertical.mp4` | `/Users/rgrp/.config/superpowers/worktrees/reportsthatmatter/card-videos/out/video/us-psi-financial-crisis-wide.mp4` | 88.8s |
| Valukas report on Lehman Brothers (2010) | `/Users/rgrp/.config/superpowers/worktrees/reportsthatmatter/card-videos/out/video/us-lehman-examiner-vertical.mp4` | `/Users/rgrp/.config/superpowers/worktrees/reportsthatmatter/card-videos/out/video/us-lehman-examiner-wide.mp4` | 86.9s |

All six are H.264 at 30fps with AAC audio. Narration is Rufus's cloned ElevenLabs voice (Professional clone `bSejVudMAWpp0CYSD7co`, model `eleven_v4`, settings as `scripts/narrate.py` in life-itself/content sets them). The `say` fallback was not needed. Each end frame carries "Narrated with an AI clone of Rufus Pollock's voice", as `docs/voice-narration.md` requires of anything published.

ElevenLabs characters spent: 4,277 in total (3,543 for the first pass, 734 to re-record four scenes after the critique). The three final scripts are 3,581 characters. Limit was 6,000.

What to listen for, since I could not:

- Respelled words: "WaMu" was sent as "Wah-Moo", "Repo 105" as "Repo one-oh-five", "105'd" as "one-oh-fived", "FID Europe" as "F.I.D. Europe", "64k question" as "sixty-four K question", "S&P" as "S and P", "JPMorgan" as "J.P. Morgan", "reportsthatmatter.org" as "reports that matter dot org".
- "V close" in the Lehman e-mail was sent as written; the voice may say "vee close".
- "create and [sic] even bigger monster" was sent as "create and even bigger monster".
- Lippmann's e-mail (`[W]ho owns the cdos…`) was sent as "Who owns the CDOs? Insurance company and German and Asian banks. And high grade CDOs. Can you say Ponzi scheme?" The caption shows the report's own text.
- Caption timing: every scene used the character timings ElevenLabs returned, so captions should follow the voice. The only machine checks on audio were speaking rate per scene (11 to 16 characters a second, no outliers) and silences (none over 1.8s).

All three run 84 to 89 seconds: inside 60 to 90, but near the top. `--tempo 1.05` shortens them without re-recording.

## How to run it

```bash
pnpm bootstrap                      # fresh worktree: install and prerender
pnpm video --all --dry              # check quotes, print scripts and character counts; no audio, no network
dotenvx run --quiet --strict -f ~/src/rufuspollock/secrets/.env -- pnpm video --all --stills 4
pnpm video us-lehman-examiner --voice say   # free voice, for layout work
```

A rerun spends no characters unless a line changed: each scene's audio is kept in `out/video/.cache/` by a hash of its text. `out/video/<id>.json` records the voice, timings, script and quote checks of the last run. A story is `marketing/videos/<id>.yaml`. The script is `scripts/video.mjs`; `pnpm video --help` prints its header.

## Quotes: verbatim, with paragraph ids

Every quote is a queue item's `quote`, checked by the script with `placeQuote` (the function `pnpm editorial` and `pnpm posts` use) against the pre-rendered report before anything is narrated; a mismatch stops the run. All 15 pass. Captions show the quote exactly as the card does.

### us-v-philip-morris (84.54s, 1165 spoken characters)

| # | Quote (as on the card) | Paragraph id | Page | Verbatim |
|---|---|---|---|---|
| 1 | We believe the products we make are not injurious to health. | `we-believe-products-we-make` | 55 | yes |
| 2 | "Doubt is our product since it is the best means of competing with the 'body of fact' that exists in the mind of the general public. It is also the means of establishing a controversy." | `paramount-significance-defendants-internal-documents` | 1537 | yes |
| 3 | "Our basic position in the cigarette controversy is subject to the charge, and may be subject to a finding, that we are making false or misleading statements to promote the sale of cigarettes." | `paramount-significance-defendants-internal-documents` | 1537 | yes |
| 4 | "Today's teenager is tomorrow's potential regular customer, and the overwhelming majority of smokers first begin to smoke while still in their teens. | `defendants-fraudulent-statements-stem-from` | 1548 | yes |
| 5 | Cigarette smoking and exposure to secondhand smoke kills 440,000 Americans every year, or more than 1,200 every single day. | `smoking-cause-significant-disease-death` | 1535 | yes |

Script (our lines plain, the report in bold; *spoken* where the voice was given a respelling):

- In 2006 a federal judge ruled on 50 years of what America's cigarette makers said about smoking. She quoted their own words.
- On 4 January 1954 their advertisement ran in 448 newspapers:
- **“We believe the products we make are not injurious to health.”**
- Inside the companies, an undated Brown & Williamson document:
- **"Doubt is our product since it is the best means of competing with the 'body of fact' that exists in the mind of the general public. It is also the means of establishing a controversy."**
- In 1968, the Tobacco Institute's vice president of public relations:
- **"Our basic position in the cigarette controversy is subject to the charge, and may be subject to a finding, that we are making false or misleading statements to promote the sale of cigarettes."**
- A 1981 Philip Morris research report on young smokers:
- **“"Today's teenager is tomorrow's potential regular customer, and the overwhelming majority of smokers first begin to smoke while still in their teens.”**
- And the judge's finding:
- **“Cigarette smoking and exposure to secondhand smoke kills 440,000 Americans every year, or more than 1,200 every single day.”**
- Read the opinion at reportsthatmatter.org.  
  *spoken: Read the opinion at reports that matter dot org.*

### us-psi-financial-crisis (88.78s, 1187 spoken characters)

| # | Quote (as on the card) | Paragraph id | Page | Verbatim |
|---|---|---|---|---|
| 1 | Inside the bank, WaMu's President Steve Rotella described Long Beach as "terrible" and "a mess," with default rates that were "ugly." | `result-wamu-particularly-its-long` | 3 | yes |
| 2 | Had the sale not gone through, WaMu's failure might have exhausted the entire $45 billion Deposit Insurance Fund. | `first-chapter-focuses-how-high` | 2 | yes |
| 3 | One analyst wrote: "Rating agencies continue to create and [sic] even bigger monster – the CDO market. Let's hope we are all wealthy and retired by the time this house of cards falters." | `times-some-cra-analysts-openly` | 297 | yes |
| 4 | At one point, Mr. Lippmann was asked to buy a specific CDO security and responded that it "rarely trades," but he "would take it and try to dupe someone" into buying it. | `one-point-lippmann-asked-buy` | 330 | yes |
| 5 | "[W]ho owns the cdos…insurance company and german and asian banks…and high grade cdos (can you say ponzi scheme)[?]" | `december-2006-email-lippmann-wrote` | 349 | yes |

Script (our lines plain, the report in bold; *spoken* where the voice was given a respelling):

- A 2011 US Senate report on the 2008 financial crisis quotes the banks' and rating agencies' own emails.
- Washington Mutual, known as WaMu, made subprime loans through a subsidiary, Long Beach.  
  *spoken: Washington Mutual, known as Wah-Moo, made subprime loans through a subsidiary, Long Beach.*
- **Inside the bank, WaMu's President Steve Rotella described Long Beach as "terrible" and "a mess," with default rates that were "ugly."**  
  *spoken: Inside the bank, Wah-Moo's President Steve Rotella described Long Beach as "terrible" and "a mess," with default rates that were "ugly."*
- On 25 September 2008 regulators seized WaMu and sold it to JPMorgan Chase.  
  *spoken: On 25 September 2008 regulators seized Wah-Moo and sold it to J.P. Morgan Chase.*
- **“Had the sale not gone through, WaMu's failure might have exhausted the entire $45 billion Deposit Insurance Fund.”**  
  *spoken: “Had the sale not gone through, Wah-Moo's failure might have exhausted the entire $45 billion Deposit Insurance Fund.”*
- At the rating agency S&P, in December 2006:  
  *spoken: At the rating agency S and P, in December 2006:*
- **One analyst wrote: "Rating agencies continue to create and [sic] even bigger monster – the CDO market. Let's hope we are all wealthy and retired by the time this house of cards falters."**  
  *spoken: One analyst wrote: "Rating agencies continue to create and even bigger monster – the CDO market. Let's hope we are all wealthy and retired by the time this house of cards falters."*
- Deutsche Bank's top CDO trader was Greg Lippmann.
- **“At one point, Mr. Lippmann was asked to buy a specific CDO security and responded that it "rarely trades," but he "would take it and try to dupe someone" into buying it.”**
- And Lippmann to a client, in December 2006:
- **"[W]ho owns the cdos…insurance company and german and asian banks…and high grade cdos (can you say ponzi scheme)[?]"**  
  *spoken: “Who owns the CDOs? Insurance company and German and Asian banks. And high grade CDOs. Can you say Ponzi scheme?”*
- Read the report at reportsthatmatter.org.  
  *spoken: Read the report at reports that matter dot org.*

### us-lehman-examiner (86.86s, 1229 spoken characters)

| # | Quote (as on the card) | Paragraph id | Page | Verbatim |
|---|---|---|---|---|
| 1 | Rather than pull back, Lehman made the conscious decision to "double down," hoping to profit from a counter‐cyclical strategy. | `2006-lehman-made-deliberate-decision` | 4 | yes |
| 2 | But to buy itself more time, to maintain that critical confidence, Lehman painted a misleading picture of its financial condition. | `buy-itself-more-time-maintain` | 5 | yes |
| 3 | In another May 21, 2008 e‐mail, the head of Liquid Markets asked: "Are we going to make the FID Europe [balance sheet] target," which elicited the response: "V close . . . anything that moves is getting 105'd." | `lehman-s-reliance-upon-repo` | 745 | yes |
| 4 | By September 12, two days after it publicly reported a $41 billion liquidity pool, the pool actually contained less than $2 billion of readily monetizable assets. | `lehman-did-not-publicly-disclose` | 9 | yes |
| 5 | "every one saw the train wreck coming. 64k question is why didn't anyone get out of the way???" | `nagioff-also-had-broader-concerns` | 120 | yes |

Script (our lines plain, the report in bold; *spoken* where the voice was given a respelling):

- Lehman Brothers filed for bankruptcy on 15 September 2008. The court's examiner read its emails.
- In 2007, as subprime mortgages went from problem to crisis:
- **“Rather than pull back, Lehman made the conscious decision to "double down," hoping to profit from a counter‐cyclical strategy.”**  
  *spoken: “Rather than pull back, Lehman made the conscious decision to "double down," hoping to profit from a counter-cyclical strategy.”*
- After Bear Stearns nearly collapsed in March 2008, confidence in Lehman was eroding.
- **“But to buy itself more time, to maintain that critical confidence, Lehman painted a misleading picture of its financial condition.”**
- At quarter-end it moved about $50 billion off its balance sheet with a device called Repo 105.  
  *spoken: At quarter-end it moved about 50 billion dollars off its balance sheet with a device called Repo one-oh-five.*
- **In another May 21, 2008 e‐mail, the head of Liquid Markets asked: "Are we going to make the FID Europe [balance sheet] target," which elicited the response: "V close . . . anything that moves is getting 105'd."**  
  *spoken: In another May 21, 2008 e-mail, the head of Liquid Markets asked: "Are we going to make the F.I.D. Europe balance sheet target," which elicited the response: "V close… anything that moves is getting one-oh-fived."*
- And on its reserves:
- **“By September 12, two days after it publicly reported a $41 billion liquidity pool, the pool actually contained less than $2 billion of readily monetizable assets.”**
- Madelyn Antoncic, its former chief risk officer, in April 2008:
- **"every one saw the train wreck coming. 64k question is why didn't anyone get out of the way???"**  
  *spoken: "every one saw the train wreck coming. sixty-four K question is why didn't anyone get out of the way???"*
- Read the report at reportsthatmatter.org.  
  *spoken: Read the report at reports that matter dot org.*

## Frames

A frame every 4 seconds was extracted from all six videos (130 frames) and looked at as contact sheets; the sheets for the vertical cuts and one wide cut are committed:

![Philip Morris, vertical](docs/design/2026-12-05-card-videos/us-v-philip-morris-vertical.jpg)
![Financial crisis, vertical](docs/design/2026-12-05-card-videos/us-psi-financial-crisis-vertical.jpg)
![Lehman, vertical](docs/design/2026-12-05-card-videos/us-lehman-examiner-vertical.jpg)
![Lehman, wide](docs/design/2026-12-05-card-videos/us-lehman-examiner-wide.jpg)
![One vertical frame at full size](docs/design/2026-12-05-card-videos/us-v-philip-morris-vertical-frame.png)

Found and fixed while looking: captions that ended on a stray word, a sentence split across its date ("15 September / 2008."), a spaced ellipsis cut in two, an upper-cased URL on the end frame.

Not fixed, because it is the committed card and not the video: the card for the "Today's teenager" quote (`assets/cards/us-v-philip-morris/q-bd7a4c4a.png`) opens with a doubled quotation mark (`“"Today's`), since the excerpt opens a quotation it does not close. The caption matches the card.

## Checks

- `pnpm typecheck`: passes. `pnpm test`: 97 files, 1,564 passed, 1 skipped.
- `./scripts/verify.sh`: **exits 1 in this worktree, 5 checks**, all the same cause: the report repos are looked up beside the checkout (`…/worktrees/reportsthatmatter/us-lehman-examiner does not exist` and so on), and this worktree has no sibling repos. The failing steps are `pnpm ingest aggregate`, the ingest pin preflight, report fidelity, page-marker budget and the ingest baseline. Every HTTP and browser check passed. Nothing in this branch touches report text or the site; I did not run verify from the main checkout.
- A subagent critiqued the 21 narrated lines against the report text and `docs/brand-voice.md`. It found no factual error and four lines worth changing, all applied: "the judge's own count" became "the judge's finding" (440,000 is a CDC figure she adopts); "high risk loans" became "subprime loans" (Long Beach was WaMu's subprime arm); "cash reserves" became "reserves"; and Antoncic's e-mail is now dated ("its former chief risk officer, in April 2008", footnote 440: 8 April 2008) instead of "looking back", which read as hindsight on the collapse.
- Its fifth point is open: the financial crisis video never says what a CDO is, and it is three case studies more than one story. See the questions.

## Defaults taken

- **Reports:** Philip Morris, the Senate financial crisis report and Lehman: each has at least five queued cards and is strongest on the record (memos and e-mails), which `docs/brand-voice.md` says to lead with. None is an affected-community report. Passed over: Leveson, Mueller, the 2017 intelligence assessment, the Stern Review.
- **Card order follows the story, not the queue.** Five cards a video; more would not fit in 90 seconds with the quotes read aloud.
- **The voice reads each quote as well as our line before it.** Captions run throughout: our lines in sans grey, the report's words in serif with quotation marks, so what is ours is visibly ours.
- **The committed card PNGs are the picture**, scaled, on the site's off-white. Still frames and hard cuts: no motion, no music. This ffmpeg build has no `drawtext` or `subtitles` filter, so captions are rendered with Playwright, one frame per caption.
- **Narration is built in the script** (same voice, model and settings as `narrate.py`, which stays in the content repo), using the ElevenLabs endpoint that returns character timings.
- New files only: `scripts/video.mjs`, `marketing/videos/*.yaml`, a `video` script in `package.json`, `out/` in `.gitignore`, one row in `AGENTS.md`, the review images. No tests added for the script. No changelog entry: nothing has shipped.

## Alternatives not built

- A vertical layout that sets the quote large in place of the scaled card (the card's own text is small on a phone; the captions carry it for now).
- Slow zoom or crossfades between cards; music.
- Our line shown as a title frame before each card, instead of over it.
- A neutral-voice second version (the bead calls it optional).
- A shorter cut (three cards, about 45 seconds).

## Open questions

1. Is the cloned voice right for these, reading a tobacco memo or a trader's e-mail in the first person?
2. Financial crisis video: add a line saying what a CDO is (it would need a card dropped to stay under 90 seconds), or leave it?
3. Should the quotes be read aloud at all, or only our lines, with the card left on screen to be read? That would roughly halve the length.

## Tasks covered

`reportsthatmatter-y2y8.15` (card videos). Its done-check asks for three videos for three reports with every quote checked against paragraph ids: met, apart from a human listening to them. Beads state not changed.
