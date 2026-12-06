# Architecture

The current shape of the system, kept up to date as it changes. For *what to
do next*, use Beads (`bd dolt pull`, then `bd ready`). For house rules, see
[AGENTS.md](../AGENTS.md). Older
design docs under `docs/plans/` record how we got here and are not kept
current once superseded by this file.

## The one-line answer to "what needs a deploy?"

**Report text and site code are published independently, through different
mechanisms, by different people/scripts, on different schedules.**

| Change | What to run | Touches the Worker? |
| --- | --- | --- |
| A report's text (a correction, a re-ingest) | `pnpm publish-report <id>` (or the report repo's own `rtm-publish`) | No — writes straight to R2 + flips a D1 pointer |
| Site code, templates, styling, routes | `./scripts/deploy-cloudflare.sh` (`pnpm wrangler deploy`) | Yes |
| A report's plate, a share card, or the favicon (`docs/plates.md`) | `./scripts/deploy-cloudflare.sh` — they are app assets, not report content | Yes |
| A paragraph's own share card (a `?p=` link with no curated card) | Nothing: the Worker renders it on first request with Browser Rendering and keeps it in R2 under `cards/` (`src/lib/paragraph-card.ts`); a changed paragraph or card design gets a new hash, so a new card | No |
| A report's `PROCESSING.md` (how its text was made, known limitations) | `pnpm ingest aggregate`, commit, then `./scripts/deploy-cloudflare.sh` | Yes — it is prerendered into `assets/generated/`, not into the R2 content, so `publish-report` does not carry it |
| A report that has never been published | needs a Worker deploy at least once (it is served from `assets/generated/`, which is baked into the deploy) | Yes, until first published |

All ten reports are currently published (R2-pinned) — check with
`pnpm publish-report <id> --status --base https://reportsthatmatter.org`, or
look for `x-rtm-content-version` on the response: a hash means R2, the literal
string `assets` means the deploy's bundled copy. **A `wrangler deploy` does
not update a report that is already R2-pinned** — this bit us on 2026-09-11:
a full site deploy shipped, `/full` still looked fine on a quick grep for an
*unchanged* phrase, and the actual correction only went live once
`pnpm publish-report` ran. Check the corrected text itself, or the version
header, not just that the page returns 200.

## Diagram

