/**
 * `pnpm audit:launch` (reportsthatmatter-b50s, -9fn5): the parts that decide pass or fail, without a browser or a
 * network. The allowlist test also reads the committed tests/fixtures/axe-allow.yaml, so an entry with no bead
 * fails here before it mutes anything.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allowedBy, auditPages, extractLinks, failures, judgeAxe, judgeQueueItem, ogImage, onBase, parseAllowlist, parseArgs, renderReport, reportIds, sample, type Audit, type AxeRun } from "../scripts/lib/audit-launch";

const root = join(import.meta.dirname, "..");

describe("audit:launch arguments", () => {
  it("defaults to every check, a local worker and build/audit-launch", () => {
    const o = parseArgs([]);
    expect(o).toMatchObject({ base: null, network: true, out: "build/audit-launch", quick: false, port: null });
    expect(o.checks).toEqual(["crawl", "queue", "cards", "phones", "axe", "network"]);
  });

  it("takes a base, --out, --only and --port; --no-network drops the network check", () => {
    const o = parseArgs(["https://reportsthatmatter.org/reports", "--no-network", "--out", "docs/x", "--port", "3126"]);
    expect(o).toMatchObject({ base: "https://reportsthatmatter.org", network: false, out: "docs/x", port: 3126 });
    expect(o.checks).not.toContain("network");
    expect(parseArgs(["--only", "axe,phones", "--quick"])).toMatchObject({ checks: ["axe", "phones"], quick: true });
    expect(parseArgs(["--out", "http-dir", "http://localhost:8787"]).base).toBe("http://localhost:8787");
  });

  it("refuses a bad value", () => {
    expect(() => parseArgs(["reportsthatmatter.org"])).toThrow(/http/);
    expect(() => parseArgs(["--only", "axe,lighthouse"])).toThrow(/lighthouse/);
    expect(() => parseArgs(["--out"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--port", "abc"])).toThrow(/number/);
    expect(() => parseArgs(["--only", "network", "--no-network"])).toThrow(/no check left/);
  });
});

describe("audit:launch links", () => {
  const html = `
    <link rel="stylesheet" href="/assets/styles.css" /><link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="canonical" href="https://reportsthatmatter.org/reports/a" />
    <a href="/reports/a?p=x&amp;h=|So%20what|">quote</a> <a href="#p-1">same page</a> <a href="full#p-2">full</a>
    <a href="mailto:x@example.org">mail</a> <a href="https://www.govinfo.gov/doc#page=3">source</a>
    <img src="/assets/marks/a.webp" /> <script src="/assets/share.js"></script>`;

  it("splits a page's links into ours (on the audited origin, no fragment) and other people's", () => {
    const links = extractLinks(html, "http://localhost:3126/reports/a", "http://localhost:3126");
    expect(links.internal.sort()).toEqual(
      ["/assets/marks/a.webp", "/assets/share.js", "/assets/styles.css", "/reports/a", "/reports/a?p=x&h=|So%20what|", "/reports/full"].map((p) => `http://localhost:3126${p}`).sort(),
    );
    expect(links.external).toEqual(["https://www.govinfo.gov/doc"]);
  });

  it("reads a sitemap's locations and the archive's report ids", () => {
    const sitemap = "<urlset><url><loc>https://reportsthatmatter.org/reports/a/intro</loc></url></urlset>";
    expect(extractLinks(sitemap, "http://localhost:1/sitemap.xml", "http://localhost:1").internal).toEqual(["http://localhost:1/reports/a/intro"]);
    expect(reportIds('<a href="/reports/a">A</a><a href="/reports/a/full">x</a><a href="/reports/b-2">B</a><a href="/reports/a">again</a>')).toEqual(["a", "b-2"]);
  });

  it("moves our URLs onto the audited base and samples evenly", () => {
    expect(onBase("https://reportsthatmatter.org/reports/a?p=x&h=|a|&src=bsky", "http://localhost:1")).toBe("http://localhost:1/reports/a?p=x&h=|a|&src=bsky");
    expect(onBase("https://example.org/x", "http://localhost:1")).toBe("https://example.org/x");
    expect(sample(["d", "b", "a", "c"], 2)).toEqual(["a", "c"]);
    expect(sample(["b", "a"], 80)).toEqual(["a", "b"]);
  });
});

describe("audit:launch posting queue", () => {
  const item = { id: "a:p:1", link: "https://reportsthatmatter.org/reports/a?p=p&h=|x|", card: "assets/cards/a/q-1.png" };
  const page = (image: string) => `<meta property="og:image" content="${image}" />`;

  it("passes an item whose page is 200 and whose og:image is its card", () => {
    expect(ogImage(page("https://reportsthatmatter.org/assets/cards/a/q-1.png"))).toBe("https://reportsthatmatter.org/assets/cards/a/q-1.png");
    expect(judgeQueueItem(item, 200, page("https://reportsthatmatter.org/assets/cards/a/q-1.png")).ok).toBe(true);
    expect(judgeQueueItem({ ...item, card: undefined }, 200, page("https://reportsthatmatter.org/assets/cards/a/default.png")).ok).toBe(true);
  });

  it("fails a dead link, the default card where a quote card is queued, and a page with no og:image", () => {
    expect(judgeQueueItem(item, 404, "")).toMatchObject({ ok: false, problem: "link returned 404" });
    expect(judgeQueueItem(item, 200, page("https://reportsthatmatter.org/assets/cards/a/default.png")).problem).toContain("/assets/cards/a/default.png");
    expect(judgeQueueItem(item, 200, "<p>no head</p>").problem).toContain("missing");
  });
});

describe("audit:launch axe allowlist", () => {
  const allow = parseAllowlist('allow:\n  - rule: list\n    pages: ["/changelog", "/reports/*/full"]\n    why: reportsthatmatter-fd08\n');
  const violation = (id: string, impact: string, tags = ["wcag2a"]) => ({ id, impact, tags, help: id, nodes: [{ target: ["#a"] }, { target: ["#b"] }] });
  const run = (path: string, violations: AxeRun["violations"]): AxeRun => ({ page: path, path, profile: "desktop", violations });

  it("matches a rule on its pages only: * is one path segment and the query is ignored", () => {
    expect(allowedBy(allow, "list", "/changelog")?.why).toBe("reportsthatmatter-fd08");
    expect(allowedBy(allow, "list", "/reports/uk-saville-inquiry/full?p=x")).not.toBeNull();
    expect(allowedBy(allow, "list", "/reports/uk-saville-inquiry")).toBeNull();
    expect(allowedBy(allow, "list", "/reports/a/b/full")).toBeNull();
    expect(allowedBy(allow, "color-contrast", "/changelog")).toBeNull();
  });

  it("fails a serious WCAG rule that is not listed, allows a listed one, and only lists the rest", () => {
    const v = judgeAxe(
      [
        run("/changelog", [violation("list", "serious"), violation("color-contrast", "serious", ["wcag2aa"])]),
        run("/about", [violation("list", "serious"), violation("heading-order", "moderate", ["best-practice"]), violation("region", "serious", ["best-practice"]), violation("meta-viewport", "minor")]),
      ],
      allow,
    );
    expect(v.failing.map((f) => `${f.path} ${f.rule}`)).toEqual(["/changelog color-contrast", "/about list"]);
    expect(v.allowed.map((f) => `${f.path} ${f.rule} ${f.why}`)).toEqual(["/changelog list reportsthatmatter-fd08"]);
    expect(v.advisory.map((f) => f.rule)).toEqual(["heading-order", "region", "meta-viewport"]);
    expect(v.failing[0].selectors).toEqual(["#a", "#b"]);
    expect(v.unused).toEqual([]);
  });

  it("with the entry removed the same page fails, and an entry nothing needed is reported", () => {
    const runs = [run("/changelog", [violation("list", "serious")])];
    expect(judgeAxe(runs, allow).failing).toHaveLength(0);
    expect(judgeAxe(runs, []).failing).toHaveLength(1);
    expect(judgeAxe([run("/about", [])], allow).unused.map((e) => e.rule)).toEqual(["list"]);
  });

  it("refuses an entry without a bead, and the committed allowlist parses", () => {
    expect(() => parseAllowlist('allow:\n  - rule: list\n    pages: ["/changelog"]\n')).toThrow(/why: reportsthatmatter-/);
    expect(() => parseAllowlist('allow:\n  - rule: list\n    pages: ["/changelog"]\n    why: later\n')).toThrow(/why/);
    expect(() => parseAllowlist("allow:\n  - rule: list\n    why: reportsthatmatter-fd08\n")).toThrow(/pages/);
    const committed = parseAllowlist(readFileSync(join(root, "tests/fixtures/axe-allow.yaml"), "utf8"));
    expect(committed.every((e) => e.why.startsWith("reportsthatmatter-"))).toBe(true);
  });
});

