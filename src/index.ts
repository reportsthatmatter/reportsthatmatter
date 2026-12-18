import { Hono } from "hono";
import { isPreviewAgent, FULL_PREVIEW_THRESHOLD_BYTES } from "./lib/preview-agents";
import { resolveParagraph, resolveSection } from "./lib/aliases";
import { loadRegistry } from "./lib/registry";
import { loadChangelog, loadPostFiles } from "./lib/source";
import { parsePosts, visiblePosts, findPost, isPublished, publishedIssues } from "./lib/blog";
import { parseSubscription, recordSubscription, isSameSite, withinRateLimit, MAX_BODY_BYTES, type SignupLimiter } from "./lib/subscribe";
import { renderNewsletterPage, signupMessage, type SignupOutcome } from "./templates/newsletter";
import { renderBlogIndex, renderPostPage, renderAtomFeed } from "./templates/blog";
import { renderIndex, renderReportsIndex } from "./templates/index";
import { renderReport, renderReportPreviewOnly, extractParagraph, quotedPassage, type ReportMeta } from "./templates/report";
import { renderAbout } from "./templates/about";
import { renderData, DATASET_FILES, type DatasetManifest } from "./templates/data";
import { renderProcessing } from "./templates/processing";
import { renderPress } from "./templates/press";
import { renderProgress } from "./templates/progress";
import { PROGRESS } from "./generated/pipeline-bundle";
import { renderNotFound } from "./templates/not-found";
import { renderChangelog } from "./templates/changelog";
import { renderReadersHighlights, renderYourHighlights } from "./templates/highlights";
import { EDITOR_PICKS } from "./generated/picks";
import { renderReportOverview, renderSection, type TopPassage } from "./templates/section";
import { EDITORIAL } from "./generated/editorial";
import { showsEditorial } from "./templates/editorial";
import { renderSearch, renderSnippet, type SearchResultView } from "./templates/search";
import { encodeAnchor, selectorFor } from "../assets/anchor.js";
import {
  openGenerated,
  loadReportMeta,
  loadFragment,
  loadFullBody,
  loadQuotedPassage,
  loadProcessingNotes,
  type AssetsBinding,
  type PrerenderMeta,
} from "./lib/prerendered";
import { contentFor, contentKey, type ContentBucket, type ContentSource } from "./lib/content";
import {
  authorises,
  contentHash,
  fileHash,
  isPublishablePath,
  isReportId,
  manifestProblems,
  type Manifest,
} from "@rtm/ingest";
import {
  actorHash,
  markCountsRead,
  parseMarkPayload,
  recordMarkCounted,
  todayUTC,
  type MarksDB,
} from "./lib/marks";
import { publishMark, readFeed } from "./lib/feed";
import { isExcludedReport } from "./lib/feed-policy";
import { cachedMarkCounts, defaultCache, evictMarkCounts } from "./lib/marks-cache";
import { queryPassages, firstMatchOffsets, type PassageRow } from "./lib/search";
import { planParagraphCard, paragraphCardImage, paragraphCardKey, isCardFile, type CardBucket } from "./lib/paragraph-card";

/** The write half of the content bucket, which only publishing touches. */
type PublishBucket = ContentBucket & {
  put(key: string, value: string): Promise<unknown>;
};

export type Bindings = {
  /** Cloudflare static-assets binding; absent under local Node/vitest. */
  ASSETS?: AssetsBinding;
  /** "bundled" reads reports from the worker bundle, otherwise from disk. */
  REPORTS_SOURCE?: string;
  /**
   * Where the pre-V2 site now lives — a full base URL, which may carry a path
   * prefix (GitHub Pages serves project sites under /<repo>/).
   */
  LEGACY_BASE?: string;
  /** Workers Rate Limiting binding for POST /api/subscribe (reportsthatmatter-bvl7). Absent under Node/vitest unless a test supplies a fake. */
  SIGNUP_LIMITER?: SignupLimiter;
  /** Social proof (#96): who marked what. Absent under Node/vitest unless a test supplies a fake. */
  DB?: MarksDB;
  /**
   * Published report content, keyed by content hash (§3 of the
   * content-publishing plan). Absent until a report has been published, and
   * absent under Node/vitest — `contentFor` falls back to the deploy's own
   * copy in assets/generated/ either way.
   */
  CONTENT?: PublishBucket;
  /**
   * Secret a report's publish token is derived from (§4). Absent means
   * publishing is off, which is the right default: the endpoint refuses
   * everything rather than accepting anything.
   */
  PUBLISH_SECRET?: string;
  /** Secret folded into the daily actor hash. A dev fallback is fine locally — nothing is at stake below account-scale abuse. */
  MARK_SALT?: string;
  /** Readers a passage needs before it is shown back. Defaults to 1 — see #96. */
  MARK_THRESHOLD?: string;
  /**
   * The running Worker version's metadata (`[version_metadata]` in wrangler.toml): `id` changes on every
   * deploy. It is part of the edge-cache key (`cacheKeyFor`), so a deploy retires every cached `?p=`/`?h=`
   * page. Absent (tests, an older runtime) means those pages are not edge-cached at all rather than cached
   * under a key that never changes (reportsthatmatter-h3iu).
   */
  CF_VERSION_METADATA?: { id?: string; tag?: string };
  /**
   * Cloudflare Browser Rendering (`[browser]` in wrangler.toml): rasterises a paragraph's share card on first
   * request (reportsthatmatter-2888, src/lib/paragraph-card.ts). Absent means `?p=` links keep the default card.
   */
  BROWSER?: unknown;
  /** The public highlights feed (decision 0023): "false" turns it off. See src/lib/feed-policy.ts. */
  FEED_ENABLED?: string;
  /** Comma-separated report ids left out of the public feed, on top of the affected-community list. */
  FEED_EXCLUDE?: string;
  /** Minutes before a reader's passage appears on /highlights (default 30). */
  FEED_DELAY_MINUTES?: string;
};

