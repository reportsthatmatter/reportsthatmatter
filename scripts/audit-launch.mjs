/* The launch audit as one command (reportsthatmatter-b50s, -9fn5): links, the posting queue's cards, phones,
 * accessibility and link previews, written up as a report.
 *
 *   pnpm audit:launch [<base>] [--no-network] [--out <dir>] [--only <checks>] [--quick] [--port <n>]
 *
 *   <base>         The site to audit, e.g. https://reportsthatmatter.org or http://localhost:8787. Left out, the
 *                  command builds and boots its own local worker (pnpm prerender, the dataset, the local D1 search
 *                  index and editor's highlights, then wrangler dev on a free port or --port) and stops it at the end.
 *   --no-network   Skip the two checks that leave the site: Bluesky's card extractor and the external-link sample.
 *   --out <dir>    Where report.md and report.json go (default build/audit-launch).
 *   --only <list>  Comma-separated checks to run: crawl,queue,cards,phones,axe,network (default: all).
 *   --quick        The nine pages verify.sh checks, on desktop and Pixel 7 (with --only axe this is verify's step).
 *                  The phone matters: a table scrolls only on a phone, and scrolling regions have rules of their own.
 *
 * What it checks:
 *   crawl    Every internal link on every page of the site (home, the archive, the sitemap, every landing, /full
 *            and section, and the ?p=/?h= links they carry). Exit 1 if any does not end at 200.
 *   queue    Each marketing/queue.yaml item: its link is 200 and its og:image is its card. Exit 1 on a mismatch.
 *   cards    Byte size of each report's default share card; warns over 300 KB (WhatsApp's limit).
 *   phones   iPhone 13 (WebKit), Pixel 7 (Chromium) and a 320 px screen: sideways overflow per page type and the
 *            height of the header's links. Report only.
 *   axe      axe-core (WCAG 2 A/AA, 2.1 AA, best practice) on about 15 page types, desktop and Pixel 7. Exit 1 on a
 *            serious or critical WCAG rule that tests/fixtures/axe-allow.yaml does not list.
 *   network  Bluesky's public extractor (cardyb.bsky.app) on the first 5 queue links and every landing, and up to 80
 *            external links 400 ms apart. Report only. These read production URLs whatever <base> is.
 *
 * Read-only: GET requests, never a POST, so it is safe against production. Not part of verify.sh, except the quick
 * axe step. Exit 0 pass, 1 a failing check, 2 a bad argument.
 */
import "./lib/help.mjs";
import { chromium, devices, webkit } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exitOnUnknownFlags } from "./lib/args.ts";
import { AXE_TAGS, FLAGS, PRODUCTION, VALUED_FLAGS, auditPages, extractLinks, failures, judgeAxe, judgeQueueItem, ogImage, onBase, parseAllowlist, parseArgs, pathOf, queueItems, renderReport, reportIds, sample } from "./lib/audit-launch.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
exitOnUnknownFlags(argv, FLAGS, VALUED_FLAGS);
let options;
try {
  options = parseArgs(argv);
} catch (error) {
  console.error(`${error.message}; nothing was run (see --help)`);
  process.exit(2);
}

const started = Date.now();
const say = (line) => console.log(line);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (check) => options.checks.includes(check);
const CARD_LIMIT = 300 * 1024;
const AGENT = "Mozilla/5.0 (compatible; reportsthatmatter-audit; +https://reportsthatmatter.org/about)";

/* ---------- a local worker, when no base was given ---------- */

const freePort = () =>
  new Promise((done, fail) => {
    const srv = createServer();
    srv.on("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => done(port));
    });
  });

const portIsFree = (port) =>
  new Promise((done) => {
    const srv = createServer();
    srv.on("error", () => done(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => done(true)));
  });

let worker = null;
let workerDied = false;
const stopWorker = () => {
  if (!worker) return;
  // Its own process group (wrangler starts workerd under it), and nothing else.
  try {
    process.kill(-worker.pid, "SIGTERM");
  } catch {}
  worker = null;
};
process.on("exit", stopWorker);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));

