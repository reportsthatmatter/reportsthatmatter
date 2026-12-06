#!/usr/bin/env bash
# The done condition. Exits 0 only when the site is actually correct.
#
# Unit tests alone let "the tests pass but the page is blank" through, so this
# also boots the worker and asserts against real HTTP responses.
set -uo pipefail

cd "$(dirname "$0")/.."

# A per-run scratch dir for every log and fetched file this run produces.
# Concurrent runs (two worktrees, two agents) each get their own — nothing here
# is shared, so one run's failure can never show another run's output, and
# nothing overwrites a peer's in-flight log. Removed on a clean exit; kept
# (with its path printed) when anything failed, so the logs can still be read.
RUN_DIR=$(mktemp -d "${TMPDIR:-/tmp}/rtm-verify.XXXXXX")
FETCH_DIR="${RUN_DIR}/fetch"
mkdir -p "$FETCH_DIR"

# A free TCP port, picked by actually binding port 0 and reading back what the
# OS assigned. Used both for the port `VERIFY_PORT` doesn't override and for
# wrangler's inspector port, which has no override at all — fixed, either one
# collides the instant two runs are live on the same machine (reportsthatmatter-9ew).
free_port() {
  node -e '
    const net = require("net");
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => { process.stdout.write(String(port)); });
    });
  '
}

if [ -n "${VERIFY_PORT:-}" ]; then
  PORT="$VERIFY_PORT"
else
  PORT=$(free_port)
fi
BASE="http://localhost:${PORT}"
FAILED=0
SERVER_PID=""

pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; FAILED=$((FAILED + 1)); }
step() { printf '\n\033[1m%s\033[0m\n' "$1"; }

cleanup() {
  local exit_code=$?
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
  fi
  if [ "$exit_code" -eq 0 ]; then
    rm -rf "$RUN_DIR"
  else
    printf '\n\033[33mLogs kept at %s\033[0m\n' "$RUN_DIR"
  fi
}
trap cleanup EXIT

# ---------- static checks ----------

step "Aggregate reports"
# A report's authority is its own repo (reports/manifest.yaml). Copying here
# before pre-rendering is what stops the site serving a stale copy of a report
# that was edited where it actually lives.
# `aggregate` refuses a report repo that is the shared checkout (reportsthatmatter-m7ga): the integrator
# runs this with VERIFY_SHARED=1 (passes --shared), and so does any agent that owns no report repo (aggregate
# only reads the shared checkouts; check `git status --short reports/` before committing). An agent that owns a
# report repo sets RTM_REPORT_DIRS to worktrees (`pnpm ingest worktrees <ids>`).
if pnpm ingest aggregate ${VERIFY_SHARED:+--shared} >"${RUN_DIR}/aggregate.log" 2>&1; then
  pass "reports/ is current with each report's source of truth"
else
  fail "pnpm ingest aggregate"
  tail -20 "${RUN_DIR}/aggregate.log"
fi

step "Pre-render"
# Report pages are static assets now (#115) — generated from whatever is
# currently in reports/, not from whatever was committed last. Regenerating
# here, always, is what makes that safe: a markdown or template edit with no
# matching `pnpm prerender` run would otherwise pass every check below
# against stale output.
# The stamp check afterwards (reportsthatmatter-ue9) proves the output matches
# its inputs, the same test corpus/quality check and vitest apply on their own.
if pnpm prerender >"${RUN_DIR}/prerender.log" 2>&1 && node scripts/prerender-stamp.mjs >>"${RUN_DIR}/prerender.log" 2>&1; then
  pass "assets/generated/ is current"
else
  fail "pnpm prerender"
  tail -20 "${RUN_DIR}/prerender.log"
fi

step "Editorial layer"
# Our summaries and excerpts (editorial/*.yaml) quote the reports. A quote the
# report does not contain, or a citation to a paragraph that has moved, is
# the one error this project cannot ship — so it is checked against the pages
# just pre-rendered. --check also fails when the tracked src/generated/editorial.ts
# is stale and writes nothing (reportsthatmatter-v724); the plain run after it only
# refreshes the untracked build/editorial-highlights.json that the seed step reads.
if pnpm editorial --check >"${RUN_DIR}/editorial.log" 2>&1 && pnpm editorial >>"${RUN_DIR}/editorial.log" 2>&1; then
  pass "every editorial quote is verbatim, every citation resolves and src/generated/editorial.ts is current"
else
  fail "pnpm editorial"
  tail -30 "${RUN_DIR}/editorial.log"
fi