```mermaid
flowchart TB
    subgraph ReportRepo["a report's own repo (e.g. challenger-accident)"]
        PDF["source PDF\n(archive/*.pdf, sha256-pinned)"]
        Ingest["ingest.ts\n(volumes, passes)"]
        Corr["corrections.yaml\n(human judgements:\ncorrections + dismissals)"]
        FullMD["full.md\n(rendered markdown, committed)"]
        Fidelity["fidelity.md\n(OCR suspect review queue)"]
        RBaseline["baseline.json\n(this report's own output pin)"]
        PDF -->|"pnpm ingest run <id>\n(@rtm/ingest, pinned)"| Ingest
        Ingest --> FullMD
        Ingest --> Fidelity
        Corr -.->|"applied as final pass"| Ingest
        FullMD -.->|"pnpm ingest baseline <id>"| RBaseline
    end

    subgraph SiteRepo["this repo (reportsthatmatter)"]
        Manifest["reports/manifest.yaml\n(id -> report repo dir)"]
        Aggregate["reports/&lt;id&gt;/full.md\n(aggregated copy,\npnpm ingest aggregate)"]
        Prerender["assets/generated/\n(fragments + full-body.html,\npnpm prerender — NOT committed)"]
        CorpusBaseline["reports/corpus-baseline/{id}.json\n(per-report paragraph-id pin)"]
        WorkerSrc["src/index.ts, templates/, lib/\n(Hono routes, rendering, search)"]
        Bundled["docs/CHANGELOG.md, reports/registry.yaml\n(bundled into the Worker script)"]
    end

    Manifest --> Aggregate
    FullMD --> Aggregate
    Aggregate -->|"pnpm prerender"| Prerender
    Prerender -.->|"pnpm corpus check / accept"| CorpusBaseline

    subgraph Publish["publish — no deploy"]
        PublishScript["pnpm publish-report &lt;id&gt;\n(this repo)\n— or —\npnpm exec rtm-publish &lt;id&gt;\n(the report's own repo)"]
        Endpoint["/internal/publish/:id\n(Worker, HMAC(PUBLISH_SECRET, id) token)"]
        R2[("R2: reportsthatmatter-content\nreports/&lt;id&gt;/&lt;hash&gt;/*")]
        D1Ptr[("D1: report_versions\none row per report,\ncontent_hash + published_at")]
        PublishScript -->|"1. upload objects"| Endpoint
        Endpoint --> R2
        PublishScript -->|"2. commit\n(re-derives + verifies hash first)"| Endpoint
        Endpoint -->|"flip pointer"| D1Ptr
    end

    Prerender -.->|"source for either path"| PublishScript
    FullMD -.->|"rtm-publish reads this directly"| PublishScript

    subgraph Deploy["deploy — site code + fallback content"]
        WranglerDeploy["pnpm wrangler deploy\n(./scripts/deploy-cloudflare.sh\nalways pre-renders first)"]
        WorkerScript["Worker script\n(routes + bundled text)"]
        StaticAssets["static assets\n(assets/generated/ + assets/*)"]
    end
    WorkerSrc --> WranglerDeploy
    Bundled --> WranglerDeploy
    Prerender --> WranglerDeploy
    WranglerDeploy --> WorkerScript
    WranglerDeploy --> StaticAssets

    subgraph Runtime["a request, at read time"]
        Reader(["reader's browser"])
        ContentTs["src/lib/content.ts\ncontentFor(reportId)"]
        Reader -->|"GET /reports/:id/full"| WorkerScript
        WorkerScript --> ContentTs
        ContentTs -->|"1. is there a D1 pointer?"| D1Ptr
        ContentTs -->|"yes: read reports/&lt;id&gt;/&lt;hash&gt;/…"| R2
        ContentTs -->|"no (or object missing):\nfall back to the deploy's copy"| StaticAssets
        ContentTs -->|"x-rtm-content-version:\n&lt;hash&gt; or 'assets'"| Reader
    end

    subgraph Search["search — auto-triggered by publish-report, per report"]
        IndexScript["pnpm index-search &lt;id&gt;\n(reads that report's prerendered\nfragments, writes\nbuild/search-index.&lt;id&gt;.sql)"]
        FTS[("D1: passages (FTS5)\n+ search_index_versions\n(which content_version was indexed)")]
        Apply["scripts/reindex-search.sh &lt;id&gt;\nwrangler d1 execute --remote\n--file=build/search-index.&lt;id&gt;.sql"]
        Prerender --> IndexScript --> Apply --> FTS
        PublishScript -.->|"auto, after commit\n(skipped on --rollback / --no-reindex)"| Apply
        WorkerScript -->|"GET /search"| FTS
    end

    Marks[("D1: marks\n(highlights/shares, social proof)")]
    WorkerScript <-->|"/api/mark"| Marks
    Reader <-.->|"localStorage\n(kept passages, per-browser)"| Reader
```

## The two blast-radius gates

Two different things can move, and each has its own pinned baseline —
conflating them once let a fix aimed at Leveson silently change three other
reports:

- **`pnpm ingest check`** — a report's own **markdown** against `baseline.json`
  *in that report's own repo*. Accept a real move with `pnpm ingest baseline <id>`.
- **`pnpm corpus check`** — what this repo **renders from** that markdown:
  every section's citable paragraph ids, against `reports/corpus-baseline/<id>.json`
  *in this repo*. Paragraph ids are permalinks (`src/lib/markdown.ts`), one
  stage downstream of anything a report has a pin on, so this is the only
  check that would catch a rendering-code change repointing citations across
  every report at once. Accept a real move with `pnpm corpus accept [<id>]`.

Never accept either to make the check quiet — accept because you read the
diff and meant it. `./scripts/verify.sh` runs both, plus HTTP and browser
checks against a live worker; it is the done condition (`AGENTS.md`).

## Components, briefly

- **A report repo** (`reportsthatmatter/<id>` on GitHub, e.g.
  `challenger-accident`) owns the source PDF(s), `ingest.ts` (which volumes,
  in what order, which passes), `corrections.yaml` (human judgements —
  corrections and dismissals, applied deterministically so re-ingestion is
  reproducible), and the `full.md` / `fidelity.md` / `baseline.json` that
  running the pipeline produces. `reports/manifest.yaml` in this repo says
  where each one lives (`dir: ../<id>`, a sibling checkout).
- **`@rtm/ingest`** is the pipeline library, a separate repo pinned by tag in
  both this repo's and each report repo's `package.json`. A pipeline fix is a
  release there, then a deliberate version bump in whichever `package.json`
  adopts it — never a silent float.