async function bootLocal() {
  const logDir = join(root, "build/audit-launch");
  mkdirSync(logDir, { recursive: true });
  const run = (label, cmd, args) => {
    say(`  ${label}`);
    try {
      execFileSync(cmd, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    } catch (error) {
      console.error(`${label} failed:\n${String(error.stdout ?? "").slice(-1500)}${String(error.stderr ?? "").slice(-1500)}`);
      process.exit(1);
    }
  };
  say("Building a local site to audit");
  run("pnpm prerender", "pnpm", ["prerender"]);
  run("pnpm editorial", "pnpm", ["editorial"]);
  run("pnpm dataset", "pnpm", ["dataset"]); // /data's downloads, as deploy-cloudflare.sh builds them
  run("local D1: migrations", "pnpm", ["wrangler", "d1", "migrations", "apply", "reportsthatmatter-marks", "--local"]);
  run("local D1: search index", "pnpm", ["index-search"]);
  run("local D1: apply the index", "pnpm", ["wrangler", "d1", "execute", "reportsthatmatter-marks", "--local", "--file=build/search-index.sql"]);
  run("local D1: editor's highlights", "pnpm", ["seed-highlights"]);

  const port = options.port ?? (await freePort());
  // A port someone else holds would have the audit read their site, not this build.
  if (options.port && !(await portIsFree(port))) {
    console.error(`port ${port} is in use; nothing was audited (pick another --port, or pass that server's URL as <base>)`);
    process.exit(2);
  }
  const inspector = await freePort();
  const log = join(logDir, "wrangler.log");
  const fd = openSync(log, "w");
  worker = spawn("pnpm", ["wrangler", "dev", "--local", "--port", String(port), "--inspector-port", String(inspector)], { cwd: root, detached: true, stdio: ["ignore", fd, fd] });
  worker.on("exit", () => {
    if (worker) workerDied = true; // stopWorker clears `worker` first, so this is only an exit nobody asked for
  });
  const base = `http://localhost:${port}`;
  // /health answers before the bundle has built: wait for a real report page (AGENTS.md, Gotchas).
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    if (worker.exitCode !== null) break;
    try {
      const archive = await fetch(`${base}/reports`);
      const id = archive.ok ? reportIds(await archive.text())[0] : null;
      if (id && (await (await fetch(`${base}/reports/${id}/full`)).text()).includes('class="permalink"')) {
        say(`  worker on ${base}`);
        return base;
      }
    } catch {}
  }
  console.error(`the local worker did not start; see ${log}`);
  process.exit(1);
}

const base = options.base ?? (await bootLocal());
const local = /\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base);

/* ---------- fetching ---------- */

/** GET only. Follows redirects; reads the body only when asked and only for HTML or XML. */
async function get(url, { body = false, timeout = 60000, headers = {} } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeout), headers });
      // A busy edge is not a broken link: wait and ask once more.
      if ([429, 502, 503].includes(res.status) && attempt < 1) {
        await res.body?.cancel();
        await sleep(Math.min(10, Number(res.headers.get("retry-after")) || 2) * 1000);
        continue;
      }
      const type = res.headers.get("content-type") ?? "";
      const text = /html|xml/.test(type);
      const out = { status: res.status, url: res.url, redirected: res.redirected, type, html: null, bytes: Number(res.headers.get("content-length") ?? 0) };
      if (body === "bytes") out.bytes = (await res.arrayBuffer()).byteLength;
      else if (body && text) out.html = await res.text();
      else await res.body?.cancel();
      return out;
    } catch (error) {
      // One retry: a local worker under load now and then drops a connection.
      if (attempt >= 1) return { status: 0, redirected: false, type: "", html: null, bytes: 0, error: error.cause?.code ?? error.name ?? String(error) };
      await sleep(500);
    }
  }
}

async function pool(items, size, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await work(item);
      }
    }),
  );
}

const audit = {
  date: new Date().toLocaleDateString("en-CA"),
  base,
  local,
  commit: (() => {
    try {
      return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    } catch {
      return "unknown";
    }
  })(),
  seconds: 0,
  checks: options.checks,
  quick: options.quick,
};

const queuePath = join(root, "marketing/queue.yaml");
const queue = existsSync(queuePath) ? queueItems(readFileSync(queuePath, "utf8")) : [];
const external = new Map(); // url → the page it was first seen on
const defaultCards = new Map(); // card path → how many landings use it

/* ---------- crawl ---------- */

