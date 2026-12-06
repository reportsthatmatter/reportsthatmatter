# Launch audit, 2026-12-05

Stream: product. The second launch audit, and the first run of `pnpm audit:launch` (reportsthatmatter-b50s, -9fn5): one command instead of October's throwaway scripts ([2026-10-09](2026-10-09-launch-audit.md)). Run against a local build of this branch at c8c2f953 (`main` at 654b7d8a plus the tooling and the one fix below; 24 reports), with the two outside checks on. The machine's own output is [report.md](2026-12-05-launch-audit/report.md) and [report.json](2026-12-05-launch-audit/report.json); this page is the reading of it. Production was not crawled: the only requests that left the machine were Bluesky's card extractor (29 production links) and 80 external links.

## Result

The first run exited 1 on one finding, a dead link in the changelog (`/reports/us-duelfer-report/about`, 404, linked from `/changelog`). It is fixed on this branch, and the committed report is the run after the fix: it passes, with 0 broken links. Everything a campaign depends on holds: all 72 posting-queue links return 200 and name their own quote card as `og:image`, and each card is served as an image (October: 66 of 68), Bluesky's extractor returns a title and image for the first five queue links and all 24 landings (October: Leveson `/full` failed), and no default card is over 300 KB (the largest is 161 KB; October's was 291 KB).

| Check | What ran | Result |
|---|---|---|
| Links | 2,184 internal links, 1,414 pages read | 0 broken (1 before the fix) |
| Posting queue | 72 items | 0 wrong |
| Default cards | 24 | 21 to 161 KB, none over 300 KB |
| Phones | 17 page types on iPhone 13, Pixel 7, 320 px | 1 page overflows (fixed); header links 16 px tall |
| Accessibility | 17 page types, desktop and Pixel 7 | 0 failing; 1 serious rule allowed (fd08); 2 lesser rules listed |
| Bluesky extractor | 29 links | 29 with title and image |
| External links | 80 of 431 sampled | 32 not 200 |

## Findings

1. **Fixed: the changelog links to a page that does not exist.** The Duelfer entry's "about this edition" pointed at `/reports/us-duelfer-report/about` (404 locally and in production); the page is `/reports/us-duelfer-report/processing`. One-word change in `docs/CHANGELOG.md`; it reaches `/changelog` with the next deploy. The run in report.md is after the fix.
2. **Fixed: a wide table pushed `/full` sideways on phones.** `/reports/us-ica-2017-russia-elections/full` was 130 px (Pixel 7), 151 px (iPhone 13) and 217 px (320 px) wider than the screen because of its seven-column likelihood scale; Southport's chronology tables 3 to 90 px. `assets/styles.css` had no rule for tables. Below 52rem a report table now scrolls inside itself (`display: block; overflow-x: auto`, GitHub's pattern for markdown tables); desktop is untouched, and in WebKit and Chromium the table still exposes role `table` with its cells. Both pages joined the no-sideways-scroll routes in `scripts/e2e-mobile.mjs`, which failed before the CSS and pass after. The committed report.md shows 0 for Pixel 7: the first version of the command measured against `innerWidth`, which Chromium's phone emulation widens to fit wide content. It now measures against the screen width, and re-measured gives 130 / 151 / 217 px before the fix and 0 / 0 / 0 after.
3. **Header links are 16 px tall on phones, and all six still show.** The wordmark is 26 px. Decision 0018 chose a shorter phone header (Reports, Search, Highlights); it is not built yet (reportsthatmatter-f2qx). Report only, as b50s asks.
4. **Accessibility: nothing new at serious or critical.** The one serious rule is `list`: the renderer puts a list's permalink `<a>` directly inside `<ul>` (reportsthatmatter-fd08, in `@rtm/ingest`). It is the single entry in `tests/fixtures/axe-allow.yaml`. Listed only: `empty-table-header` (minor, the same ICA table, also fd08) and `heading-order` (moderate) on a landing opened on a passage (report headings, out of fd08's scope by design) and on `/press`, which goes from `h1` to `h3` in "Copy and paste". The `/press` one is ours and small, but `.prose h2` and `.prose h3` look different, so it is a design touch, not a safe swap; left.
5. **External links: 32 of 80 sampled did not answer 200, 22 of them in the Stern Review.** These are the report's own 2006 citations (9 are 404, 5 no longer resolve), not our mistakes. Three things in the sample are ours to look at:
   - **A report's source link fails for scripts.** `/data` links the source PDF at `https://www.dni.gov/files/documents/ICA_2017_01.pdf`; it answered 404 to the audit and 403 to a browser user agent from this machine. Check it by hand; if it has moved, `reports/registry.yaml` `source_url` needs the new address or an archive copy.
   - **Mis-read domains are live links.** The Mueller report's `hillaiyclinton.com` and `putintrnmp.org` (OCR of the lookalike domains the report describes) are links in our text. Neither resolves today, but anyone can register them. reportsthatmatter-i5s2 (a quality signal for implausible link hosts) is the open bead; these two are examples for it.
   - **A citation's full stop is inside its link:** `…testimony.cfm?id=38428wit_id=7906.` in the Senate torture report. Same family as the autolink fixes of y960 (closed); a small renderer case.
6. **Two things the first runs taught the command.** A local build with no dataset reported the three `/data` downloads as 404, so the command's local build now runs `pnpm dataset`, as the deploy script does. And one run lost its local worker part-way (wrangler exited under load while other sessions were running checks on this machine) and reported 86 refused connections as broken links; the command now stops with "the local worker stopped" and writes no report. Neither run is kept.

## After the merge (2026-12-06)

The fixes shipped in #501, and `pnpm audit:launch https://reportsthatmatter.org` ran against production as b50s asks. Links, queue, cards, phones and the Bluesky extractor were all clean (2,188 internal links, 0 broken; 0 px overflow on every page type), but axe found one serious rule the table fix had introduced: a table that scrolls must take keyboard focus (`scrollable-region-focusable`, ICA `/full` on Pixel 7). `verify.sh` had missed it because its axe step ran on desktop only. #503 gives an overflowing table `tabindex="0"` (`assets/tables.js`) and runs verify's axe step on Pixel 7 too. The production run after #503 is on #501.

## Not covered

Lighthouse (October ran it three times by hand; it is not in the command), the editor-label and share-flow checks (those are `scripts/e2e-mobile.mjs`, in `verify.sh`), and a crawl of production. For that: `pnpm audit:launch https://reportsthatmatter.org --out build/audit-launch` (GET only, about 2,300 requests including every `/full`).

## Follow-ups

- `/press` heading order: reportsthatmatter-2eqp.
- The ICA source PDF link: reportsthatmatter-zszu.
- The Mueller lookalike domains and the torture report's link with a full stop: added to reportsthatmatter-i5s2.
- Phone header links: added to reportsthatmatter-f2qx.
