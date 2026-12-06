/**
 * The testable half of `pnpm audit:launch` (reportsthatmatter-b50s, -9fn5): arguments, link extraction, the axe
 * allowlist and its verdict, and the report. No network, no browser, no file writes: scripts/audit-launch.mjs does
 * those and hands the results here.
 */
import { parse } from "yaml";

/** The public origin. Pages name it in canonical, og:url and og:image whatever host served them. */
export const PRODUCTION = "https://reportsthatmatter.org";
const OUR_HOSTS = new Set(["reportsthatmatter.org", "www.reportsthatmatter.org"]);

export const CHECKS = ["crawl", "queue", "cards", "phones", "axe", "network"] as const;
export type Check = (typeof CHECKS)[number];

export const FLAGS = ["--no-network", "--quick"];
export const VALUED_FLAGS = ["--out", "--only", "--port"];

export type Options = {
  /** Origin to audit, no trailing slash; null means "boot a local worker". */
  base: string | null;
  network: boolean;
  out: string;
  checks: Check[];
  /** Only the nine pages of 9fn5, desktop and Pixel 7: the form verify.sh runs. */
  quick: boolean;
  port: number | null;
};

/** Throws with a one-line message on a bad value; unknown flags are rejected before this by exitOnUnknownFlags. */
export function parseArgs(argv: string[]): Options {
  const value = (flag: string) => {
    const at = argv.indexOf(flag);
    if (at < 0) return undefined;
    const v = argv[at + 1];
    if (!v || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  const valueAt = new Set(VALUED_FLAGS.map((f) => argv.indexOf(f) + 1).filter((i) => i > 0));
  const positional = argv.filter((a, i) => !a.startsWith("-") && !valueAt.has(i));
  if (positional.length > 1) throw new Error(`one base URL at most, got ${positional.join(" ")}`);
  let base: string | null = null;
  if (positional[0]) {
    if (!/^https?:\/\//.test(positional[0])) throw new Error(`base must start with http:// or https://, got ${positional[0]}`);
    base = new URL(positional[0]).origin;
  }
  const only = value("--only");
  const checks = only ? (only.split(",").map((s) => s.trim()).filter(Boolean) as Check[]) : [...CHECKS];
  const bad = checks.filter((c) => !CHECKS.includes(c));
  if (bad.length) throw new Error(`--only takes ${CHECKS.join(",")}; got ${bad.join(",")}`);
  const network = !argv.includes("--no-network");
  if (!checks.some((c) => network || c !== "network")) throw new Error("no check left to run (--only network with --no-network)");
  const port = value("--port");
  if (port && !/^\d+$/.test(port)) throw new Error(`--port needs a number, got ${port}`);
  return {
    base,
    network,
    out: value("--out") ?? "build/audit-launch",
    checks: checks.filter((c) => network || c !== "network"),
    quick: argv.includes("--quick"),
    port: port ? Number(port) : null,
  };
}

/* ---------- pages ---------- */

export type AuditPage = { name: string; path: string; core?: boolean; /** The status the page should answer with, when not 200. */ status?: number };

/**
 * The representative pages, one per route type, that the phone and axe checks open. `core` marks the nine that
 * 9fn5 puts in verify.sh. `queueLink` is the first posting-queue link (a `?p=&h=` landing), path and query only.
 */
export function auditPages(queueLink: string | null): AuditPage[] {
  const report = "jack-smith-vol1";
  return [
    { name: "home", path: "/", core: true },
    { name: "archive", path: "/reports", core: true },
    { name: "about", path: "/about", core: true },
    { name: "search results", path: "/search?q=intelligence", core: true },
    { name: "landing", path: `/reports/${report}`, core: true },
    { name: "section", path: `/reports/${report}/the-results-of-the-investigation`, core: true },
    ...(queueLink ? [{ name: "shared quote (?h=)", path: queueLink, core: true }] : []),
    { name: "full text (small report)", path: "/reports/us-ica-2017-russia-elections/full", core: true },
    { name: "changelog", path: "/changelog", core: true },
    { name: "press", path: "/press" },
    { name: "highlights", path: "/highlights" },
    { name: "blog", path: "/blog" },
    { name: "blog post", path: "/blog/why-reports-that-matter" },
    { name: "newsletter", path: "/newsletter" },
    { name: "data", path: "/data" },
    { name: "processing notes", path: "/reports/uk-saville-inquiry/processing" },
    { name: "not found", path: "/reports/no-such-report", status: 404 },
  ];
}

/* ---------- links ---------- */

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

export type Links = { internal: string[]; external: string[] };

/**
 * Every link a page carries, split into ours and other people's. Ours: `href`/`src` on a, link, script, img,
 * source and iframe, and a sitemap's `<loc>`, on `base`'s origin or the production origin (which is rewritten onto
 * `base`, so a local audit follows canonical and og links locally). Fragments are dropped: `#p-id` is the same
 * request. External: `<a href>` only (a stylesheet host is not a citation).
 */
export function extractLinks(html: string, pageUrl: string, base: string): Links {
  const internal = new Set<string>();
  const external = new Set<string>();
  const baseOrigin = new URL(base).origin;
  const add = (raw: string, tag: string) => {
    const href = decodeEntities(raw).trim();
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript|data|sms|blob):/i.test(href)) return;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    url.hash = "";
    if (url.origin === baseOrigin || OUR_HOSTS.has(url.hostname)) internal.add(baseOrigin + url.pathname + url.search);
    else if (tag === "a") external.add(url.href);
  };
  for (const m of html.matchAll(/<(a|link|script|img|source|iframe)\b[^>]*?\s(?:href|src)\s*=\s*"([^"]*)"/gi)) add(m[2], m[1].toLowerCase());
  for (const m of html.matchAll(/<loc>([^<]+)<\/loc>/g)) add(m[1], "loc");
  return { internal: [...internal], external: [...external] };
}

/** The `og:image` of a page, as written. */
export function ogImage(html: string): string | null {
  const tag = html.match(/<meta\b[^>]*property="og:image"[^>]*>/i)?.[0];
  const content = tag?.match(/content="([^"]*)"/i)?.[1];
  return content ? decodeEntities(content) : null;
}