step "Corpus blast radius"
# Paragraph ids are permalinks, and they are produced *here*, downstream of
# anything a report's own baseline.json covers. This is the only gate that
# would see src/lib/markdown.ts repointing every citation in the archive.
if pnpm corpus check >"${RUN_DIR}/corpus.log" 2>&1; then
  pass "every report's citable ids are where the baseline says"
else
  fail "pnpm corpus check"
  tail -30 "${RUN_DIR}/corpus.log"
fi

step "Published ids still resolve"
# Every paragraph id ever published (reports/<id>/published-ids.txt) must be a current id, an alias of
# one (reports/<id>/aliases.yaml, served by the routes), or named in that file's `unmatched` list, and
# every current id must be recorded. A re-ingest that moves ids without `pnpm aliases generate`
# fails here (reportsthatmatter-q8c).
if pnpm aliases check >"${RUN_DIR}/aliases.log" 2>&1; then
  pass "every published paragraph id resolves directly, via an alias, or is listed as unmatched"
else
  fail "pnpm aliases check"
  tail -30 "${RUN_DIR}/aliases.log"
fi

step "Quality signals"
# Per-report counts of the defects readers have found (severed sentences,
# unlinked footnote markers, furniture, missing headings, <h1>, ...) against
# reports/quality-budget.yaml. Budgets start at the corpus's counts and only
# ratchet down, so this is green today and fails on any regression, or on a new
# report shipping above the corpus's typical level. It reads the aggregated
# full.md and the pages just pre-rendered above, so peer noise in a report repo
# cannot reach it. See docs/design/2026-10-02-quality-harness-plan.md.
if pnpm quality check >"${RUN_DIR}/quality.log" 2>&1; then
  pass "every report is within its quality budget"
  # Fixes lower counts; a budget left above its count is slack a regression can hide in.
  hint=$(pnpm --silent quality hint 2>/dev/null)
  [ -n "$hint" ] && printf '%s\n' "$hint" | sed 's/^/    /'
else
  fail "pnpm quality check"
  tail -40 "${RUN_DIR}/quality.log"
fi

step "Pipeline record"
# reports/pipeline.yaml says how far each unit has got; `pnpm pipeline status` derives the same from the
# artefacts (manifest, full.md, golden pages, editorial, queue, changelog) and fails on a claim they do not
# support. A failure since 2026-11-22 (project 2601, Rufus): fix the row, or waive a known gap against the bead
# that owns it (`waive:`). Offline: the served-hash check needs `pnpm pipeline status --network`.
if pnpm pipeline status --check >"${RUN_DIR}/pipeline.log" 2>&1; then
  pass "reports/pipeline.yaml agrees with the artefacts"
else
  fail "reports/pipeline.yaml drifts from the artefacts; \`pnpm pipeline status\`"
  sed -n '/^problems/,/^$/p' "${RUN_DIR}/pipeline.log" | head -12
fi

step "Typecheck"
if pnpm typecheck >"${RUN_DIR}/typecheck.log" 2>&1; then
  pass "tsc --noEmit"
else
  fail "tsc --noEmit"
  tail -20 "${RUN_DIR}/typecheck.log"
fi

step "Unit tests"
if pnpm test >"${RUN_DIR}/test.log" 2>&1; then
  pass "$(grep -oE 'Tests +[0-9]+ passed' "${RUN_DIR}/test.log" | tail -1)"
else
  fail "vitest"
  tail -30 "${RUN_DIR}/test.log"
fi

step "Installed pipeline"
# A report repo whose node_modules lags its pin (a bump, no `pnpm install` there) crashes the checks below on
# a missing export instead of showing a diff (reportsthatmatter-14su). Name the repo and the fix first.
if pnpm ingest preflight >"${RUN_DIR}/preflight.log" 2>&1; then
  pass "each repo's installed @rtm/ingest is the one it pins"
else
  fail "installed @rtm/ingest differs from a pin"
  tail -30 "${RUN_DIR}/preflight.log"
fi

step "Ingestion fidelity"
if [ -f scripts/ingest/cli.ts ] && [ -d reports/jack-smith-vol1 ]; then
  if pnpm ingest verify >"${RUN_DIR}/ingest.log" 2>&1; then
    pass "report fidelity checks"
  else
    fail "report fidelity checks"
    tail -30 "${RUN_DIR}/ingest.log"
  fi
else
  printf '  \033[33m–\033[0m ingestion not yet built; skipping\n'
fi