/**
 * Sections of the previous site. The domain has real traffic and years of
 * inbound links, so these must not become dead ends just because we replaced
 * what sits at the root.
 */
export const LEGACY_PATHS = [
  "/iraq-inquiry",
  "/enron-report",
  "/psi-financial-crisis",
  "/climate-action-us-senate-2014",
  "/new-inquiries",
  "/pages",
  "/feed.xml",
  // "/search" was here too, parked at the archive until the new site had its
  // own search. It does now (#100) — a native /search is a strictly better
  // landing for an old inbound link than a redirect to a static archive's
  // search, which could not have worked anyway.
];

/**
 * Report ids that have changed. A citable URL is the product, so a renamed
 * report redirects rather than 404s — including within our own short history.
 */
export const RENAMED_REPORTS: Record<string, string> = {
  "us-senate-wall-street-and-financial-crisis": "us-psi-financial-crisis",
};

/** Joins the legacy base to a path, tolerating a trailing slash on the base. */
export function legacyUrl(base: string, pathAndQuery: string): string {
  return `${base.replace(/\/$/, "")}${pathAndQuery}`;
}

export function isLegacyPath(pathname: string): boolean {
  return LEGACY_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export const app = new Hono<{ Bindings: Bindings }>();

app.get("/health", (c) => c.text("ok"));

// Send the old site's URLs to wherever the old site now lives, before any
// route can claim them.
/**
 * Serves the archived pre-V2 site on old.reportsthatmatter.org.
 *
 * The record is proxied through Cloudflare, so GitHub cannot issue a
 * certificate for the host and its own custom-domain support is unusable.
 * A Workers route can claim a proxied hostname, though, so the Worker fetches
 * the archive from GitHub Pages and serves it under our own certificate. The
 * archive lives under /<repo>/ there, which the path prefix supplies.
 */
async function serveArchive(url: URL, request: Request, base: string): Promise<Response> {
  const upstream = new URL(legacyUrl(base, url.pathname + url.search));
  const response = await fetch(upstream, {
    method: "GET",
    headers: { accept: request.headers.get("accept") ?? "*/*" },
    redirect: "follow",
  });

  const headers = new Headers(response.headers);
  headers.delete("content-security-policy");
  // It is an archive; let it cache, but not so long that a fix cannot land.
  headers.set("cache-control", "public, max-age=3600");
  headers.set("x-rtm-archive", "pre-v2");

  return new Response(response.body, { status: response.status, headers });
}

app.use("*", async (c, next) => {
  const url = new URL(c.req.url);

  if (url.hostname.startsWith("old.")) {
    const base = c.env?.LEGACY_BASE;
    if (!base) return c.text("Archive not configured", 503);
    return serveArchive(url, c.req.raw, base);
  }

  // One canonical host, so links and analytics do not split in two.
  if (url.hostname.startsWith("www.")) {
    url.hostname = url.hostname.slice(4);
    return c.redirect(url.toString(), 301);
  }

  // The old site's URLs now live on their own subdomain.
  if (isLegacyPath(url.pathname)) {
    url.hostname = `old.${url.hostname}`;
    return c.redirect(url.toString(), 301);
  }

  await next();
});

/**
 * A paragraph's own share card, rendered at the edge on first request and kept in the content bucket
 * (reportsthatmatter-2888). Registered before `/assets/*`, which would look for it among the deploy's files.
 * The name carries a hash of the card's contents, so a card never changes under its URL.
 */
app.get("/assets/cards/:report/p/:file", async (c) => {
  const reportId = c.req.param("report");
  const file = c.req.param("file");
  const bucket = c.env?.CONTENT as unknown as CardBucket | undefined;
  if (!isReportId(reportId) || !isCardFile(file) || typeof bucket?.get !== "function") return c.notFound();

  const object = await bucket.get(paragraphCardKey(reportId, file));
  if (!object?.body) return c.notFound();
  return c.body(object.body, 200, {
    "content-type": "image/png",
    "cache-control": "public, max-age=31536000, immutable",
  });
});

app.get("/assets/*", async (c) => {
  if (c.env?.ASSETS) {
    const url = new URL(c.req.url);
    url.pathname = url.pathname.replace(/^\/assets/, "");
    return c.env.ASSETS.fetch(new Request(url, c.req.raw));
  }

  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const assetPath = c.req.path.replace(/^\/assets\//, "");
  const filePath = path.join(process.cwd(), "assets", assetPath);
  const contents = await readFile(filePath);
  const extension = path.extname(filePath).toLowerCase();
  const contentType = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
  }[extension];

  return c.body(contents, 200, {
    "content-type": contentType ?? "application/octet-stream",
  });
});

app.get("/", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const registry = await loadRegistry(sourceMode);
  return c.html(renderIndex(registry));
});

app.get("/reports", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const registry = await loadRegistry(sourceMode);
  return c.html(renderReportsIndex(registry));
});

/**
 * Every result is a citable passage — the matched text, marked, with its
 * report, section, and printed page — linking through a real quote anchor
 * (assets/anchor.js) so following it lands on the exact matched words,
 * highlighted, the same as any shared link. Design:
 * docs/plans/2026-08-21-search-decisions.md.
 *
 * D1 down or the query producing nothing is "no results", not an error page
 * — search is how a reader finds a report, not the only way in.
 */
app.get("/search", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const registry = await loadRegistry(sourceMode);

  const q = c.req.query("q") ?? "";
  const scope = c.req.query("report") || null;
  const scopeTitle = scope ? registry.reports.find((r) => r.id === scope)?.title ?? null : null;
  const searched = q.trim().length > 0;

  let results: SearchResultView[] = [];
  let failed = false;

  if (searched) {
    const db = c.env?.DB;
    if (!db) {
      failed = true;
    } else {
      try {
        const rows = await queryPassages(db, q, scope, 20);
        results = await buildSearchResults(c.env, registry.reports, rows);
      } catch (err) {
        failed = true;
      }
    }
  }

  return c.html(
    renderSearch({
      q,
      scope,
      scopeTitle,
      results,
      reports: registry.reports.map((r) => ({ id: r.id, title: r.title })),
      searched,
      failed,
    })
  );
});