/** `url` moved onto `base`'s origin when it is on ours; anything else unchanged. */
export function onBase(url: string, base: string): string {
  const u = new URL(url, base);
  if (!OUR_HOSTS.has(u.hostname) && u.origin !== new URL(base).origin) return u.href;
  return new URL(base).origin + u.pathname + u.search;
}

/** Path and query of a URL: how pages are named in the report and matched by the allowlist. */
export const pathOf = (url: string) => {
  const u = new URL(url, PRODUCTION);
  return u.pathname + u.search;
};

/** Report ids on the archive page: links of the form /reports/<id>. */
export function reportIds(archiveHtml: string): string[] {
  return [...new Set([...archiveHtml.matchAll(/href="\/reports\/([a-z0-9-]+)"/g)].map((m) => m[1]))];
}

/** At most `n` items spread evenly over the sorted list, so two runs sample the same links. */
export function sample<T>(items: T[], n: number): T[] {
  const sorted = [...items].sort();
  if (sorted.length <= n) return sorted;
  return Array.from({ length: n }, (_, i) => sorted[Math.floor((i * sorted.length) / n)]);
}

/* ---------- posting queue ---------- */

export type QueueItem = { id: string; link: string; card?: string };

export function queueItems(yamlText: string): QueueItem[] {
  const raw = parse(yamlText) as { items?: QueueItem[] } | null;
  return (raw?.items ?? []).filter((i) => i && typeof i.link === "string");
}

export type QueueResult = { id: string; path: string; status: number; card: string | null; ogImage: string | null; ok: boolean; problem?: string };