step "Page anchors"
# Where each %%page N%% marker lands, checked from the PDF text layer alone (s24x): the pipeline's own
# "pages anchored" comes from the alignment that placed the markers, so it cannot fail. Counts are held to
# reports/anchor-budget.yaml; `pnpm ingest anchors <id>` lists them.
if pnpm ingest anchors --check >"${RUN_DIR}/anchors.log" 2>&1; then
  pass "page markers within their budgets"
else
  fail "page markers over budget (pnpm ingest anchors <id>)"
  grep -E "> budget|^[a-z0-9-]+: " "${RUN_DIR}/anchors.log" | tail -30
fi

step "Ingestion regression"
# A heuristic change that moves any report's output fails here unless the
# baseline moves with it. The Leveson fix changed three other reports
# silently (#118); this is what would have caught it.
if pnpm ingest check >"${RUN_DIR}/ingest-check.log" 2>&1; then
  pass "every report matches its baseline"
else
  fail "report output moved without a baseline update"
  tail -30 "${RUN_DIR}/ingest-check.log"
fi

# ---------- live site checks ----------

if [ -n "${VERIFY_BASE:-}" ]; then
  # Check a deployed environment instead of a local worker. Some failures only
  # exist in production — /health once flapped 200/404 because the asset router
  # answered before the Worker on some edges, which no local run can reproduce.
  BASE="$VERIFY_BASE"
  step "Checking deployed site ${BASE}"

  # A flapping route looks fine if you only ask once.
  codes=$(for _ in $(seq 1 6); do
    curl -s -o /dev/null -w '%{http_code} ' "${BASE}/health"
  done)
  if [ "$(echo "$codes" | tr ' ' '\n' | sort -u | grep -c .)" = "1" ]; then
    pass "/health stable across repeats (${codes% })"
  else
    fail "/health is not stable: ${codes% }"
  fi

  # A report can be published without going through pnpm publish-report's own
  # reindex step — rtm-publish, a report repo's self-publish CLI, is one such
  # path (reportsthatmatter-9j2). This is meaningless against local D1, which
  # never carries a real report_versions row, so it only runs here.
  if pnpm check-search-staleness --yes >"${RUN_DIR}/search-staleness.log" 2>&1; then
    pass "search index matches what is published"
  else
    fail "search index has drifted from what is published"
    tail -20 "${RUN_DIR}/search-staleness.log"
  fi
else
  step "Database"
  # Local-only: never touches the remote D1 database VERIFY_BASE mode would
  # otherwise be checking. Migrations first (idempotent — a fresh checkout
  # and a checkout mid-session both just work), then the search index (#100),
  # rebuilt from whatever pnpm prerender just wrote, so it can never test
  # against a stale one either.
  if pnpm wrangler d1 migrations apply reportsthatmatter-marks --local >"${RUN_DIR}/d1-migrate.log" 2>&1; then
    pass "D1 migrations applied"
  else
    fail "D1 migrations"
    tail -20 "${RUN_DIR}/d1-migrate.log"
  fi

  if pnpm index-search >"${RUN_DIR}/index-search.log" 2>&1; then
    if pnpm wrangler d1 execute reportsthatmatter-marks --local --file=build/search-index.sql >"${RUN_DIR}/index-apply.log" 2>&1; then
      pass "search index built and applied"
    else
      fail "applying the search index"
      tail -20 "${RUN_DIR}/index-apply.log"
    fi
  else
    fail "pnpm index-search"
    tail -20 "${RUN_DIR}/index-search.log"
  fi

  # The editor's highlights (decision 0014): the phone e2e lands on one and checks its "Editor's highlight" label,
  # so a fresh worktree's local D1 must hold them. Diff-only, so a re-run writes nothing.
  if pnpm seed-highlights >"${RUN_DIR}/seed-highlights.log" 2>&1; then
    pass "editor's highlights seeded (local D1)"
  else
    fail "pnpm seed-highlights (local)"
    tail -20 "${RUN_DIR}/seed-highlights.log"
  fi

  step "Booting worker on :${PORT}"
  # wrangler dev's inspector port has no override of its own and defaults to a
  # fixed 9229 — the same collision VERIFY_PORT exists to avoid, just for
  # devtools instead of HTTP, so it gets a free port too.
  INSPECTOR_PORT=$(free_port)
  pnpm wrangler dev --local --port "$PORT" --inspector-port "$INSPECTOR_PORT" >"${RUN_DIR}/wrangler.log" 2>&1 &
  SERVER_PID=$!

  for _ in $(seq 1 60); do
    curl -sf "${BASE}/health" >/dev/null 2>&1 && break
    sleep 1
  done

  if ! curl -sf "${BASE}/health" >/dev/null 2>&1; then
    fail "worker did not start"
    tail -30 "${RUN_DIR}/wrangler.log"
    printf '\n\033[31m%d check(s) failed\033[0m\n' "$FAILED"
    exit 1
  fi
  pass "worker responding"