// A page is read for its links when it has no query string: that is every page type the site has. A link with
// a query (?p=, ?h=, /search?q=) is requested and must end at 200, but what it links to is its bare page's.
async function crawl() {
  say("Links");
  const seeds = ["/", "/reports", "/about", "/press", "/highlights", "/search", "/search?q=intelligence", "/changelog", "/blog", "/blog/feed.xml", "/newsletter", "/data", "/sitemap.xml", "/robots.txt", "/llms.txt"];
  const seen = new Map(); // url → { status, from, redirected, error }
  let frontier = seeds.map((path) => ({ url: base + path, from: null }));
  for (const f of frontier) seen.set(f.url, { from: f.from });
  let sources = 0;
  let reports = 0;
  while (frontier.length) {
    const found = [];
    await pool(frontier, local ? 8 : 4, async ({ url }) => {
      const u = new URL(url);
      const read = !u.search;
      const res = await get(url, { body: read });
      Object.assign(seen.get(url), { status: res.status, redirected: res.redirected, error: res.error });
      if (!res.html || res.status !== 200) return;
      sources++;
      if (/^\/reports\/[a-z0-9-]+$/.test(u.pathname)) {
        reports++;
        const card = ogImage(res.html);
        if (card) defaultCards.set(new URL(card, PRODUCTION).pathname, (defaultCards.get(new URL(card, PRODUCTION).pathname) ?? 0) + 1);
      }
      const links = extractLinks(res.html, res.url || url, base);
      for (const link of links.internal) found.push({ url: link, from: url });
      for (const link of links.external) if (!external.has(link)) external.set(link, url);
    });
    frontier = [];
    for (const f of found) {
      if (seen.has(f.url)) continue;
      seen.set(f.url, { from: f.from });
      frontier.push(f);
    }
    say(`  ${seen.size - frontier.length} requested, ${frontier.length} more found`);
  }
  const all = [...seen.entries()].map(([url, r]) => ({ url, ...r }));
  const broken = all.filter((r) => r.status !== 200).map((r) => ({ url: r.url, status: r.status, ...(r.from ? { from: r.from } : {}), ...(r.error ? { error: r.error } : {}) }));
  audit.crawl = { sources, requests: all.length, unique: all.length, redirected: all.filter((r) => r.redirected && r.status === 200).length, broken, reports };
  say(`  ${all.length} links, ${broken.length} broken`);
}

/** The landings' default cards and external links, when the crawl that would have gathered them is not run. */
async function landingsOnly() {
  const archive = await get(`${base}/reports`, { body: true });
  for (const id of reportIds(archive.html ?? "")) {
    const res = await get(`${base}/reports/${id}`, { body: true });
    const card = res.html ? ogImage(res.html) : null;
    if (card) defaultCards.set(new URL(card, PRODUCTION).pathname, (defaultCards.get(new URL(card, PRODUCTION).pathname) ?? 0) + 1);
    if (res.html) for (const link of extractLinks(res.html, `${base}/reports/${id}`, base).external) if (!external.has(link)) external.set(link, `${base}/reports/${id}`);
  }
}

/* ---------- posting queue ---------- */

async function checkQueue() {
  say("Posting queue");
  const results = [];
  await pool(queue, local ? 8 : 4, async (item) => {
    const res = await get(onBase(item.link, base), { body: true });
    results.push(judgeQueueItem(item, res.status, res.html ?? ""));
  });
  // The card itself must be there: an og:image naming a file that was never deployed previews as nothing.
  const cards = new Map();
  await pool([...new Set(results.filter((r) => r.ok && r.card).map((r) => r.card))], local ? 8 : 4, async (card) => {
    const res = await get(`${base}/${card.replace(/^\//, "")}`);
    cards.set(card, res.status === 200 && res.type.startsWith("image/") ? null : `its card /${card} answered ${res.status}${res.status === 200 ? ` as ${res.type || "no type"}` : ""}`);
  });
  for (const r of results) if (r.ok && r.card && cards.get(r.card)) Object.assign(r, { ok: false, problem: cards.get(r.card) });
  const order = new Map(queue.map((item, i) => [item.id, i]));
  results.sort((a, b) => order.get(a.id) - order.get(b.id));
  audit.queue = { items: queue.length, withCard: queue.filter((i) => i.card).length, results };
  say(`  ${queue.length} items, ${results.filter((r) => !r.ok).length} wrong`);
}

/* ---------- default cards ---------- */