/**
 * A raw FTS5 row into something a template can render: the exact matched
 * span turned into a quote anchor (so the link lands precisely, not just on
 * the paragraph), and the report/section names resolved for display. A row
 * that can no longer be routed — its report's pre-rendered metadata missing,
 * or the paragraph id gone — is dropped rather than shown broken.
 */
async function buildSearchResults(
  env: Bindings | undefined,
  reports: Array<{ id: string; title: string }>,
  rows: PassageRow[]
): Promise<SearchResultView[]> {
  const metaCache = new Map<string, PrerenderMeta | null>();
  const results: SearchResultView[] = [];

  for (const row of rows) {
    if (!metaCache.has(row.report)) {
      metaCache.set(row.report, await loadReportMeta(await contentFor(env, row.report)));
    }
    const meta = metaCache.get(row.report);
    const slug = meta?.paragraphToSection[row.paragraph_id];
    if (!slug) continue;

    const offsets = firstMatchOffsets(row.marked);
    if (!offsets) continue;

    const anchor = encodeAnchor(selectorFor(row.body, offsets.start, offsets.end));
    const query = anchor ? `&h=${anchor}` : "";

    results.push({
      url: `/reports/${row.report}/${slug}?p=${encodeURIComponent(row.paragraph_id)}${query}#${row.paragraph_id}`,
      reportTitle: reports.find((r) => r.id === row.report)?.title ?? row.report,
      sectionTitle: row.section,
      page: row.page,
      snippetHtml: renderSnippet(row.body, offsets.start, offsets.end),
    });
  }

  return results;
}

app.get("/about", (c) => c.html(renderAbout()));
app.get("/press", (c) => c.html(renderPress()));
// Live, in preparation and planned, from reports/pipeline.yaml via the generated bundle (as31; pnpm progress).
app.get("/progress", (c) => c.html(renderProgress(PROGRESS)));

/**
 * The per-paragraph dataset (decision 0029, reportsthatmatter-9uog): /data is the one stable download page, and
 * /data/<file> serves the files `pnpm dataset` writes to assets/generated/data/ (not committed; a deploy runs it).
 * Only the files the page lists are served.
 */
app.get("/data", async (c) => {
  const registry = await loadRegistry(c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE);
  const response = await openGenerated(c.env?.ASSETS, "data/manifest.json");
  const manifest: DatasetManifest | null = response ? await response.json() : null;
  return c.html(renderData(registry, manifest));
});
app.get("/data/:file", async (c) => {
  const name = c.req.param("file");
  if (!DATASET_FILES.some((f) => f.name === name)) return c.notFound();
  const response = await openGenerated(c.env?.ASSETS, `data/${name}`);
  if (!response) return c.notFound();
  const type = name.endsWith(".json") ? "application/json; charset=utf-8" : "application/gzip";
  return new Response(response.body, {
    headers: {
      "content-type": type,
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "public, max-age=3600",
    },
  });
});

/**
 * What readers are highlighting (decision 0023, bght.10.3): the newest public_marks rows (a bounded rowid read,
 * src/lib/feed.ts) and the Editor's picks (generated, no D1). Edge-cached for 5 minutes, keyed on the deploy, so
 * D1 is read at most once per data centre per 5 minutes. A missing table or a D1 failure renders the picks alone.
 */
app.get("/highlights", (c) =>
  cached(
    c,
    async () => {
      const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
      const registry = await loadRegistry(sourceMode);
      const names = Object.fromEntries(registry.reports.map((r) => [r.id, r.common_name ?? r.title]));
      const now = Date.now();
      return c.html(
        renderReadersHighlights({
          recent: await readFeed(c.env?.DB, c.env, now),
          picks: EDITOR_PICKS.filter((pick) => names[pick.report] && !isExcludedReport(c.env, pick.report)),
          names,
          now,
        })
      );
    },
    300,
    // One cache entry per deploy whatever the query string, so `?anything` cannot force a D1 read per request.
    `${new URL(c.req.url).origin}/highlights`
  )
);

// The reader's own highlights. The list lives only in this browser's local storage: this is the shell, and the
// browser fills it. (The words of each save or share are counted anonymously; see /highlights.)
app.get("/highlights/yours", (c) => c.html(renderYourHighlights()));

/**
 * A sitemap listing every section of every report.
 *
 * These documents should be *the* search result for phrases they contain, and
 * a crawler will not find 80 section pages from a homepage that links two
 * reports. Sections rather than /full: a 300 KB page ranks worse than the
 * section that actually answers the query.
 */
/**
 * The section-level entries, precomputed at build time (#115) — the one
 * thing this route used to need a full markdown render of every report for,
 * which made it the one route caching could not fix: it rendered all four
 * reports in a single request, so no isolate-level memo (one report at a
 * time) and no edge cache (first request always pays full price) helped.
 */
async function sitemapSectionUrls(
  assets: AssetsBinding | undefined
): Promise<Array<{ report: string; slug: string }>> {
  const response = await openGenerated(assets, "sitemap-urls.json");
  return response ? response.json() : [];
}

/** Report id -> YYYY-MM-DD its text or introduction last changed, computed by `pnpm prerender` (n5p8). */
async function sitemapLastmod(assets: AssetsBinding | undefined): Promise<Record<string, string>> {
  const response = await openGenerated(assets, "sitemap-lastmod.json");
  return response ? response.json() : {};
}