- **This repo (`reportsthatmatter`)** is the Hono/Cloudflare Workers site:
  routes (`src/index.ts`), page shells (`src/templates/`), markdown→HTML and
  search (`src/lib/`), the design system (`assets/styles.css`), and the CLI
  wrapper that runs the pipeline over the whole corpus (`scripts/ingest/cli.ts`).
- **Publishing** (`docs/plans/2026-09-04-content-publishing.md`) writes a
  report's rendered content to R2 under a content hash
  (`reports/<id>/<hash>/…`) and, once every object is verified readable,
  flips one row in D1 (`report_versions`) to point at it. Old hashes are
  never collected, so `--rollback <hash>` is instant and a citation stays
  valid forever, even across a correction. A report repo's own credential
  (`HMAC(PUBLISH_SECRET, report id)`) can only rewrite itself.
- **Deploying** ships the Worker script (with `docs/CHANGELOG.md` and
  `reports/registry.yaml` bundled directly into it — no separate fetch) and
  uploads `assets/generated/` as static assets, which is what serves a report
  with no R2 pointer yet. `assets/generated/` and `build/` are build output
  and are **not committed**; `./scripts/deploy-cloudflare.sh` always
  `pnpm prerender`s first so a fresh clone can't ship empty.
- **Search** is D1 FTS5 (`passages`), built from the same prerendered bytes a
  reader is served (never markdown re-rendered separately). `pnpm index-search
  <id>` scopes both the build and the `wrangler d1 execute --file=` apply to
  one report (`scripts/reindex-search.sh`) — an ~800 KB file for Challenger
  rather than the ~17 MB whole-corpus one, whose remote import hit
  Cloudflare's auth error 10000 (`reportsthatmatter-7np`); splitting by report
  is the fix, not just a speed-up. `pnpm publish-report` now runs this itself
  once a publish commits, so search stops drifting from content by default —
  see `--no-reindex` and the `--rollback` caveat in `AGENTS.md`.
  The reindex is incremental: it reads the report's rows back from D1, hashes
  them against the new prerender and writes only the paragraphs that differ,
  because D1's free tier allows 100,000 row writes a day and a full rewrite of
  one report costs about 6 per paragraph (`scripts/lib/reindex.ts`;
  `AGENTS.md` has the measured numbers and `publish-report --preflight`).
  Reads are budgeted too (5M rows a day on the free tier, spent on 2026-10-03,
  `reportsthatmatter-t4al`): `report` is an UNINDEXED FTS5 column, so
  `WHERE report = ?` reads the whole corpus. `search_index_versions.layout`
  (migration 0004) records the rowid runs holding each report's rows, so the
  reindex reads only its own rows; new rows go above the table's highest
  rowid with explicit rowids, and a trigger clears the layout when an older
  writer touches the version row. The Worker's search ranks with FTS5's
  `rank` (`ORDER BY rank`), which reads ~20 rows per query where sorting on
  `bm25()` read every match twice. `scripts/measure-d1-reads.mjs` measures both.
  `search_index_versions` records which `content_version` was indexed per
  report. `rtm-publish` self-publishing (`AGENTS.md`'s path 1) still does not
  trigger a reindex itself, but the drift it can cause no longer goes
  unnoticed: `pnpm check-search-staleness`, run against production as part of
  `./scripts/verify.sh VERIFY_BASE=…`, compares each report's
  `search_index_versions.content_version` with the content version of the
  local prerender (a hash over the section pages the indexer reads; jsk3), so
  republishing unchanged text is not stale and changed text that was not
  reindexed is. The content comparison applies only when the local prerender
  is the published text (its publish hash equals `report_versions.content_hash`);
  otherwise (no local prerender, or an `rtm-publish` of text this checkout
  never rendered) it falls back to `indexed_at` against
  `report_versions.published_at`.
  It fails loudly, naming the report and how to fix it
  (`./scripts/reindex-search.sh <id> --yes`).
- **Marks** (highlights/shares) are a D1 table plus per-browser
  `localStorage` for a reader's own kept passages — no account, nothing
  cross-device.
- **Work tracking**: Beads (`.beads/`, synced through a Dolt remote — see
  `docs/beads-sync.md`) is the source of truth for agent-actionable tasks.
  GitHub issues hold public discussion and broad epics; report ideas are
  `report-idea` beads. The report backlog and status: `reports/pipeline.yaml`.