describe("audit:launch report", () => {
  const base: Audit = { date: "2026-12-05", base: "http://localhost:3126", local: true, commit: "abc1234", seconds: 60, checks: ["crawl", "queue", "axe"], quick: false };

  it("covers the nine pages verify checks, and more in a full run", () => {
    const pages = auditPages("/reports/a?p=x&h=|y|");
    expect(pages.filter((p) => p.core)).toHaveLength(9);
    expect(pages.length).toBeGreaterThanOrEqual(15);
    expect(auditPages(null).some((p) => p.path.includes("?p="))).toBe(false);
  });

  it("passes a clean audit and names each reason a dirty one fails", () => {
    const clean: Audit = { ...base, crawl: { sources: 3, requests: 9, unique: 9, redirected: 1, broken: [], reports: 1 }, queue: { items: 1, withCard: 1, results: [{ id: "a", path: "/reports/a", status: 200, card: null, ogImage: null, ok: true }] } };
    expect(failures(clean)).toEqual([]);
    expect(renderReport(clean)).toContain("**Passes:** no broken internal link, no queue item with a dead link or the wrong card.");
    // A partial run claims only what it ran.
    expect(renderReport({ ...base, checks: ["phones"], phones: { results: [], missing: [] } })).not.toContain("no broken internal link");

    const dirty: Audit = {
      ...clean,
      crawl: { ...clean.crawl!, broken: [{ url: "http://localhost:3126/reports/a/gone", status: 404, from: "http://localhost:3126/reports/a" }] },
      queue: { items: 1, withCard: 1, results: [{ id: "a:p:1", path: "/reports/a", status: 200, card: "assets/cards/a/q-1.png", ogImage: null, ok: false, problem: "og:image is missing, the queue's card is /assets/cards/a/q-1.png" }] },
      axe: { pages: 1, profiles: ["desktop"], verdict: judgeAxe([{ page: "about", path: "/about", profile: "desktop", violations: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa"], help: "Contrast", nodes: [{ target: [".muted"] }] }] }], []) },
    };
    expect(failures(dirty)).toHaveLength(3);
    const md = renderReport(dirty);
    expect(md).toContain("**Fails:**");
    expect(md).toContain("`/reports/a/gone` | 404");
    expect(md).toContain("`a:p:1`");
    expect(md).toContain("`color-contrast` | serious");
  });
});