/** An item passes when its link is 200 and, if it names a card, the page's og:image is that card. */
export function judgeQueueItem(item: QueueItem, status: number, html: string): QueueResult {
  const image = status === 200 ? ogImage(html) : null;
  const card = item.card ?? null;
  let problem: string | undefined;
  if (status !== 200) problem = `link returned ${status}`;
  else if (card && (!image || new URL(image, PRODUCTION).pathname !== `/${card.replace(/^\//, "")}`)) problem = `og:image is ${image ? new URL(image, PRODUCTION).pathname : "missing"}, the queue's card is /${card}`;
  return { id: item.id, path: pathOf(item.link), status, card, ogImage: image, ok: !problem, ...(problem ? { problem } : {}) };
}

/* ---------- axe ---------- */

export const AXE_GATE_TAGS = ["wcag2a", "wcag2aa", "wcag21aa"];
export const AXE_TAGS = [...AXE_GATE_TAGS, "best-practice"];

export type AllowEntry = { rule: string; pages: string[]; why: string };

/**
 * The allowlist: `allow:` is a list of `{ rule, pages, why }`. `pages` are path patterns (`*` is one path segment,
 * the query is ignored); `why` names the bead that owns the fix. An entry without a bead is refused: the list is a
 * record of debts, not a mute button.
 */
export function parseAllowlist(yamlText: string): AllowEntry[] {
  const raw = parse(yamlText) as { allow?: unknown } | null;
  const list = raw?.allow ?? [];
  if (!Array.isArray(list)) throw new Error("axe allowlist: `allow` must be a list");
  return list.map((e: Partial<AllowEntry>, i: number) => {
    const where = `axe allowlist entry ${i + 1}${e?.rule ? ` (${e.rule})` : ""}`;
    if (!e || typeof e.rule !== "string") throw new Error(`${where}: needs \`rule\``);
    if (!Array.isArray(e.pages) || !e.pages.length || e.pages.some((p) => typeof p !== "string" || !p.startsWith("/"))) throw new Error(`${where}: needs \`pages\`, a list of paths starting with /`);
    if (typeof e.why !== "string" || !/^reportsthatmatter-[a-z0-9.]+$/.test(e.why)) throw new Error(`${where}: needs \`why: reportsthatmatter-<bead>\``);
    return { rule: e.rule, pages: e.pages, why: e.why };
  });
}

const patternToRegExp = (pattern: string) => new RegExp(`^${pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")}$`);

export function allowedBy(allow: AllowEntry[], rule: string, path: string): AllowEntry | null {
  const pathname = path.split("?")[0];
  return allow.find((e) => e.rule === rule && e.pages.some((p) => patternToRegExp(p).test(pathname))) ?? null;
}

/** What axe hands back per violated rule (the fields the audit keeps). */
export type AxeViolation = { id: string; impact: string | null; tags: string[]; help: string; helpUrl?: string; nodes: { target: unknown[] }[] };
export type AxeRun = { page: string; path: string; profile: string; violations: AxeViolation[]; error?: string };

export type AxeFinding = { rule: string; impact: string; help: string; page: string; path: string; profile: string; nodes: number; selectors: string[]; why?: string };
export type AxeVerdict = {
  /** Serious or critical, WCAG A/AA, not allowlisted: these fail the run. */
  failing: AxeFinding[];
  allowed: AxeFinding[];
  /** Moderate or minor WCAG rules and every best-practice rule: reported, never failing. */
  advisory: AxeFinding[];
  /** Allowlist entries no audited page needed: the debt may be paid. */
  unused: AllowEntry[];
  errors: { page: string; profile: string; error: string }[];
};