// Not wrapped in `cached()`: that wrapper stores in `caches.default` for a day
// and does not invalidate on deploy, so a report added today would not appear
// in the sitemap until tomorrow (exactly what happened shipping the 2026-09-03
// batch). Since #115 this route only reads a precomputed JSON asset and the
// registry — cheap enough to build every time. The `max-age=3600` header still
// lets the edge hold it for an hour, and that layer *does* clear on deploy.
app.get("/sitemap.xml", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const registry = await loadRegistry(sourceMode);
  const origin = new URL(c.req.url).origin;

  const lastmod = await sitemapLastmod(c.env?.ASSETS);
  const urls: Array<{ loc: string; priority: string; lastmod?: string }> = [
    { loc: "/", priority: "1.0" },
    { loc: "/reports", priority: "0.9" },
    { loc: "/about", priority: "0.7" },
    // What readers are highlighting (bght.10.3): public and indexed. /highlights/yours is per-browser and noindex.
    { loc: "/highlights", priority: "0.6" },
    { loc: "/press", priority: "0.3" },
    { loc: "/progress", priority: "0.4" },
    { loc: "/data", priority: "0.5" },
    { loc: "/changelog", priority: "0.4" },
    { loc: "/blog", priority: "0.5" },
    { loc: "/newsletter", priority: "0.4" },
  ];
  // Drafts are never in the sitemap.
  for (const post of parsePosts(await loadPostFiles(sourceMode)).filter((post) => isPublished(post))) {
    urls.push({ loc: `/blog/${post.slug}`, priority: "0.5" });
  }

  for (const report of registry.reports) {
    urls.push({ loc: `/reports/${report.id}`, priority: "0.9", lastmod: lastmod[report.id] });
  }
  for (const entry of await sitemapSectionUrls(c.env?.ASSETS)) {
    urls.push({ loc: `/reports/${entry.report}/${entry.slug}`, priority: "0.8", lastmod: lastmod[entry.report] });
  }

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (entry) =>
      `  <url><loc>${origin}${entry.loc}</loc>${entry.lastmod ? `<lastmod>${entry.lastmod}</lastmod>` : ""}<priority>${entry.priority}</priority></url>`
  )
  .join("\n")}
</urlset>`;

  return c.body(body, 200, {
    "content-type": "application/xml; charset=utf-8",
    "cache-control": "public, max-age=3600",
  });
});

/**
 * /llms.txt (llmstxt.org): a plain-text map of the archive for AI search, generated from the registry
 * so a new report appears with no hand edit. Same cheapness as the sitemap: the registry, no database.
 */
app.get("/llms.txt", async (c) => {
  const registry = await loadRegistry(c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE);
  const origin = new URL(c.req.url).origin;
  const lines = [
    "# Reports that Matter",
    "",
    "> Reports that Matter turns hard-to-access public reports (inquiries, commissions, investigations) into searchable, readable web pages where every paragraph has its own link, so it can be read, searched and cited exactly.",
    "",
    "Each report has a landing page (an introduction and reading guide), section pages, and the whole text on one page. Cite a paragraph by its link (?p=<paragraph id>).",
    "",
    "## Reports",
    "",
    ...registry.reports.map((r: { id: string; title: string; issued_by?: string; published_at?: string }) => {
      const detail = [r.issued_by, r.published_at].filter(Boolean).join(", ");
      return `- [${r.title}](${origin}/reports/${r.id}): ${detail ? `${detail}. ` : ""}Full text: ${origin}/reports/${r.id}/full`;
    }),
    "",
    "## Optional",
    "",
    `- [All reports](${origin}/reports)`,
    `- [About](${origin}/about)`,
    `- [Sitemap](${origin}/sitemap.xml)`,
    "",
  ];
  return c.body(lines.join("\n"), 200, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "public, max-age=3600",
  });
});

app.get("/robots.txt", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.text(
    `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
    200,
    { "content-type": "text/plain; charset=utf-8" }
  );
});

app.get("/changelog", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const published = parsePosts(await loadPostFiles(sourceMode)).filter((post) => isPublished(post));
  return c.html(
    renderChangelog(await loadChangelog(sourceMode), new Set(published.map((post) => post.slug)))
  );
});

// The blog (reportsthatmatter-jedz). `?draft` previews drafts, as on a
// report's landing page; without it a draft does not exist.
app.get("/blog", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const preview = c.req.query("draft") !== undefined;
  const posts = visiblePosts(parsePosts(await loadPostFiles(sourceMode)), preview);
  return c.html(renderBlogIndex(posts, preview));
});

app.get("/blog/feed.xml", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const posts = visiblePosts(parsePosts(await loadPostFiles(sourceMode)), false);
  return c.body(renderAtomFeed(posts), 200, {
    "content-type": "application/atom+xml; charset=utf-8",
    "cache-control": "public, max-age=3600",
  });
});

app.get("/blog/:slug", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const preview = c.req.query("draft") !== undefined;
  const post = findPost(parsePosts(await loadPostFiles(sourceMode)), c.req.param("slug"), preview);
  if (!post) return c.html(renderNotFound(false), 404);
  return c.html(renderPostPage(post));
});

// The newsletter (decision 0033): /newsletter, and the one endpoint every signup form posts to.
app.get("/newsletter", async (c) => {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const issues = publishedIssues(parsePosts(await loadPostFiles(sourceMode)));
  const outcome = c.req.query("subscribed") !== undefined ? "subscribed" : (c.req.query("error") as SignupOutcome);
  const known: SignupOutcome[] = ["subscribed", "invalid", "unavailable", "limited"];
  return c.html(renderNewsletterPage(issues, known.includes(outcome) ? outcome : undefined));
});

/**
 * A signup. A plain form post (no script) is answered with a 303 back to /newsletter saying what happened;
 * /assets/signup.js asks for JSON and shows the same words in place. One row write for a new address, none
 * for a repeat or a honeypot hit (which is told "subscribed" like anyone else).
 */
