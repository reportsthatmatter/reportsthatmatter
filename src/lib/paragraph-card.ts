/**
 * A share card for any paragraph, rendered on first request (reportsthatmatter-2888).
 *
 * `pnpm cards` renders a card at build time for the editor's `card: true` highlights only; every other `?p=`
 * link previewed with the report's title card. Rendering all ~47,000 paragraphs at build time would be ~7 GB,
 * so the rest are made when first asked for: the same `renderCard` HTML, rasterised by Cloudflare Browser
 * Rendering and kept in the content bucket under `cards/<report>/<paragraph>.<hash>.png`.
 *
 * A cold render takes seconds and a link-preview crawler will not wait, so the request that finds no card
 * answers with the report's default card and starts the render behind the response (`waitUntil`); the next
 * request finds the PNG. The page that carried the default card is not edge-cached (`pending`), or it would
 * keep advertising it for a day.
 *
 * The hash covers everything the card prints (its words, page, source name and the template), so a re-ingest
 * that changes the paragraph, or a redesign, names a new file and the old one is simply never asked for again.
 * Only whole-paragraph links get one: a `?h=` link names any run of words, which is an unbounded number of
 * renders for anyone who cares to ask (reportsthatmatter-bght.2).
 */
import { Buffer } from "node:buffer";
import UPNG from "upng-js";
import { renderCard, SITE_ORIGIN } from "../templates/card";
import { extractParagraph } from "../templates/report";
import { fitToCard, fnv1a } from "./card-key";
import { PLATELESS_CARD_REPORTS } from "./card-plates";
import type { AssetsBinding } from "./prerendered";
import { CARDS } from "../generated/cards";

/** For tests: forget the renders this isolate has claimed. */
export function resetRenderClaims(): void {
  rendering.clear();
}

/** The R2 surface a card needs, so it can be faked in tests. */
export type CardBucket = {
  head(key: string): Promise<unknown | null>;
  get(key: string): Promise<{ body: ReadableStream | null } | null>;
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
};

export type CardEnv = {
  ASSETS?: AssetsBinding;
  CONTENT?: unknown;
  /** Cloudflare Browser Rendering (`[browser]` in wrangler.toml). Absent means no paragraph cards: the default card stays. */
  BROWSER?: unknown;
};

/** Turns a card's HTML into a 1200x630 PNG, or null when the content does not fit the card. */
export type Rasterise = (html: string, env: CardEnv) => Promise<Uint8Array | null>;

export type ParagraphCard = {
  /** `<paragraph>.<hash>.png`, the last segment of both the URL and the bucket key. */
  file: string;
  /** The words on the card: the paragraph's opening, cut at a sentence when it is longer than one card holds. */
  quote: string;
  html(markDataUri?: string): string;
};

type CardReport = { id?: string; title: string; common_name?: string };

/** Paragraph ids and card files are slugs; anything else never reaches the bucket. */
const CARD_FILE = /^[a-z0-9][a-z0-9-]*\.[0-9a-f]{8}\.png$/;

export function paragraphCardKey(reportId: string, file: string): string {
  return `cards/${reportId}/${file}`;
}

/** Under /assets/cards/ like every other card, so `renderHead` states its size; the Worker answers `p/` from the bucket. */
export function paragraphCardUrl(reportId: string, file: string): string {
  return `${SITE_ORIGIN}/assets/cards/${reportId}/p/${file}`;
}

export function isCardFile(file: string): boolean {
  return CARD_FILE.test(file);
}

/**
 * The card for this paragraph as the section's HTML has it, or null when the paragraph is not there, has no
 * words, or already has a curated card from `pnpm cards` (which `shareImage` prefers).
 */
export function planParagraphCard(report: CardReport, html: string, paragraphId: string): ParagraphCard | null {
  if (!report.id || !/^[a-z0-9][a-z0-9-]*$/.test(paragraphId)) return null;
  if (CARDS.has(`${report.id}/${paragraphId}`)) return null;
  const text = extractParagraph(html, paragraphId);
  if (!text) return null;

  const page = html.match(new RegExp(`<p id="${paragraphId}"[^>]*data-page="(\\d+)"`))?.[1];
  const quote = fitToCard(text);
  const render = (markDataUri?: string) =>
    renderCard({ quote, reportTitle: report.title, sourceName: report.common_name, page, markDataUri });

  // The plate's bytes are not in the name (they are read only to render); whether the card carries one is.
  const plate = PLATELESS_CARD_REPORTS.includes(report.id) ? "bare" : "plate";
  return { file: `${paragraphId}.${fnv1a(`${plate}\n${render()}`)}.png`, quote, html: render };
}

