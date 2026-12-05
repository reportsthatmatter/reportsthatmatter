Delete this file before merging.

# Review: RTM site checks (brief 26, branch `checks-and-audit`)

Covers beads reportsthatmatter-ucl5 (checks on pull requests), reportsthatmatter-b50s (`pnpm audit:launch`) and reportsthatmatter-9fn5 (axe with an allowlist). reportsthatmatter-fd08 (renderer accessibility, in `@rtm/ingest`) is **not** done here: its `list` rule is the allowlist's one entry. No bead was claimed, closed or created. Nothing was merged, deployed, posted or published; `marketing/queue.yaml`, `marketing/poster-live.yaml`, `post-next.yml`, `docs/MARKETING.md` and the poster are untouched (the queue is only read).

## Look at first

1. [`docs/research/2026-12-05-launch-audit.md`](docs/research/2026-12-05-launch-audit.md): what the audit found, in one page. The machine's output is beside it in `2026-12-05-launch-audit/report.md`.
2. [`.github/workflows/checks.yml`](.github/workflows/checks.yml): 45 lines. It has not run on GitHub yet; it first runs when a pull request is opened from this branch.
3. [`scripts/audit-launch.mjs`](scripts/audit-launch.mjs) (the header comment is the usage) and [`tests/fixtures/axe-allow.yaml`](tests/fixtures/axe-allow.yaml).
4. [`docs/NOW.md`](docs/NOW.md): the new page, 20 lines.

## Commits

| Commit | What |
|---|---|
| `883e875f` | Part 1. The workflow, and one line in AGENTS.md |
| `020c5837` | Part 2. `pnpm audit:launch`, its tests, the allowlist, the axe step in `verify.sh`, the first report |
| `e6eb3c91` | The one finding fixed: a dead link in `docs/CHANGELOG.md` |
| `c8c2f953` | Part 3. `docs/NOW.md` rewritten; `src/templates/section.ts-e` deleted |
| `c87ff112` | Part 2 again: fixes from an independent review, and the report re-run after the changelog fix. A fifth commit rather than a rewrite of the second, because the report names the commit it ran at |

## How to run it

```bash
pnpm bootstrap                      # a fresh worktree only
pnpm audit:launch                   # builds and boots a local worker, audits it, stops it: about 5 minutes
pnpm audit:launch --no-network      # the same without Bluesky's extractor and the external-link sample
pnpm audit:launch https://reportsthatmatter.org   # production, GET only (not run tonight)
pnpm audit:launch --help
# the done condition, from a worktree that has no report repos beside it:
RTM_REPORT_DIRS=$HOME/src/reportsthatmatter VERIFY_SHARED=1 ./scripts/verify.sh
```

The report lands in `build/audit-launch/report.md` and `report.json` (`--out <dir>` to keep one). Exit 1 means a broken internal link, a queue item with a dead link or the wrong card, or a serious or critical WCAG rule that the allowlist does not name.

## Evidence

**The workflow's steps, rehearsed in a pristine depth-1 clone** with no report repos beside it (the nearest thing to a GitHub runner on this Mac): `pnpm install --frozen-lockfile`, `pnpm prerender`, `pnpm typecheck` all exit 0, then

```
 Test Files  97 passed (97)
      Tests  1561 passed | 1 skipped (1562)
   Duration  22.13s
```

`actionlint .github/workflows/checks.yml` is clean. Both `reportsthatmatter` and `ingest` are public repos, so the install needs no token. On this branch the suite is 98 files, 1,578 tests, all passing.

**The audit, one command, against a local build** (`pnpm audit:launch --port 3126 --out docs/research/2026-12-05-launch-audit`):

```
Links
  2184 links, 0 broken
Posting queue
  72 items, 0 wrong
Default share cards
  24 cards, 0 over 300 KB
desktop: axe
Pixel 7: axe, overflow and tap targets
iPhone 13: overflow and tap targets
320 px: overflow and tap targets
Bluesky's card extractor
  29 links, 0 without a card
External links
  80 of 431 sampled, 32 not 200

Passed
Report: docs/research/2026-12-05-launch-audit/report.md (285 s)
```

The run before the changelog fix exited 1: `FAILED: 1 broken internal link(s)` (`/reports/us-duelfer-report/about`, 404, linked from `/changelog`).

**The allowlist bites** (9fn5: "removing an allowlist line makes it fail"). With `allow: []`, before the fd08 entry was added:

```
FAIL axe shared quote (?h=) [desktop]: list (serious) #i-1
FAIL axe full text (small report) [desktop]: list (serious) #scope-sourcing-i | #putin-ordered-campaign-influence-us | #russia-kremlin-s-tv-seeks
FAIL axe changelog [desktop]: list (serious) #\39 -11-commission-report-2004
FAILED: 1 serious or critical accessibility rule(s) not on the allowlist
```

**Bad arguments:** `--bogus` exits 2 ("unknown flag --bogus; nothing was run"); `--port` on a port in use exits 2 ("port 3126 is in use; nothing was audited"); `--only network --no-network` exits 2.

**`verify.sh`:** `RTM_REPORT_DIRS=$HOME/src/reportsthatmatter VERIFY_SHARED=1 VERIFY_PORT=3126 ./scripts/verify.sh` at `c87ff112` exits 0: 661 checks pass, none fail, in 8 min 34 s (the Mac was busy with other runs). Its last lines:

```
Accessibility (axe-core, nine page types)
  ✓ axe home: 0 violations beyond allowlist
  ✓ axe archive: 0 violations beyond allowlist
  ✓ axe about: 0 violations beyond allowlist
  ✓ axe search results: 0 violations beyond allowlist
  ✓ axe landing: 0 violations beyond allowlist
  ✓ axe section: 0 violations beyond allowlist
  ✓ axe shared quote (?h=): 0 violations beyond allowlist
  ✓ axe full text (small report): 0 violations beyond allowlist
  ✓ axe changelog: 0 violations beyond allowlist

All checks passed.
```

The shared report repos were only read (`aggregate --shared`); `git status` in this worktree was clean afterwards.

## Findings from the audit

Listed in full in the research page. In short:

- **Fixed (trivially safe):** the changelog's Duelfer "about this edition" link was a 404, in production too. It reaches `/changelog` with the next deploy.
- **Not fixed, needs a look:** a seven-column table makes `/reports/us-ica-2017-russia-elections/full` 151 px too wide on iPhone 13 (there is no table rule in `assets/styles.css`; a fix restyles every table). `/press` goes `h1` to `h3`. The ICA report's source PDF link at dni.gov answers 404 to a script and 403 to a browser user agent.
- **Known, already owned:** header links 16 px tall on phones and all six showing (decision 0018, reportsthatmatter-f2qx); the renderer's `list` and empty-`th` violations (fd08); two OCR-mangled lookalike domains in the Mueller text that are live links (an example for reportsthatmatter-i5s2).
- **Better than October:** all 72 queue links serve their own card (66 of 68 then); Bluesky's extractor succeeds on all 24 landings and the first five queue links; the largest default card is 161 KB (291 KB then).

Three beads are drafted at the foot of the research page (table overflow, `/press` headings, the ICA source link). They are not filed.

## Defaults taken

- **The workflow runs on `pull_request` and by hand (`workflow_dispatch`), not on pushes to `main`.** The poster commits to `main` several times a day and each would start a run. To prove "it passes on main", run it by hand from the Actions tab. Alternative: add `push: branches: [main]` with a `paths-ignore` for `marketing/queue.yaml`.
- **The workflow runs `pnpm prerender` first**, because typecheck and the tests refuse to run without it. It does not run `verify.sh` (that needs the report repos, a worker and browsers).
- **The axe check is also a step in `verify.sh`** (nine pages, desktop, about 5 s on its own), as 9fn5 asks, though b50s says the audit as a whole stays out of verify. It is one block at the end of `verify.sh`; delete the block to take it out. It also runs when `VERIFY_BASE` points at production (nine GET page loads).
- **The allowlist's reason is a field (`why: reportsthatmatter-fd08`), not a `# why:` comment**, so a missing or malformed one is refused by the parser and by a test. Entries are per rule with a list of page patterns.
- **Only WCAG A/AA rules at serious or critical fail.** Best-practice rules (heading order, empty table headers) and moderate or minor ones are listed in the report and never fail.
- **With no base the command builds its own site** (prerender, editorial, dataset, local D1 migrations, search index, editor's highlights) and boots `wrangler dev` on a free port, then stops it. b50s said "a local worker from pnpm dev"; this makes it one command with nothing to start first. It writes only what `verify.sh` already writes locally.
- **The crawl reads every page without a query string**, which is the whole site (about 1,400 pages, every `/full` included), rather than a sample; links with a query are requested but not read for more links.
- **The network checks use production URLs even when the base is local**, because Bluesky's extractor has to fetch the page itself.
- **The committed report is a local run with the network checks on.** Production was not crawled: the brief said a local build. Two extra flags beyond the bead: `--only <checks>` and `--quick` (what verify uses), plus `--port`.
- **Phones:** "320 px" is Chromium at 320 by 568 with touch; tap targets are the heights of the wordmark and the header nav links.
- **`docs/NOW.md`** is a pointer page with the `bd` commands and five links; the January page is linked at its last commit rather than archived.
- **No `docs/CHANGELOG.md` entry and no lesson file**: nothing has shipped. Suggested entry on merge: "A launch audit in one command, and checks on every pull request."

## Open questions

1. **Should the axe step stay in `verify.sh`?** It adds a browser launch to every verify run. Recommendation: keep it; it is the only thing that would have caught October's contrast failure. If no answer, it stays.
2. **Table overflow on iPhone:** fix with a scrolling wrapper for all report tables, or leave until the ingest renderer's table work? Recommendation: file the drafted bead and fix it in CSS, with a look at Stern and Saville first.
3. **Run the audit against production after merging?** Recommendation: yes, once (`pnpm audit:launch https://reportsthatmatter.org`, about 2,300 GET requests), and paste its report on the pull request, as b50s's Verify asks.

## Things that went wrong on the way

- One audit run lost its local worker part-way (wrangler exited with no error while other sessions were running checks on this Mac) and reported 86 refused connections as broken links. The command now notices its worker has gone, writes no report and says so. The run was discarded and the next one passed.
- An independent review of the branch found eight weaknesses (the axe check would have passed an error page; the queue check never fetched the card file; others smaller). All eight are fixed in the fifth commit. Not done from that review: nothing.
- Not verified: the workflow on a real GitHub runner, and the audit against production.