app.post("/api/subscribe", async (c) => {
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  if (!isSameSite(c.req.url, c.req.header("origin"), c.req.header("sec-fetch-site"))) return c.text("Forbidden", 403);
  if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) return c.text("Payload too large", 413);
  // Per caller, before the body is read or anything is written. The address is the limiter's key and goes no further.
  if (!(await withinRateLimit(c.env?.SIGNUP_LIMITER, c.req.header("cf-connecting-ip")))) {
    if (wantsJson) return c.json({ ok: false, message: signupMessage("limited") }, 429, { "retry-after": "60" });
    return c.redirect("/newsletter?error=limited", 303);
  }
  let body: Record<string, unknown> = {};
  try {
    body = (c.req.header("content-type") ?? "").includes("application/json")
      ? ((await c.req.json()) as Record<string, unknown>)
      : ((await c.req.parseBody()) as Record<string, unknown>);
  } catch {
    body = {};
  }

  const sub = parseSubscription(body ?? {});
  const result = !sub ? "invalid" : sub.spam ? "ok" : await recordSubscription(c.env?.DB, sub, Date.now());
  const outcome = result === "ok" ? "subscribed" : result;
  const status = result === "ok" ? 200 : result === "invalid" ? 400 : result === "limited" ? 429 : 503;

  if (wantsJson) return c.json({ ok: result === "ok", message: signupMessage(outcome) }, status);
  return c.redirect(result === "ok" ? "/newsletter?subscribed" : `/newsletter?error=${result}`, 303);
});

/**
 * A report's registry entry plus its pre-rendered metadata (#115) — words,
 * the section list, and a paragraph → section lookup. Cheap: no report body
 * html, which is what made rendering this expensive in the first place. The
 * body itself, when a route actually needs it, is a separate fetch of the
 * one *section* that holds the paragraph — `loadQuotedPassage` from
 * ./lib/prerendered.
 */
async function loadReportEntry(
  c: any,
  reportId: string
): Promise<{ report: ReportMeta; meta: PrerenderMeta; content: ContentSource } | null> {
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const registry = await loadRegistry(sourceMode);
  const report = registry.reports.find((entry: { id: string }) => entry.id === reportId);
  if (!report) return null;

  // Resolved once per request: every read for this report then comes from the
  // same version, so a publish landing mid-request cannot serve half of one
  // version and half of another.
  const content = await contentFor(c.env, reportId);
  const meta = await loadReportMeta(content);
  if (!meta) return null;

  return { report, meta, content };
}

/**
 * The edge-cache key for a `?p=`/`?h=` page: its URL plus the Worker version that built it.
 *
 * The Cache API outlives a deploy, so keyed on the URL alone a shared link served the previous release's
 * text and card for up to `maxAge` (v0.21.0 text ~10 h after v0.22.0, reportsthatmatter-h3iu). The deploy id
 * costs no D1 read, which a content-version key would on every hit. A publish that is not followed by a
 * deploy (`publish-report` alone) still waits out `maxAge`; `pnpm ship` always deploys after publishing. The
 * card image URL is named by hash of its words and is a static asset, so it needs no key of its own: a new
 * card arrives inside the new page.
 */
export function cacheKeyFor(url: string, deployId: string): Request {
  const key = new URL(url);
  key.searchParams.set("_rtm_deploy", deployId);
  return new Request(key.toString(), { method: "GET" });
}

/**
 * Serve a page from the edge cache, and put it there when it is built.
 *
 * Only used for the `?p=`/`?h=` path now (#115) — the common case is a
 * literal static file served straight from ASSETS, which Cloudflare already
 * caches correctly and, unlike this Cache API wrapper, actually invalidates
 * on deploy. This wrapper keys on the deploy (`cacheKeyFor`), so it does too.
 */
async function cached(
  c: any,
  build: () => Promise<Response>,
  maxAge = 86400,
  /** The URL to key on, when it should not be the request's own (/highlights ignores its query string). */
  keyUrl: string = c.req.url
): Promise<Response> {
  // `caches` is absent under Node, where the tests run.
  if (typeof caches === "undefined" || c.req.method !== "GET") return build();

  // No deploy id, no way to retire an entry: do not cache.
  const deployId = c.env?.CF_VERSION_METADATA?.id;
  if (!deployId) return build();

  const cache = (caches as any).default;
  const key = cacheKeyFor(keyUrl, deployId);

  const hit = await cache.match(key);
  if (hit) return hit;

  const response = await build();
  // A page still waiting for its paragraph card says no-store: cached, it would advertise the default card for a day.
  if (response.status === 200 && !response.headers.get("cache-control")?.includes("no-store")) {
    const store = new Response(response.body, response);
    store.headers.set("cache-control", `public, max-age=${maxAge}`);
    c.executionCtx?.waitUntil?.(cache.put(key, store.clone()));
    return store;
  }

  return response;
}

/**
 * Record one marking event: a reader shared or saved a passage.
 *
 * Recording is a courtesy, not a promise — a slow or unavailable database must
 * never turn into a failed share or a failed save, so every path here answers
 * with a plain status and swallows what it can.
 */
app.post("/api/mark", async (c) => {
  const db = c.env?.DB;
  if (!db) return c.body(null, 204);

  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return c.text("Bad request", 400);
  }

  const event = parseMarkPayload(payload);
  if (!event) return c.text("Bad request", 400);

  const secret = c.env?.MARK_SALT ?? "dev-salt";
  const ip = c.req.header("cf-connecting-ip") ?? "0.0.0.0";
  const ua = c.req.header("user-agent") ?? "";
  const now = Date.now();

  try {
    const actor = await actorHash(secret, todayUTC(now), ip, ua);
    const { status, before } = await recordMarkCounted(db, event, actor, now);
    if (status === "ok") {
      // The author's next page load must show this mark: drop the cached counts at this location (6kky).
      waitUntil(c, evictMarkCounts(defaultCache(), new URL(c.req.url).origin, event.report));
      // The public feed (bght.10.1): check the words against the report and, if they are there, write one
      // public_marks row. After the response, never in its way: publishMark swallows its own failures.
      const publishing = publishMark(c.env, db, event, actor, before, now);
      if (!afterResponse(c, publishing)) await publishing;
    }
    return c.body(null, status === "ok" ? 204 : 429);
  } catch (err) {
    return c.body(null, 204);
  }
});