export function judgeAxe(runs: AxeRun[], allow: AllowEntry[]): AxeVerdict {
  const verdict: AxeVerdict = { failing: [], allowed: [], advisory: [], unused: [], errors: [] };
  const used = new Set<AllowEntry>();
  for (const run of runs) {
    if (run.error) verdict.errors.push({ page: run.page, profile: run.profile, error: run.error });
    for (const v of run.violations) {
      const finding: AxeFinding = {
        rule: v.id,
        impact: v.impact ?? "unknown",
        help: v.help,
        page: run.page,
        path: run.path,
        profile: run.profile,
        nodes: v.nodes.length,
        selectors: v.nodes.slice(0, 3).map((n) => n.target.map(String).join(" ")),
      };
      const gated = v.tags.some((t) => AXE_GATE_TAGS.includes(t)) && (v.impact === "serious" || v.impact === "critical");
      const entry = allowedBy(allow, v.id, run.path);
      if (entry) used.add(entry);
      if (!gated) verdict.advisory.push(finding);
      else if (entry) verdict.allowed.push({ ...finding, why: entry.why });
      else verdict.failing.push(finding);
    }
  }
  verdict.unused = allow.filter((e) => !used.has(e));
  return verdict;
}

/** Findings folded to one row per rule: where it fires and how often. */
export function byRule(findings: AxeFinding[]): { rule: string; impact: string; help: string; pages: string[]; nodes: number; selectors: string[]; why?: string }[] {
  const rows = new Map<string, { rule: string; impact: string; help: string; pages: Set<string>; nodes: number; selectors: string[]; why?: string }>();
  for (const f of findings) {
    const row = rows.get(f.rule) ?? { rule: f.rule, impact: f.impact, help: f.help, pages: new Set<string>(), nodes: 0, selectors: f.selectors, why: f.why };
    row.pages.add(f.path);
    row.nodes = Math.max(row.nodes, f.nodes);
    rows.set(f.rule, row);
  }
  const order = ["critical", "serious", "moderate", "minor", "unknown"];
  return [...rows.values()].map((r) => ({ ...r, pages: [...r.pages] })).sort((a, b) => order.indexOf(a.impact) - order.indexOf(b.impact) || a.rule.localeCompare(b.rule));
}

/* ---------- the report ---------- */

export type LinkResult = { url: string; status: number; from?: string; error?: string };
export type PhoneResult = { page: string; path: string; profile: string; overflow: number; navMinHeight: number | null; navHeights: number[]; error?: string };
export type CardResult = { path: string; bytes: number; status: number; usedBy: number };
export type ExtractResult = { url: string; ok: boolean; title: string; image: boolean; error?: string };

export type Audit = {
  date: string;
  base: string;
  local: boolean;
  commit: string;
  seconds: number;
  checks: Check[];
  quick: boolean;
  crawl?: { sources: number; requests: number; unique: number; redirected: number; broken: LinkResult[]; reports: number };
  queue?: { items: number; withCard: number; results: QueueResult[] };
  cards?: { limit: number; results: CardResult[] };
  phones?: { results: PhoneResult[]; missing: string[] };
  axe?: { pages: number; profiles: string[]; verdict: AxeVerdict };
  network?: { extract: ExtractResult[]; external: { total: number; sampled: number; failed: LinkResult[] } };
};

/** The reasons this audit exits 1, one line each; empty means it passes. */
export function failures(a: Audit): string[] {
  const out: string[] = [];
  if (a.crawl?.broken.length) out.push(`${a.crawl.broken.length} broken internal link(s)`);
  const badQueue = a.queue?.results.filter((r) => !r.ok) ?? [];
  if (badQueue.length) out.push(`${badQueue.length} posting-queue item(s) with a dead link or the wrong card`);
  const failing = a.axe?.verdict.failing ?? [];
  if (failing.length) out.push(`${new Set(failing.map((f) => f.rule)).size} serious or critical accessibility rule(s) not on the allowlist`);
  if (a.axe?.verdict.errors.length) out.push(`axe could not run on ${a.axe.verdict.errors.length} page(s)`);
  return out;
}

