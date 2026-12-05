Delete this file before merging. (Also delete `review-cards/`, which only holds the images shown below.)

# Share image per paragraph (brief 25)

Branch `paragraph-share-image`, from `origin/main`. Not merged, not deployed, nothing posted. Beads covered (state untouched): `reportsthatmatter-2888` (built), `reportsthatmatter-bght.2` (not built, see "Left out"), parent epic `reportsthatmatter-bght`.

## What it does

A `?p=` link to a paragraph with no curated card used to preview with the report's title card. Now the Worker makes that paragraph its own card: its opening words in the existing quote-card design (plate left, words right, page and source in the footer).

This is option (a) of the bead, which it recommends: Cloudflare Browser Rendering from the Worker on first request, PNG kept in R2.

1. First request for the link: the page answers at once with the default card, is marked `cache-control: no-store`, and the render starts behind the response.
2. The render (2 to 3 seconds locally) puts a 64-colour 1200x630 PNG in the existing content bucket at `cards/<report>/<paragraph>.<hash>.png`.
3. Next request: `og:image` is `/assets/cards/<report>/p/<paragraph>.<hash>.png`, served by the Worker from the bucket, and the page is edge-cached as before.

The hash covers everything the card prints, so a re-ingest that changes a paragraph gets a new card and a card never changes under its URL.

## Look at first

- `src/lib/paragraph-card.ts`: the whole feature (plan, bucket check, render, store).
- `src/index.ts`: the image route (before `/assets/*`), `paragraphCard()`, and one line in `cached()` that skips a `no-store` page.
- `wrangler.toml`: a new `[browser]` binding. **This is the one thing that changes the account**: the first deploy starts using Browser Rendering on the shared Datopian account.
- `tests/paragraph-card.test.ts` (new, 19 tests) and three more in `tests/share-preview.test.ts`.

## Run it

```bash
pnpm bootstrap
pnpm wrangler dev --local --port 3135
curl -sA Twitterbot 'http://localhost:3135/reports/us-911-commission/full?p=national-intelligence-director-should-be' | grep og:image   # twice
```

The first local render downloads Chrome (145 MB) into `~/Library/Caches/.wrangler/chrome`. On this Mac wrangler's own unpacking stalled twice after one file; I unzipped the archive it had downloaded into the same folder by hand and it then worked. That folder is now on this machine.

## Evidence

The bead's acceptance check, against the local Worker (fresh bucket):

```
$ curl -sA Twitterbot 'http://localhost:3135/reports/us-911-commission/132-unity-of-effort-in-the-intelligence-community?p=national-intelligence-director-should-be' | grep og:image   # first
<meta property="og:image" content="https://reportsthatmatter.org/assets/cards/us-911-commission/default.png" />
Cache-Control: no-store
$ (same again, about 3s later)   # second
<meta property="og:image" content="https://reportsthatmatter.org/assets/cards/us-911-commission/p/national-intelligence-director-should-be.3dc3c2f4.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
Cache-Control: public, max-age=86400
$ curl -sI localhost:3135/assets/cards/us-911-commission/p/national-intelligence-director-should-be.3dc3c2f4.png
HTTP/1.1 200 OK
Content-Length: 164925
Content-Type: image/png
Cache-Control: public, max-age=31536000, immutable
PNG image data, 1200 x 630, 8-bit colormap, non-interlaced
```

Checks on the final commit:

- `pnpm typecheck`: clean.
- `pnpm test`: 1585 passed (as run inside `verify.sh`).
- `RTM_REPORT_DIRS=$HOME/src/reportsthatmatter VERIFY_SHARED=1 ./scripts/verify.sh`: "All checks passed", exit 0 (652 ticks). Without `RTM_REPORT_DIRS` five checks fail in this worktree for a reason outside the change: it sits under `~/.config/superpowers/worktrees/`, so the report repos are not beside it.

Worker bundle (`wrangler deploy --dry-run`):

| | Upload | gzip |
| :-- | --: | --: |
| Before (`origin/main`) | 1473.21 KiB | 373.56 KiB |
| After | 2607.11 KiB | 575.81 KiB |
| Change | +1133.90 KiB | +202.25 KiB |

Nearly all of it is `@cloudflare/puppeteer` (about 955 KiB); `upng-js` with pako is about 180 KiB. The Workers Paid limit is 10 MB gzip. Effect on cold-start time not measured.

### Ten real paragraphs, four reports

All rendered through the local Worker's own route (not a side script), fetched from `/assets/cards/<report>/p/…`. I looked at eight of the ten (not Grenfell 100.28 or Challenger "not clear exactly why"). All are 1200x630 and 23 to 174 KB (WhatsApp's limit is about 300 KB).

| Report | Paragraph | Length | Card shows | Size |
| :-- | :-- | --: | :-- | --: |
| 9/11 Commission | `succeeding-minutes-controllers-attempting-ascertain` | 106 | whole | 153 KB |
| 9/11 Commission | `responding-presidential-tasking-clarke-s` | 1076 | first 329, cut at a sentence | 165 KB |
| 9/11 Commission | `franks-told-us-pushing-independently` | 828 | first 414, cut at a word with … | 174 KB |
| Challenger | `4-space-shuttle-has-not-2` | 355 | whole | 127 KB |
| Challenger | `nasa-prepared-several-reports-rogers` | 825 | first 420, cut at a word with … | 135 KB |
| Challenger | `not-clear-exactly-why-51-l` | 1242 | first 419, cut at a sentence | 133 KB |
| Post Office Horizon (no plate) | `4-49-recommendation-6-following` | 50 | whole | 23 KB |
| Post Office Horizon (no plate) | `6-95-scenario-two-claimant` | 914 | first 420, cut at a word with … | 47 KB |
| Grenfell | `10-71-time-grenfell-tower` | 492 | first 420, cut at a word with … | 161 KB |
| Grenfell | `100-28-having-nowhere-else` | 395 | whole | 156 KB |