/** Hand `task` to the runtime to finish after the response; false where there is no execution context (tests). */
function afterResponse(c: any, task: Promise<unknown>): boolean {
  try {
    c.executionCtx.waitUntil(task);
    return true;
  } catch {
    return false;
  }
}

/** `executionCtx.waitUntil`, where there is an execution context (Hono's getter throws without one, as under tests). */
function waitUntil(c: any, work: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // no context: the work is already running and nothing waits for it
  }
}

/** A report's mark counts through the edge cache (6kky): one D1 read of its mark rows per location per TTL, not per view. */
function countsFor(c: any, db: MarksDB, report: string, threshold: number, meta?: PrerenderMeta) {
  return cachedMarkCounts(
    defaultCache(),
    new URL(c.req.url).origin,
    report,
    () => markCountsRead(db, report, threshold, meta),
    (work) => waitUntil(c, work)
  );
}

/**
 * What other readers marked in this report, above the display threshold.
 *
 * Edge-cached per location for 2 to 30 minutes, longer the more rows a read costs (6kky; src/lib/marks-cache.ts): uncached, every view read every mark row of
 * the report, which at launch traffic is the whole D1 free tier. A reader's own mark evicts the entry at the location
 * that took it, so the author's next load shows it at once, and so the first reader's empty result cannot freeze their
 * view; other readers see a new mark within the TTL.
 *
 * A D1 failure must still serve an (empty) list — social proof is an
 * enhancement, never a reason the marks a page already has stop rendering.
 */
app.get("/reports/:id/marks", async (c) => {
  const db = c.env?.DB;
  const threshold = Number(c.env?.MARK_THRESHOLD ?? 1);
  if (!db) return c.json([]);

  try {
    // Marks keep the id they were made under; map moved ids through the report's aliases (j53o). A report
    // whose meta cannot be read gets its marks as stored, as before.
    const meta = await (async () => {
      try {
        return await loadReportMeta(await contentFor(c.env, c.req.param("id")));
      } catch {
        return null;
      }
    })();
    return c.json(await countsFor(c, db, c.req.param("id"), threshold, meta ?? undefined));
  } catch (err) {
    return c.json([]);
  }
});

app.get("/reports/:id", async (c) => {
  const reportId = c.req.param("id");
  const renamed = RENAMED_REPORTS[reportId];
  if (renamed) {
    const url = new URL(c.req.url);
    url.pathname = `/reports/${renamed}`;
    return c.redirect(url.toString(), 301);
  }

  const loaded = await loadReportEntry(c, reportId);
  if (!loaded) return c.html(renderNotFound(false), 404);
  const { report, meta, content } = loaded;

  // A link naming a passage goes straight to the section holding it. This is
  // why share links carry ?p= as well as the fragment: the fragment never
  // reaches us, so without it a shared link could not be routed at all.
  // The lookup is the pre-rendered paragraph → section map (#115) — routing
  // a link never needs the report body itself, just which section it's in.
  const paragraph = c.req.query("p");
  if (paragraph) {
    // An id that has since moved (a join, a re-ingest) resolves through the report's aliases to the
    // paragraph holding its text now (q8c); the link is rewritten to the new id.
    const target = resolveParagraph(meta, paragraph);
    if (target) {
      // ?h= names the words within that paragraph and has to survive the hop,
      // or a shared quote arrives as a plain paragraph link.
      const quote = c.req.query("h");
      const anchor = quote ? `&h=${encodeURIComponent(quote)}` : "";
      // Any other parameter (src=bsky, utm_*) survives too, so the visit is still attributed
      // to where the link was shared (reportsthatmatter-xq4i).
      const rest = new URLSearchParams(new URL(c.req.url).search);
      rest.delete("p");
      rest.delete("h");
      const others = rest.toString() ? `&${rest.toString()}` : "";
      return c.redirect(
        `/reports/${reportId}/${target.slug}?p=${encodeURIComponent(target.id)}${anchor}${others}#${target.id}`,
        302
      );
    }
  }

  const draft = c.req.query("draft") !== undefined;
  // A landing page shows no Most marked block, so it needs no D1 read for one.
  const topMarked = showsEditorial(EDITORIAL[reportId], draft)
    ? []
    : await topMarkedPassages(c, reportId, meta, content);
  const hasProcessingNotes = (await loadProcessingNotes(c.env?.ASSETS, reportId)) !== null;
  c.header("x-rtm-content-version", content.version);
  return c.html(
    renderReportOverview(report, meta.sections, { words: meta.words }, topMarked, {
      processingNotes: hasProcessingNotes,
      editorial: EDITORIAL[reportId],
      // A draft editorial layer is previewed on the real page before approval.
      draft,
    })
  );
});

/**
 * The best-input-to-quote-cards, human-facing version of `markCounts`: the
 * top few passages, with the text and link to show for each. Best-effort —
 * an empty list here costs a reader nothing, so any failure degrades to that
 * rather than to a broken contents page.
 *
 * The report body (#115) is fetched only when D1 actually has a candidate —
 * the common case, before any passage has enough readers, costs nothing more
 * than the D1 read that says so.
 */