const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const short = (s: string, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function renderReport(a: Audit): string {
  const fails = failures(a);
  const L: string[] = [];
  L.push(`# Launch audit, ${a.date}`, "");
  L.push(`\`pnpm audit:launch\` against ${a.base}${a.local ? " (a local worker)" : ""} at commit ${a.commit}, in ${a.seconds} s. Checks run: ${a.checks.join(", ")}${a.quick ? " (quick: nine pages, desktop and Pixel 7)" : ""}. Read-only: GET requests, nothing posted.`, "");
  const held = [a.crawl && "no broken internal link", a.queue && "no queue item with a dead link or the wrong card", a.axe && "no serious or critical accessibility rule outside the allowlist"].filter(Boolean);
  L.push(fails.length ? `**Fails:** ${fails.join("; ")}.` : `**Passes:** ${held.length ? held.join(", ") : "the checks run only report; none of them can fail the audit"}.`, "");

  if (a.crawl) {
    const c = a.crawl;
    L.push("## Links", "");
    L.push(`${c.unique} internal links requested, each once: ${c.sources} of them pages read for more links (home, the archive, the fixed pages, the sitemap, ${c.reports} landings, every \`/full\`, every section), the rest \`?p=\`/\`?h=\` links, assets and downloads. ${c.redirected} redirect and end at 200 (a landing's \`?p=\` link goes to its section, by design). **${c.broken.length} broken.**`, "");
    if (c.broken.length) {
      L.push("| Link | Status | Linked from |", "|---|---|---|");
      for (const b of c.broken.slice(0, 50)) L.push(`| ${code(short(pathOf(b.url)))} | ${b.error ? cell(b.error) : b.status} | ${b.from ? code(short(pathOf(b.from), 60)) : ""} |`);
      if (c.broken.length > 50) L.push("", `…and ${c.broken.length - 50} more in report.json.`);
      L.push("");
    }
  }

  if (a.queue) {
    const q = a.queue;
    const bad = q.results.filter((r) => !r.ok);
    L.push("## Posting queue", "");
    L.push(`${q.items} items in \`marketing/queue.yaml\`, ${q.withCard} with a card. **${bad.length} wrong**: a link that is not 200, or an \`og:image\` that is not the item's card, or a card that is not served as an image.`, "");
    if (bad.length) {
      L.push("| Item | Problem |", "|---|---|");
      for (const r of bad) L.push(`| ${code(r.id)} | ${cell(r.problem ?? "")} |`);
      L.push("");
    }
  }

  if (a.cards) {
    const over = a.cards.results.filter((r) => r.bytes > a.cards!.limit);
    const sizes = a.cards.results.map((r) => r.bytes).filter(Boolean);
    L.push("## Default share cards", "");
    L.push(`${a.cards.results.length} default cards (each landing's \`og:image\`), ${sizes.length ? `${kb(Math.min(...sizes))} to ${kb(Math.max(...sizes))}` : "none fetched"}. **${over.length} over ${kb(a.cards.limit)}**, the size WhatsApp is said to stop showing a preview at.`, "");
    const listed = a.cards.results.filter((r) => r.bytes > a.cards!.limit || r.status !== 200);
    if (listed.length) {
      L.push("| Card | Size | Status |", "|---|---|---|");
      for (const r of listed.sort((x, y) => y.bytes - x.bytes)) L.push(`| ${code(r.path)} | ${kb(r.bytes)} | ${r.status} |`);
      L.push("");
    }
  }

  if (a.phones) {
    const p = a.phones;
    L.push("## Phones", "", "Report only. Overflow is how far the page is wider than the screen, in CSS pixels; tap targets are the height of the header's visible links (decision 0018; the phone header is reportsthatmatter-f2qx).", "");
    for (const m of p.missing) L.push(`- Not run: ${m}`);
    if (p.missing.length) L.push("");
    const profiles = [...new Set(p.results.map((r) => r.profile))];
    const pages = [...new Set(p.results.map((r) => r.page))];
    if (profiles.length) {
      L.push(`| Page | ${profiles.map((x) => `${x}: overflow`).join(" | ")} |`, `|---|${profiles.map(() => "---").join("|")}|`);
      for (const page of pages) {
        const cells = profiles.map((profile) => {
          const r = p.results.find((x) => x.page === page && x.profile === profile);
          if (!r) return "";
          if (r.error) return `error: ${cell(short(r.error, 40))}`;
          return r.overflow > 0 ? `**${r.overflow} px**` : "0";
        });
        L.push(`| ${page} | ${cells.join(" | ")} |`);
      }
      L.push("");
      for (const profile of profiles) {
        const heights = p.results.filter((r) => r.profile === profile && r.navMinHeight !== null).map((r) => r.navMinHeight as number);
        if (heights.length) L.push(`- ${profile}: the shortest header link is ${Math.min(...heights)} px tall (44 px is Apple's guideline, 48 px Google's).`);
      }
      L.push("");
    }
  }

  if (a.axe) {
    const v = a.axe.verdict;
    L.push("## Accessibility (axe-core)", "");
    L.push(`${a.axe.pages} pages on ${a.axe.profiles.join(" and ")}; rules tagged ${AXE_GATE_TAGS.join(", ")} fail the audit at impact serious or critical unless \`tests/fixtures/axe-allow.yaml\` lists them; moderate, minor and best-practice rules are listed only.`, "");
    const table = (title: string, findings: AxeFinding[], why: boolean) => {
      const rows = byRule(findings);
      L.push(`### ${title}: ${rows.length} rule(s)`, "");
      if (!rows.length) return;
      L.push(`| Rule | Impact | What | Pages | Most nodes on a page | First selector |${why ? " Why allowed |" : ""}`, `|---|---|---|---|---|---|${why ? "---|" : ""}`);
      for (const r of rows) L.push(`| ${code(r.rule)} | ${r.impact} | ${cell(r.help)} | ${r.pages.map((x) => code(short(x, 50))).join(", ")} | ${r.nodes} | ${r.selectors[0] ? code(short(r.selectors[0], 70)) : ""} |${why ? ` ${r.why ?? ""} |` : ""}`);
      L.push("");
    };
    table("Failing", v.failing, false);
    table("Allowed, with the bead that owns the fix", v.allowed, true);
    table("Listed only", v.advisory, false);
    if (v.unused.length) L.push(`Allowlist entries no audited page needed (remove them if the fix has shipped): ${v.unused.map((e) => `${code(e.rule)} (${e.why})`).join(", ")}.`, "");
    if (v.errors.length) L.push(`axe did not run on: ${v.errors.map((e) => `${e.page} on ${e.profile} (${short(e.error, 60)})`).join("; ")}.`, "");
  }

  if (a.network) {
    const n = a.network;
    const badCards = n.extract.filter((e) => !e.ok);
    L.push("## Network (report only)", "");
    L.push(`Bluesky's card extractor on ${n.extract.length} production links (the first queue items and every landing): **${badCards.length} without a title and image.**`, "");
    for (const e of badCards) L.push(`- ${code(short(pathOf(e.url)))}: ${e.error ?? `${e.title ? "title" : "no title"}, ${e.image ? "image" : "no image"}`}`);
    if (badCards.length) L.push("");
    L.push(`External links: ${n.external.total} unique on the pages read, ${n.external.sampled} sampled 400 ms apart, **${n.external.failed.length} did not answer 200.** A refusal (403, 429) is often the host turning away a script, not a dead link.`, "");
    if (n.external.failed.length) {
      L.push("| Link | Status | Linked from |", "|---|---|---|");
      for (const f of n.external.failed) L.push(`| ${cell(short(f.url, 90))} | ${f.error ? cell(short(f.error, 40)) : f.status} | ${f.from ? code(short(pathOf(f.from), 50)) : ""} |`);
      L.push("");
    }
  } else if (!a.quick && a.checks.length > 1) {
    L.push("## Network", "", "Not run (`--no-network`, or left out with `--only`).", "");
  }

  return `${L.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