![9/11, short](review-cards/us-911-commission--succeeding-minutes-controllers-attempting-ascertain.png)
![9/11, cut at a sentence](review-cards/us-911-commission--responding-presidential-tasking-clarke-s.png)
![9/11, cut at a word](review-cards/us-911-commission--franks-told-us-pushing-independently.png)
![Challenger, whole](review-cards/challenger-accident--4-space-shuttle-has-not-2.png)
![Challenger, cut at a word](review-cards/challenger-accident--nasa-prepared-several-reports-rogers.png)
![Challenger, cut at a sentence](review-cards/challenger-accident--not-clear-exactly-why-51-l.png)
![Post Office, short, no plate](review-cards/uk-post-office-horizon-inquiry--4-49-recommendation-6-following.png)
![Post Office, cut at a word, no plate](review-cards/uk-post-office-horizon-inquiry--6-95-scenario-two-claimant.png)
![Grenfell, cut at a word](review-cards/uk-grenfell-tower-inquiry--10-71-time-grenfell-tower.png)
![Grenfell, whole](review-cards/uk-grenfell-tower-inquiry--100-28-having-nowhere-else.png)

What I noticed looking at them: the type and layout match the build-time quote cards; nothing is clipped; a paragraph number ("6.95.", "4.") leads the quote because it is part of the paragraph; the Post Office footer is cut with an ellipsis, as on its existing cards.

## Not proven here

- **Nothing ran on Cloudflare.** The render was only exercised in `wrangler dev` (local Chrome 126). The first deploy needs a smoke test: the acceptance curl above against production, twice. The puppeteer README notes that a `compatibility_date` before 2026-03-17 (ours is 2024-12-01) selects its older WebSocket behaviour; it worked locally under that date.
- **Render time on Cloudflare** is the bead's estimate (2 to 4 s), not measured.

## Cost on the shared account

Cloudflare's pricing page: Workers Paid includes 10 browser hours a month, then $0.09 an hour; 10 concurrent browsers included (monthly average of daily peaks), $2 each beyond. At about 4 s a card, 10 hours is roughly 9,000 new cards a month. There are 63,116 paragraphs today; if a crawler asked for every one in a single month that is about 70 hours, so about $5.40 once. Each card is rendered once, then served from R2. What I could not check: whether other projects on the Datopian account already use browser hours. The bead says this estimate is needed before shipping and makes it yours if it goes over the included hours.

## Defaults taken, with the alternative

- **Browser Rendering (bead's option a)**, not satori + resvg wasm (b). (b) needs no browser hours and has no cold first request, but the bead puts it at about 2 MB of bundle and the card template would have to be rewritten and kept in step by hand.
- **Default card on the first request**, as the bead says. Alternative: point `og:image` at the card straight away and render inside the image request; a crawler that waits 3 s would get the card first time, one that does not would get nothing.
- **Card name carries a content hash** (`<paragraph>.<hash>.png`); the bead wrote `<paragraph>.png`. Without it a re-ingested paragraph would keep its old card for ever.
- **Stored in the existing content bucket under `cards/`**, served under `/assets/cards/<report>/p/` so the page head states 1200x630 without touching `layout.ts`. Alternative: a bucket of its own.
- **Any visitor's request starts the render**, not only a link-preview crawler's. Alternative: render only for preview agents, which saves browser time when a search crawler walks `?p=` links but means a reader's own share is not warmed.
- **Truncation is the build-time cards' own rule** (`fitToCard`, moved from `scripts/cards.mjs` to `src/lib/card-key.ts` so both use one copy): 420 characters, cut at a sentence end when there is one in the second half, else at a word with "…". A card cut at a sentence shows no ellipsis, so it reads as the passage rather than as its opening. Alternative: always end a cut card with "…".
- **A failed render** (browser will not start, words do not fit) leaves the default card; that link is tried again at most once a minute per Worker instance, and its page is not edge-cached meanwhile.

## Left out

- **`?h=` links (bght.2)** still get the default card unless the editor made one. The same code would render them, but a `?h=` link can name any run of words, so anyone could ask for unlimited renders and bucket objects. It needs a rate limit first; that is a decision, not a default.
- **Links to a list or list item** (`<ul id>`, `<li id>`; 2,285 of them) keep the default card: only `<p>` paragraphs are read, as on the existing cards.
- **Old cards are never deleted** from the bucket after a re-ingest (about 150 KB each).
- **Docs and changelog**: not written, since the brief limits me to the route, helpers and tests. `AGENTS.md` (layout table), `docs/ARCHITECTURE.md` ("what needs a deploy"), decision 0034 and `docs/CHANGELOG.md` want a line each when this ships.

## Found on the way (not fixed: outside this brief)

- **The build-time overflow check never fires.** `assertFits` in `scripts/cards.mjs` reads `document.documentElement.scrollHeight`, which is 630 whatever the text does, because the card clips its own overflow (measured: a 1,500-character quote still reports 630; `document.body.scrollHeight` reports 1439). The new code measures the body. So no existing card has ever been checked for clipping.
- `pnpm cards --check` on this branch reports two cards differing from a fresh render: `us-duelfer-report/default.png` and `blog/reports-that-matter-is-online.png`. Neither path is touched here; I did not check whether `main` shows the same.
- `src/templates/section.ts-e` is a stray committed file (a `sed -i` backup).

## Open questions

1. Is Browser Rendering on the Datopian account all right at the cost above?
2. Should `?h=` links follow (with a rate limit), or wait?