async function topMarkedPassages(
  c: any,
  reportId: string,
  meta: PrerenderMeta,
  content: ContentSource
): Promise<TopPassage[]> {
  const env: Bindings | undefined = c.env;
  const db = env?.DB;
  if (!db) return [];

  const threshold = Number(env?.MARK_THRESHOLD ?? 1);
  const LIMIT = 5;

  try {
    const counts = await countsFor(c, db, reportId, threshold, meta);
    if (!counts.length) return [];

    // One section page per distinct section, not the whole report: the five
    // passages shown here used to cost a 19 MB `body.json` parse between them.
    // Capped, because a marked paragraph whose id has moved since costs a
    // fetch and yields nothing.
    const MAX_SECTION_FETCHES = 8;
    const pages = new Map<string, string | null>();

    const top: TopPassage[] = [];
    for (const row of counts) {
      if (top.length >= LIMIT) break;
      const slug = meta.paragraphToSection[row.paragraph];
      if (!slug) continue;

      if (!pages.has(slug)) {
        if (pages.size >= MAX_SECTION_FETCHES) break;
        pages.set(slug, await loadFragment(content, slug));
      }
      const page = pages.get(slug);
      if (!page) continue;

      const paragraph = extractParagraph(page, row.paragraph);
      if (!paragraph) continue;

      const anchor = encodeAnchor({ prefix: row.prefix, exact: row.exact, suffix: row.suffix });
      const quote = anchor ? quotedPassage(page, row.paragraph, anchor) : paragraph;
      if (!quote) continue;

      const query = anchor ? `&h=${anchor}` : "";
      top.push({
        quote,
        page: row.page,
        readers: row.readers,
        editor: row.editor,
        url: `/reports/${reportId}/${slug}?p=${encodeURIComponent(row.paragraph)}${query}#${row.paragraph}`,
      });
    }
    return top;
  } catch (err) {
    return [];
  }
}

/**
 * Only a shared quote link goes through the day-long edge cache.
 *
 * `cached()` stores in `caches.default`, keyed on the deploy (`cacheKeyFor`) but not on a publish
 * that is not followed by a deploy — tolerable for a `?p=` link's preview, and not for the
 * canonical page, which would then serve a re-ingested report's old text for up to a day. The
 * canonical page is assembled fresh instead: one fragment read and a string
 * concatenation, against a request `run_worker_first = true` never let skip
 * the Worker anyway.
 */
function maybeCached(
  c: any,
  shared: boolean,
  render: () => Promise<Response>
): Promise<Response> {
  return shared ? cached(c, render) : render();
}

/**
 * The share card for a whole-paragraph link (`?p=` without `?h=`): its URL once rendered. Until then the page
 * keeps the default card, the render starts behind the response, and the page is marked no-store so the next
 * request (a crawler's second fetch, the next reader's share) finds the card (reportsthatmatter-2888).
 */
async function paragraphCard(c: any, report: ReportMeta, html: string, p?: string, h?: string): Promise<string | undefined> {
  if (!p || h || !report.id) return undefined;
  const card = planParagraphCard(report, html, p);
  if (!card) return undefined;
  const { url, pending } = await paragraphCardImage(c.env ?? {}, report.id, card, (work) => waitUntil(c, work));
  if (pending) c.header("cache-control", "no-store");
  return url;
}

app.get("/reports/:id/full", async (c) => {
  const reportId = c.req.param("id");
  const p = c.req.query("p");
  const h = c.req.query("h");
  // Decision 0019 (B): the page differs by agent for a very large /full, so say so to caches.
  const previewAgent = isPreviewAgent(c.req.header("user-agent"));

  return maybeCached(c, Boolean(p || h) && !previewAgent, async () => {
    const loaded = await loadReportEntry(c, reportId);
    if (!loaded) return c.html(renderNotFound(false), 404);
    c.header("Vary", "User-Agent");

    const moved = p ? resolveParagraph(loaded.meta, p) : null;
    if (moved && moved.id !== p) {
      const url = new URL(c.req.url);
      url.searchParams.set("p", moved.id);
      url.hash = moved.id;
      return c.redirect(url.toString(), 302);
    }

    const body = await loadFullBody(loaded.content);
    if (body === null) return c.html(renderNotFound(false), 404);

    if (previewAgent && body.length > FULL_PREVIEW_THRESHOLD_BYTES) {
      // The quoted words come from the one section holding the paragraph, never the whole body.
      let quoted: string | null = null;
      const slug = p ? loaded.meta.paragraphToSection[p] : undefined;
      const fragment = slug ? await loadFragment(loaded.content, slug) : null;
      if (p && fragment) quoted = quotedPassage(fragment, p, h);
      const editorial = EDITORIAL[reportId];
      const summary = editorial?.status === "approved" ? editorial.whyItMatters : `${loaded.report.title}. Read the full text with linkable paragraphs.`;
      c.header("x-rtm-content-version", loaded.content.version);
      return c.html(renderReportPreviewOnly(loaded.report, summary, quoted, p, h, fragment ? await paragraphCard(c, loaded.report, fragment, p, h) : undefined));
    }

    const processingNotes = (await loadProcessingNotes(c.env?.ASSETS, reportId)) !== null;
    c.header("x-rtm-content-version", loaded.content.version);
    return c.html(renderReport(loaded.report, body, p, h, { processingNotes, paragraphCard: await paragraphCard(c, loaded.report, body, p, h) }));
  });
});

// Registered before `/:section`, which would otherwise read "processing" as a
// section slug and 404. No report has a section by that name.
app.get("/reports/:id/processing", async (c) => {
  const reportId = c.req.param("id");
  const sourceMode = c.env?.REPORTS_SOURCE ?? process.env.REPORTS_SOURCE;
  const registry = await loadRegistry(sourceMode);
  const report = registry.reports.find((entry: { id: string }) => entry.id === reportId);
  if (!report) return c.html(renderNotFound(false), 404);

  const notes = await loadProcessingNotes(c.env?.ASSETS, reportId);
  if (notes === null) return c.html(renderNotFound(false), 404);

  return c.html(renderProcessing(report, notes));
});