fi

# /health answers before the bundle finishes building, so wait until a real
# report page is actually rendering before asserting on page content.
FIRST_ID=$(sed -n 's/^[[:space:]]*- id:[[:space:]]*//p' reports/registry.yaml | head -1)
if [ -n "$FIRST_ID" ]; then
  for _ in $(seq 1 60); do
    curl -s "${BASE}/reports/${FIRST_ID}/full" | grep -qF -- 'class="permalink"' && break
    sleep 1
  done
fi

step "Routes"

check_status() {
  local path="$1" expected="$2"
  local got
  got=$(curl -s -o /dev/null -w '%{http_code}' "${BASE}${path}")
  if [ "$got" = "$expected" ]; then
    pass "${path} → ${got}"
  else
    fail "${path} → ${got} (expected ${expected})"
  fi
}

# Fetch to a file rather than piping into grep: `grep -q` exits on first match,
# which SIGPIPEs curl, and under `pipefail` that turns a passing check into a
# failing one on any response large enough to still be streaming.
# (FETCH_DIR was created under RUN_DIR at the top; the one `cleanup` trap there
# already covers it.)

fetch() {
  local path="$1"
  local cache="${FETCH_DIR}/$(echo "$path" | tr '/' '_')"
  [ -f "$cache" ] || curl -s "${BASE}${path}" -o "$cache"
  printf '%s' "$cache"
}

check_contains() {
  local path="$1" needle="$2"
  if grep -qF -- "$needle" "$(fetch "$path")"; then
    pass "${path} contains \"${needle}\""
  else
    fail "${path} missing \"${needle}\""
  fi
}

check_absent() {
  local path="$1" needle="$2"
  if grep -qF -- "$needle" "$(fetch "$path")"; then
    fail "${path} still contains \"${needle}\""
  else
    pass "${path} free of \"${needle}\""
  fi
}

check_status /health 200
check_status / 200
check_status /reports 200
check_status /about 200
check_status /reports/does-not-exist 404

check_contains / "Reports that Matter"
check_contains / "/assets/styles.css"
check_absent  / "cdn.tailwindcss.com"
check_contains /assets/styles.css "--canvas"
check_contains /assets/share.js "Highlight-to-share"
check_status /changelog 200
check_contains /changelog "What has changed"

# A report's own processing notes (PROCESSING.md) — served from the deploy's
# assets, linked from the report only when it has written them.
check_status /reports/uk-saville-inquiry/processing 200
check_contains /reports/uk-saville-inquiry/processing "Known limitations"
check_status /reports/us-ica-2017-russia-elections/processing 200
check_contains /reports/us-ica-2017-russia-elections/processing "Annex B (page 13)"
check_contains /reports/uk-saville-inquiry "About this edition"
check_status /reports/jack-smith-vol1/processing 404
check_contains /reports/uk-covid-inquiry-module-2/processing "post-publication amends"
check_contains /reports/us-duelfer-report/processing "slightly revised version"

# A report's landing page (g0w.8): our layer, when the report has one.
check_contains "/reports/jack-smith-vol1" "Where to start reading"
# (Every report now has, or is about to have, a landing page, so there is no
# stable report to check the plain contents page against here;
# tests/social-proof-routes.test.ts covers it with the editorial layer mocked out.)
check_contains "/reports/challenger-accident" "Where to start reading"
check_absent  /reports/jack-smith-vol1 "About this edition"
check_status /sitemap.xml 200
check_contains /sitemap.xml "/reports/jack-smith-vol1/the-law"
check_status /llms.txt 200
check_contains /llms.txt "/reports/jack-smith-vol1"
check_contains /sitemap.xml "<lastmod>"
check_status /robots.txt 200
check_contains /robots.txt "Sitemap:"

# Full-text search (#100) — /search reclaimed this path from the legacy
# archive redirect once the site had a real implementation of its own.
check_status /search 200
check_contains /search 'name="q"'
check_contains / 'href="/search"'

# Social proof (#96) — malformed input must not touch the database, and a
# well-formed one must not error even before a real reader ever sends one.
bad_mark=$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BASE}/api/mark" \
  -H 'content-type: application/json' -d '{"kind":"not-a-real-kind"}')