async function checkCards() {
  say("Default share cards");
  const results = [];
  for (const [path, usedBy] of defaultCards) {
    const res = await get(base + path, { body: "bytes" });
    results.push({ path, bytes: res.bytes, status: res.status, usedBy });
  }
  audit.cards = { limit: CARD_LIMIT, results };
  say(`  ${results.length} cards, ${results.filter((r) => r.bytes > CARD_LIMIT).length} over 300 KB`);
}

/* ---------- phones and axe ---------- */

async function browsers() {
  const firstQueueLink = queue[0] ? pathOf(queue[0].link) : null;
  const pages = auditPages(firstQueueLink).filter((p) => !options.quick || p.core);
  const profiles = [
    { name: "desktop", engine: chromium, context: { viewport: { width: 1280, height: 800 } }, axe: true, phone: false },
    { name: "Pixel 7", engine: chromium, context: { ...devices["Pixel 7"] }, axe: true, phone: true },
    { name: "iPhone 13", engine: webkit, context: { ...devices["iPhone 13"] }, axe: false, phone: true },
    { name: "320 px", engine: chromium, context: { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, axe: false, phone: true },
  ]
    .map((p) => ({ ...p, axe: p.axe && has("axe"), phone: p.phone && has("phones") && !options.quick }))
    .filter((p) => (p.axe || p.phone) && (!options.quick || p.name === "desktop" || p.name === "Pixel 7"));
  const axeSource = has("axe") ? readFileSync(join(root, "node_modules/axe-core/axe.min.js"), "utf8") : "";
  const allow = has("axe") ? parseAllowlist(readFileSync(join(root, "tests/fixtures/axe-allow.yaml"), "utf8")) : [];
  const phoneResults = [];
  const missing = [];
  const axeRuns = [];

  for (const profile of profiles) {
    say(`${profile.name}: ${[profile.axe && "axe", profile.phone && "overflow and tap targets"].filter(Boolean).join(", ")}`);
    let browser;
    try {
      browser = await profile.engine.launch();
    } catch (error) {
      const fix = `pnpm exec playwright install ${profile.engine.name()}`;
      missing.push(`${profile.name} (${profile.engine.name()} would not start; ${fix})`);
      if (profile.axe) for (const p of pages) axeRuns.push({ page: p.name, path: p.path, profile: profile.name, violations: [], error: `${profile.engine.name()} would not start; ${fix}` });
      say(`  not run: ${String(error.message).split("\n")[0]}`);
      continue;
    }
    // bypassCSP so axe can be injected whatever the page's policy; the audit reads the page, it does not change it.
    const context = await browser.newContext({ ...profile.context, bypassCSP: true });
    for (const p of pages) {
      const page = await context.newPage();
      try {
        const response = await page.goto(base + p.path, { waitUntil: "load", timeout: 60000 });
        // An error page is small and clean: auditing it would pass a page that is not there.
        const expected = p.status ?? 200;
        if (response?.status() !== expected) throw new Error(`answered ${response?.status() ?? "nothing"}, expected ${expected}`);
        await page.waitForTimeout(250);
        if (profile.phone) {
          // The screen's width, not innerWidth: Chromium's phone emulation widens the layout viewport to fit
          // wide content, so innerWidth hid a 130 px overflow on Pixel 7 (the no-sideways-scroll loop in scripts/e2e-mobile.mjs measures it this way).
          const m = await page.evaluate((vw) => ({
            overflow: Math.max(0, Math.round(document.documentElement.scrollWidth - vw)),
            nav: [...document.querySelectorAll(".site-header .wordmark, .site-nav a")].map((a) => Math.round(a.getBoundingClientRect().height)).filter((h) => h > 0),
          }), page.viewportSize().width);
          phoneResults.push({ page: p.name, path: p.path, profile: profile.name, overflow: m.overflow, navHeights: m.nav, navMinHeight: m.nav.length ? Math.min(...m.nav) : null });
        }
        if (profile.axe) {
          await page.evaluate(axeSource);
          const violations = await page.evaluate(async (tags) => {
            const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
            return result.violations.map((v) => ({ id: v.id, impact: v.impact, tags: v.tags, help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.map((n) => ({ target: n.target })) }));
          }, AXE_TAGS);
          axeRuns.push({ page: p.name, path: p.path, profile: profile.name, violations });
        }
      } catch (error) {
        const message = String(error.message).split("\n")[0];
        if (profile.phone) phoneResults.push({ page: p.name, path: p.path, profile: profile.name, overflow: 0, navHeights: [], navMinHeight: null, error: message });
        if (profile.axe) axeRuns.push({ page: p.name, path: p.path, profile: profile.name, violations: [], error: message });
      }
      await page.close();
    }
    await browser.close();
  }

  if (has("phones") && !options.quick) audit.phones = { results: phoneResults, missing };
  if (has("axe")) {
    if (!firstQueueLink) axeRuns.push({ page: "shared quote (?h=)", path: "/", profile: "desktop", violations: [], error: "marketing/queue.yaml has no item to open" });
    const verdict = judgeAxe(axeRuns, allow);
    audit.axe = { pages: pages.length, profiles: profiles.filter((p) => p.axe).map((p) => p.name), verdict };
    for (const p of pages) {
      const failing = verdict.failing.filter((f) => f.page === p.name);
      const errors = verdict.errors.filter((e) => e.page === p.name);
      if (!failing.length && !errors.length) say(`ok axe ${p.name}: 0 violations beyond allowlist`);
      for (const f of failing) say(`FAIL axe ${p.name} [${f.profile}]: ${f.rule} (${f.impact}) ${f.selectors.join(" | ")}`);
      for (const e of errors) say(`FAIL axe ${p.name} [${e.profile}]: ${e.error}`);
    }
    for (const e of verdict.errors.filter((e) => !pages.some((p) => p.name === e.page))) say(`FAIL axe ${e.page}: ${e.error}`);
  }
}

/* ---------- the network checks ---------- */

async function network() {
  say("Bluesky's card extractor");
  // The extractor fetches the page itself, so it is always given a public URL.
  const publicBase = local ? PRODUCTION : base;
  const landings = reportIds((await get(`${base}/reports`, { body: true })).html ?? "");
  const urls = [...queue.slice(0, 5).map((i) => onBase(i.link, publicBase)), ...landings.map((id) => `${publicBase}/reports/${id}`)];
  const extract = [];
  for (const url of urls) {
    try {
      const res = await fetch(`https://cardyb.bsky.app/v1/extract?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(30000), headers: { "user-agent": AGENT } });
      const data = res.ok ? await res.json() : { error: `extractor answered ${res.status}` };
      extract.push({ url, ok: !data.error && !!data.title && !!data.image, title: data.title ?? "", image: !!data.image, ...(data.error ? { error: data.error } : {}) });
    } catch (error) {
      extract.push({ url, ok: false, title: "", image: false, error: error.name ?? String(error) });
    }
    await sleep(400);
  }
  say(`  ${extract.length} links, ${extract.filter((e) => !e.ok).length} without a card`);

  say("External links");
  const picked = sample([...external.keys()], 80);
  const failed = [];
  for (const url of picked) {
    const res = await get(url, { timeout: 15000, headers: { "user-agent": AGENT } });
    if (res.status !== 200) failed.push({ url, status: res.status, from: external.get(url), ...(res.error ? { error: res.error } : {}) });
    await sleep(400);
  }
  audit.network = { extract, external: { total: external.size, sampled: picked.length, failed } };
  say(`  ${picked.length} of ${external.size} sampled, ${failed.length} not 200`);
}

/* ---------- run ---------- */

if (has("crawl")) await crawl();
else if (has("cards") || has("network")) await landingsOnly();
if (has("queue")) await checkQueue();
if (has("cards")) await checkCards();
if (has("phones") || has("axe")) await browsers();
if (has("network")) await network();
if (workerDied) {
  // Every request after that was refused: a report of it would be a list of links that are not broken.
  console.error("the local worker stopped during the audit, so its results are not valid and no report was written; run it again (log: build/audit-launch/wrangler.log)");
  process.exit(1);
}
stopWorker();

audit.seconds = Math.round((Date.now() - started) / 1000);
const outDir = resolve(root, options.out);
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "report.md"), renderReport(audit));
writeFileSync(join(outDir, "report.json"), `${JSON.stringify(audit, null, 2)}\n`);

const failed = failures(audit);
say("");
say(failed.length ? `FAILED: ${failed.join("; ")}` : "Passed");
say(`Report: ${join(options.out, "report.md")} (${audit.seconds} s)`);
process.exit(failed.length ? 1 : 0);