/** A report's plate as a data URI: the renderer's page has no origin to fetch it from. */
async function plateFor(env: CardEnv, reportId: string): Promise<string | undefined> {
  if (PLATELESS_CARD_REPORTS.includes(reportId) || !env.ASSETS) return undefined;
  const response = await env.ASSETS.fetch(new Request(`https://assets.internal/marks/${reportId}.webp`));
  if (!response.ok) return undefined;
  return `data:image/webp;base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
}

/**
 * A screenshot as a 64-colour PNG, as `pnpm cards` writes them: a card is grey ink, a grey plate and one
 * off-white, so nothing visible is lost, and a plate's grain otherwise makes it ~360 KB, over the ~300 KB at
 * which WhatsApp drops an og:image.
 */
export function quantise(png: Uint8Array): Uint8Array {
  const image = UPNG.decode(png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer);
  return new Uint8Array(UPNG.encode(UPNG.toRGBA8(image), image.width, image.height, 64));
}

/** Browser Rendering: the HTML `pnpm cards` screenshots with Playwright, screenshotted the same way at the edge. */
export const browserRasterise: Rasterise = async (html, env) => {
  const { default: puppeteer } = await import("@cloudflare/puppeteer");
  const browser = await puppeteer.launch(env.BROWSER as any);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready.then(() => true)");
    // A card whose words run past the bottom edge would be clipped with nothing to say so. Measured on the body:
    // the card clips its own overflow, so the document's height is 630 whatever the words do.
    const height = (await page.evaluate("document.body.scrollHeight")) as number;
    if (height > 630) return null;
    return quantise((await page.screenshot({ type: "png" })) as Uint8Array);
  } finally {
    await browser.close();
  }
};

/**
 * Renders in flight in this isolate, by start time, so a burst of requests for one link starts one browser, not
 * one each. An entry expires: the runtime abandons `waitUntil` work that overruns without running its `finally`,
 * and an entry that stayed would keep that card from ever being tried again in this isolate.
 */
const rendering = new Map<string, number>();
const RENDER_CLAIM_MS = 60_000;

async function renderAndStore(env: CardEnv, bucket: CardBucket, reportId: string, card: ParagraphCard, rasterise: Rasterise): Promise<void> {
  const key = paragraphCardKey(reportId, card.file);
  try {
    const png = await rasterise(card.html(await plateFor(env, reportId)), env);
    if (png) {
      await bucket.put(key, png, { httpMetadata: { contentType: "image/png" } });
      rendering.delete(key);
    } else console.warn(`paragraph card ${key}: content does not fit the card; the default card stays`);
  } catch (error) {
    // A browser that would not start (rate limit, quota) costs this link nothing but its default card for now.
    // The claim stays until it expires, so a failing card is tried once a minute here, not on every request.
    console.warn(`paragraph card ${key}: ${error instanceof Error ? error.message : error}`);
  }
}

/**
 * The paragraph card to advertise for this link: its URL when the PNG is in the bucket, and otherwise nothing,
 * with the render started behind the response (`defer`) and `pending` set so the caller does not cache the page.
 */
export async function paragraphCardImage(
  env: CardEnv,
  reportId: string,
  card: ParagraphCard,
  defer: (work: Promise<unknown>) => void,
  rasterise: Rasterise = browserRasterise
): Promise<{ url?: string; pending: boolean }> {
  const bucket = env.CONTENT as CardBucket | undefined;
  if (!env.BROWSER || typeof bucket?.head !== "function") return { pending: false };

  const key = paragraphCardKey(reportId, card.file);
  try {
    if (await bucket.head(key)) return { url: paragraphCardUrl(reportId, card.file), pending: false };
  } catch {
    // The bucket did not answer: the card may well exist, so do not let the page be cached with the default one.
    return { pending: true };
  }

  const now = Date.now();
  if (now - (rendering.get(key) ?? -Infinity) > RENDER_CLAIM_MS) {
    rendering.set(key, now);
    defer(renderAndStore(env, bucket, reportId, card, rasterise));
  }
  return { pending: true };
}