[ "$bad_mark" = "400" ] && pass "/api/mark rejects a malformed event → 400" \
  || fail "/api/mark accepted a malformed event → ${bad_mark}"

good_mark=$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BASE}/api/mark" \
  -H 'content-type: application/json' \
  -d '{"report":"verify-smoke","section":"s","paragraph":"p","exact":"e","kind":"share"}')
[ "$good_mark" = "204" ] && pass "/api/mark accepts a well-formed event → 204" \
  || fail "/api/mark rejected a well-formed event → ${good_mark}"

step "Report pages"
IDS=$(sed -n 's/^[[:space:]]*- id:[[:space:]]*//p' reports/registry.yaml)
if [ -z "$IDS" ]; then
  fail "no reports in registry"
fi
for id in $IDS; do
  # The report root is now a contents page; the text lives on sections and /full.
  check_status "/reports/${id}" 200
  check_contains "/reports/${id}" "Contents"
  check_contains "/reports/${id}" "/reports/${id}/full"

  check_status "/reports/${id}/full" 200
  check_contains "/reports/${id}/full" 'class="permalink"'
  check_contains "/reports/${id}/full" 'id="share-pop"'
  check_contains "/reports/${id}/full" '/assets/social-proof.js'
  # A wide table scrolls on a phone and must then take keyboard focus (assets/tables.js).
  check_contains "/reports/${id}/full" '/assets/tables.js'
  check_status "/reports/${id}/not-a-real-section" 404

  # Social proof (#96): a D1 hiccup must never cost a reader the document, so
  # this must always answer 200 with a JSON list, empty or not.
  check_status "/reports/${id}/marks" 200
  check_contains "/reports/${id}/marks" "["

  # A shared passage link must land on the section holding it, not the contents.
  first_para=$(grep -oE '<p id="[a-z0-9-]+"' "$(fetch "/reports/${id}/full")" | head -1 | sed 's/.*id="//;s/"//')
  if [ -n "$first_para" ]; then
    routed=$(curl -s -o /dev/null -w '%{redirect_url}' "${BASE}/reports/${id}?p=${first_para}")
    case "$routed" in
      *"/reports/${id}/"*"#${first_para}") pass "?p=${first_para} routes to its section" ;;
      *) fail "?p=${first_para} routed to '${routed}'" ;;
    esac

    # The base /full page is a static asset now (#115) — nothing here is
    # "cold" in the sense that used to matter. What still needs proving on a
    # never-seen-before URL is the ?p=/?h= branch, which renders dynamically
    # and sits behind the cached() wrapper's exact-URL cache — a cache-buster
    # guarantees this exact URL was never hit before, local or production.
    cold_url="/reports/${id}/full?p=${first_para}&cachebust=$(date +%s%N)"
    cold_file="${FETCH_DIR}/cold_${id}"
    cold_status=$(curl -s -o "$cold_file" -w '%{http_code}' "${BASE}${cold_url}")
    if [ "$cold_status" = "200" ]; then
      if grep -qF "id=\"${first_para}\"" "$cold_file"; then
        pass "?p=${first_para} (cache-busted, never-cached URL) renders the named paragraph"
      else
        fail "?p=${first_para} (cache-busted) 200 but missing the named paragraph"
      fi
    else
      fail "?p=${first_para} (cache-busted) → ${cold_status}"
    fi

    # The cache-busted fetch above cannot see a stale entry. Fetch the shared-link URL as people hold it
    # (no buster): its x-rtm-content-version must be the version the report page serves now. A day-long
    # edge cache that outlived a deploy served v0.21.0 text ~10h after v0.22.0 (reportsthatmatter-h3iu).
    # Against a local worker both are "assets", which proves only that the header is there.
    page_version=$(curl -s -D - -o /dev/null "${BASE}/reports/${id}/full?p=${first_para}" | tr -d '\r' | awk -F': ' 'tolower($1)=="x-rtm-content-version"{print $2}')
    live_version=$(curl -s -I "${BASE}/reports/${id}" | tr -d '\r' | awk -F': ' 'tolower($1)=="x-rtm-content-version"{print $2}')
    if [ -n "$page_version" ] && [ "$page_version" = "$live_version" ]; then
      pass "?p= page serves the published version (${page_version})"
    else
      fail "?p= page serves content version '${page_version}', the report is at '${live_version}' (stale edge cache?)"
    fi

    # Full-text search (#100) — a real word from this report, not a
    # hardcoded phrase content drift could break: paragraph ids are derived
    # from a passage's own opening words, so splitting one apart gives a
    # word actually in the report's text, guaranteed to still be there for
    # as long as the id it came from routes correctly (already checked above).
    search_word=$(echo "$first_para" | tr '-' '\n' | awk 'length($0) > 4' | head -1)
    if [ -n "$search_word" ]; then
      search_file="${FETCH_DIR}/search_${id}"
      curl -s "${BASE}/search?q=${search_word}&report=${id}" -o "$search_file"
      if grep -qF "href=\"/reports/${id}/" "$search_file"; then
        pass "search finds \"${search_word}\" in ${id} and links back into it"
      else
        fail "search for \"${search_word}\" in ${id} (from ${first_para}) found nothing linking back"
      fi
    fi
  fi

  # Sidenotes only exist where the source has footnotes. uk-hillsborough-panel
  # is a known exception: its citations are a numbered list ("1. Statement
  # of...  2. Letter from...", not superscript markers), which the
  # footnote-block parser sometimes still misreads a handful of as `[^N]:`
  # definitions — themselves mis-parsed date/list fragments, not real notes
  # (reportsthatmatter-r19, reportsthatmatter-gpy). Fixing
  # reportsthatmatter-axw's date/phone-number false positives removed the
  # one marker that happened to link to one of those, which is correct, and
  # leaves this report with zero genuine sidenotes to show — not a
  # regression in linking, a pre-existing parsing gap this exposed.
  if [ "$id" != "uk-hillsborough-panel" ]; then
    src=$(sed -n "/- id: ${id}\$/,/^$/p" reports/registry.yaml | sed -n 's/.*source_path:[[:space:]]*//p')
    if [ -n "$src" ] && grep -q '^\[\^' "$src" 2>/dev/null; then
      check_contains "/reports/${id}/full" 'class="sidenote"'
    fi
  fi
  # Positional ids renumber on every re-ingest and silently break citations.
  check_absent  "/reports/${id}/full" '<p id="p-1"'