app.get("/reports/:id/:section", async (c) => {
  const reportId = c.req.param("id");
  const slug = c.req.param("section");
  const p = c.req.query("p");
  const h = c.req.query("h");

  return maybeCached(c, Boolean(p || h), async () => {
    const loaded = await loadReportEntry(c, reportId);
    if (!loaded) return c.html(renderNotFound(false), 404);

    // A renamed section, or a paragraph that has moved (to another section, or to a new id), is
    // redirected to where it is now: /reports/<id>/<old-section>?p=<old> reaches the new section and id.
    const renamed = resolveSection(loaded.meta, slug);
    const moved = p ? resolveParagraph(loaded.meta, p) : null;
    if ((moved && moved.id !== p) || renamed) {
      const url = new URL(c.req.url);
      url.pathname = `/reports/${reportId}/${moved && moved.id !== p ? moved.slug : renamed}`;
      if (moved && moved.id !== p) {
        url.searchParams.set("p", moved.id);
        url.hash = moved.id;
      }
      return c.redirect(url.toString(), 302);
    }

    const index = loaded.meta.sections.findIndex((entry) => entry.slug === slug);
    if (index === -1) return c.html(renderNotFound(false), 404);

    const fragment = await loadFragment(loaded.content, slug);
    if (fragment === null) return c.html(renderNotFound(false), 404);

    const processingNotes = (await loadProcessingNotes(c.env?.ASSETS, reportId)) !== null;
    c.header("x-rtm-content-version", loaded.content.version);
    return c.html(renderSection(loaded.report, loaded.meta.sections, index, fragment, p, h, { processingNotes, paragraphCard: await paragraphCard(c, loaded.report, fragment, p, h) }));
  });
});


/**
 * Publishing a report (§4, §5 of the content-publishing plan).
 *
 * Two phases. `objects` writes into `reports/<id>/<hash>/…`, which nothing
 * points at, so it is idempotent and a half-finished upload is invisible
 * rather than broken. `commit` is the publish: it re-derives the hash from
 * the manifest, checks every object is actually there and holds what the
 * manifest says, and only then writes the pointer row.
 *
 * That check is the reason this is an endpoint and not eleven sets of R2
 * credentials. A store written to directly is a store nothing can refuse a
 * bad publish from, and this project's rule is that a gate which cannot fail
 * on broken input is not evidence.
 */
async function publisherFor(
  c: any,
  reportId: string
): Promise<{ refusal: Response } | { bucket: PublishBucket }> {
  if (!isReportId(reportId)) return { refusal: c.json({ error: "not a report id" }, 400) };

  const presented = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
  if (!(await authorises(c.env?.PUBLISH_SECRET, reportId, presented))) {
    // Same answer whether the secret is unset, the token is wrong, or the
    // report does not exist — none of that is a publisher's business.
    return { refusal: c.json({ error: "not authorised to publish this report" }, 401) };
  }

  const bucket = c.env?.CONTENT as PublishBucket | undefined;
  if (!bucket) return { refusal: c.json({ error: "no content bucket bound" }, 503) };
  return { bucket };
}

app.post("/internal/publish/:id/objects", async (c) => {
  const reportId = c.req.param("id");
  const publisher = await publisherFor(c, reportId);
  if ("refusal" in publisher) return publisher.refusal;

  const { hash, files } = await c.req.json<{ hash?: string; files?: Array<{ path: string; body: string }> }>();
  if (!hash || !/^[0-9a-f]{16}$/.test(hash)) return c.json({ error: "bad hash" }, 400);
  if (!Array.isArray(files) || !files.length) return c.json({ error: "no files" }, 400);

  for (const file of files) {
    if (!isPublishablePath(file.path)) return c.json({ error: `not a publishable path: ${file.path}` }, 400);
    if (typeof file.body !== "string") return c.json({ error: `not text: ${file.path}` }, 400);
  }
  for (const file of files) {
    await publisher.bucket.put(contentKey(reportId, hash, file.path), file.body);
  }

  return c.json({ written: files.length });
});

app.post("/internal/publish/:id/commit", async (c) => {
  const reportId = c.req.param("id");
  const publisher = await publisherFor(c, reportId);
  if ("refusal" in publisher) return publisher.refusal;

  const { hash, manifest } = await c.req.json<{ hash?: string; manifest?: Manifest }>();
  if (!hash || !Array.isArray(manifest)) return c.json({ error: "hash and manifest required" }, 400);

  const problems = manifestProblems(manifest);
  if (problems.length) return c.json({ error: "manifest rejected", problems }, 400);

  // The hash is not taken on trust: it *is* the manifest, so a publisher
  // cannot point at one version and describe another.
  if ((await contentHash(manifest)) !== hash) {
    return c.json({ error: "hash does not match the manifest" }, 400);
  }

  // One object at a time, so verifying a 19 MB report never holds 19 MB.
  const missing: string[] = [];
  for (const entry of manifest) {
    const object = await publisher.bucket.get(contentKey(reportId, hash, entry.path));
    if (!object) missing.push(entry.path);
    else if ((await fileHash(await object.text())) !== entry.hash) missing.push(`${entry.path} (contents differ)`);
    if (missing.length > 10) break;
  }
  if (missing.length) return c.json({ error: "version incomplete", missing }, 409);

  if (!c.env?.DB) return c.json({ error: "no database bound" }, 503);
  await c.env.DB.prepare(
    `INSERT INTO report_versions (report, content_hash, published_at) VALUES (?, ?, ?)
     ON CONFLICT(report) DO UPDATE SET content_hash = excluded.content_hash, published_at = excluded.published_at`
  )
    .bind(reportId, hash, Date.now())
    .run();

  return c.json({ published: reportId, version: hash, objects: manifest.length });
});

/** What is being served for a report, so a publisher can see and roll back. */
app.get("/internal/publish/:id", async (c) => {
  const reportId = c.req.param("id");
  const publisher = await publisherFor(c, reportId);
  if ("refusal" in publisher) return publisher.refusal;

  const row = await c.env.DB?.prepare("SELECT content_hash, published_at FROM report_versions WHERE report = ?")
    .bind(reportId)
    .first<{ content_hash: string; published_at: number }>();

  return c.json({ report: reportId, version: row?.content_hash ?? null, published_at: row?.published_at ?? null });
});

app.notFound((c) =>
  c.html(renderNotFound(isLegacyPath(new URL(c.req.url).pathname)), 404)
);

export default app;