done

step "Browser end-to-end"
if pnpm exec node scripts/e2e.mjs "$BASE" >"${RUN_DIR}/e2e.log" 2>&1; then
  while IFS= read -r line; do pass "$line"; done < <(grep '^ok ' "${RUN_DIR}/e2e.log" | sed 's/^ok //')
else
  fail "browser checks"
  tail -40 "${RUN_DIR}/e2e.log"
fi

step "Browser end-to-end on phones (iPhone/WebKit, Pixel/Chromium)"
if pnpm exec node scripts/e2e-mobile.mjs "$BASE" >"${RUN_DIR}/e2e-mobile.log" 2>&1; then
  while IFS= read -r line; do pass "$line"; done < <(grep '^ok ' "${RUN_DIR}/e2e-mobile.log" | sed 's/^ok //')
else
  fail "phone browser checks (WebKit missing? pnpm exec playwright install webkit)"
  tail -40 "${RUN_DIR}/e2e-mobile.log"
fi

step "Accessibility (axe-core, nine page types, desktop and Pixel 7)"
# An accessibility regression (contrast, landmarks, list structure) fails here the way a layout regression does
# (reportsthatmatter-9fn5). This is the launch audit's axe check on nine pages, desktop and Pixel 7 (a report table
# scrolls only on a phone, and desktop alone missed that it was not keyboard-reachable), about 10 s: a serious
# or critical WCAG A/AA rule fails unless tests/fixtures/axe-allow.yaml lists it with the bead that owns the fix.
# `pnpm audit:launch` runs the full set (more pages, a phone profile, links, cards). GET requests only.
if pnpm exec tsx scripts/audit-launch.mjs "$BASE" --only axe --quick --no-network --out "${RUN_DIR}/axe" >"${RUN_DIR}/axe.log" 2>&1; then
  while IFS= read -r line; do pass "$line"; done < <(grep '^ok ' "${RUN_DIR}/axe.log" | sed 's/^ok //')
else
  fail "accessibility: a rule not in tests/fixtures/axe-allow.yaml (rule, impact, first selectors below)"
  grep '^FAIL ' "${RUN_DIR}/axe.log" || tail -20 "${RUN_DIR}/axe.log"
fi

# ---------- verdict ----------

if [ "$FAILED" -eq 0 ]; then
  printf '\n\033[32mAll checks passed.\033[0m\n'
  exit 0
fi

printf '\n\033[31m%d check(s) failed.\033[0m\n' "$FAILED"
exit 1
