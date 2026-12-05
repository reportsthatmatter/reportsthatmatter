/**
 * A share card for any paragraph, rendered on first request (reportsthatmatter-2888): a `?p=` link without a
 * curated card previews with the report's default card the first time, and with a card of that paragraph's own
 * opening words from then on. The browser is faked; the bucket, the pages and the image route are the Worker's own.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import UPNG from "upng-js";
import { CARD_QUOTE_LIMIT, fitToCard } from "../src/lib/card-key";
import { CARDS } from "../src/generated/cards";

/** What the fake browser was asked to draw, and what it answers. */
const browser = vi.hoisted(() => ({ html: [] as string[], height: 630, launches: 0, fail: false }));

/** A real (tiny) PNG: the Worker quantises whatever the browser screenshots. */
const SCREENSHOT = new Uint8Array(UPNG.encode([new Uint8Array(4 * 4 * 4).fill(200).buffer], 4, 4, 0));

vi.mock("@cloudflare/puppeteer", () => ({
  default: {
    launch: async () => {
      browser.launches++;
      if (browser.fail) throw new Error("Unable to create new browser: code: 429");
      return {
        newPage: async () => ({
          setViewport: async () => {},
          setContent: async (html: string) => void browser.html.push(html),
          evaluate: async (script: string) => (script.includes("body.scrollHeight") ? browser.height : true),
          screenshot: async () => SCREENSHOT,
        }),
        close: async () => {},
      };
    },
  },
}));

const { app } = await import("../src/index");
const { planParagraphCard, paragraphCardImage, paragraphCardKey, paragraphCardUrl, isCardFile, quantise, resetRenderClaims } = await import(
  "../src/lib/paragraph-card"
);

const root = join(import.meta.dirname, "..");
const REPORT = "us-911-commission";
const paragraphToSection: Record<string, string> = JSON.parse(
  readFileSync(join(root, "assets/generated/reports", REPORT, "meta.json"), "utf8")
).paragraphToSection;
const fragmentOf = (slug: string) => readFileSync(join(root, "assets/generated/reports", REPORT, "fragments", `${slug}.html`), "utf8");
/** A real paragraph with no curated card, whichever one the current ingest gives (an id can also name a list, which gets no card). */
const [PARAGRAPH, SECTION] = Object.entries(paragraphToSection).find(
  ([id, slug]) => planParagraphCard({ id: REPORT, title: "" }, fragmentOf(slug), id) !== null
)!;

function fakeBucket() {
  const objects = new Map<string, Uint8Array>();
  return {
    objects,
    head: async (key: string) => (objects.has(key) ? {} : null),
    get: async (key: string) => (objects.has(key) ? { body: new Response(objects.get(key) as unknown as BodyInit).body, text: async () => "" } : null),
    put: async (key: string, value: ArrayBuffer | Uint8Array) => void objects.set(key, new Uint8Array(value as ArrayBuffer)),
  };
}

function fakeCaches() {
  const store = new Map<string, Response>();
  return { store, stub: { default: { match: async (req: Request) => store.get(req.url)?.clone(), put: async (req: Request, res: Response) => void store.set(req.url, res) } } };
}

async function get(url: string, env: object, waits: Promise<unknown>[] = []) {
  const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException() {} };
  const response = await app.fetch(new Request(url), env, ctx as any);
  return { response, waits };
}

const ogImage = (html: string) => html.match(/<meta property="og:image" content="([^"]*)"/)?.[1];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRenderClaims();
  Object.assign(browser, { html: [], height: 630, launches: 0, fail: false });
});

describe("fitToCard", () => {
  it("leaves a paragraph that fits alone", () => {
    expect(fitToCard("A short paragraph.")).toBe("A short paragraph.");
  });

  it("cuts a long paragraph at the end of a sentence", () => {
    const text = `${"The first sentence is here. ".repeat(12)}${"and a long tail ".repeat(20)}`;
    const cut = fitToCard(text);
    expect(cut.length).toBeLessThanOrEqual(CARD_QUOTE_LIMIT);
    expect(cut.endsWith("here.")).toBe(true);
    expect(text.startsWith(cut)).toBe(true);
  });

  it("cuts one long sentence at a word, with an ellipsis", () => {
    const text = "word ".repeat(200).trim();
    const cut = fitToCard(text);
    expect(cut.length).toBeLessThanOrEqual(CARD_QUOTE_LIMIT);
    expect(cut).toMatch(/word…$/);
    expect(text.startsWith(cut.slice(0, -1))).toBe(true);
  });
});

describe("planParagraphCard", () => {
  const report = { id: "demo", title: "The Demo Report", common_name: "Demo Report (Committee)" };
  const html = `<p id="first-words" data-page="12">The first <em>words</em> of it.</p><p id="long-one">${"A sentence of the long one. ".repeat(40)}</p>`;

  it("names the card by paragraph and by what it prints", () => {
    const card = planParagraphCard(report, html, "first-words")!;
    expect(card.file).toMatch(/^first-words\.[0-9a-f]{8}\.png$/);
    expect(isCardFile(card.file)).toBe(true);
    expect(card.html()).toContain("“The first words of it.”");
    expect(card.html()).toContain("p. 12 · Demo Report");
    expect(planParagraphCard(report, html, "first-words")!.file).toBe(card.file);
    // A report whose cards carry no plate (card-plates.ts) names its cards apart from the same words with one.
    expect(planParagraphCard({ ...report, id: "uk-hillsborough-panel" }, html, "first-words")!.file).not.toBe(card.file);
    // A re-ingest that changes the words names a new card; the old one is never asked for again.
    expect(planParagraphCard(report, html.replace("words</em>", "lines</em>"), "first-words")!.file).not.toBe(card.file);
  });

  it("cuts a long paragraph to one card's worth, at a sentence", () => {
    const card = planParagraphCard(report, html, "long-one")!;
    expect(card.quote.length).toBeLessThanOrEqual(CARD_QUOTE_LIMIT);
    expect(card.quote.endsWith("long one.")).toBe(true);
  });

  it("makes no card for a paragraph that is not there, or an id that is not a slug", () => {
    expect(planParagraphCard(report, html, "absent")).toBeNull();
    expect(planParagraphCard(report, html, "../first-words")).toBeNull();
    expect(planParagraphCard({ title: "No id" }, html, "first-words")).toBeNull();
  });

  it("makes none where pnpm cards already made a curated one", () => {
    const curated = [...CARDS].find((name) => !name.endsWith("/default") && !name.includes("/q-") && !name.startsWith("blog/"))!;
    const [id, paragraph] = curated.split("/");
    expect(planParagraphCard({ id, title: "T" }, `<p id="${paragraph}">Words.</p>`, paragraph)).toBeNull();
  });
});

describe("paragraphCardImage", () => {
  const report = { id: "demo", title: "The Demo Report" };
  const card = (id: string) => planParagraphCard(report, `<p id="${id}">Some words for ${id}.</p>`, id)!;
  const png = async () => SCREENSHOT;

  it("does nothing without a browser or a bucket: the default card stays and the page caches as before", async () => {
    const waits: Promise<unknown>[] = [];
    expect(await paragraphCardImage({ CONTENT: fakeBucket() }, "demo", card("a-one"), (w) => void waits.push(w), png)).toEqual({ pending: false });
    expect(await paragraphCardImage({ BROWSER: {} }, "demo", card("a-one"), (w) => void waits.push(w), png)).toEqual({ pending: false });
    expect(waits).toHaveLength(0);
  });

  it("renders behind the response the first time, and answers with the card after", async () => {
    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const waits: Promise<unknown>[] = [];
    const first = await paragraphCardImage(env, "demo", card("a-two"), (w) => void waits.push(w), png);
    expect(first).toEqual({ pending: true });
    await Promise.all(waits);
    expect([...env.CONTENT.objects.keys()]).toEqual([paragraphCardKey("demo", card("a-two").file)]);

    const second = await paragraphCardImage(env, "demo", card("a-two"), (w) => void waits.push(w), png);
    expect(second).toEqual({ url: paragraphCardUrl("demo", card("a-two").file), pending: false });
    expect(waits).toHaveLength(1);
  });

  it("does not let the page be cached when the bucket does not answer", async () => {
    const env = { CONTENT: { ...fakeBucket(), head: async () => Promise.reject(new Error("R2 is down")) }, BROWSER: {} };
    const waits: Promise<unknown>[] = [];
    expect(await paragraphCardImage(env, "demo", card("a-six"), (w) => void waits.push(w), png)).toEqual({ pending: true });
    expect(waits).toHaveLength(0);
  });

  it("starts one render for a burst of requests", async () => {
    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const waits: Promise<unknown>[] = [];
    let renders = 0;
    const slow = async () => (renders++, SCREENSHOT);
    await paragraphCardImage(env, "demo", card("a-three"), (w) => void waits.push(w), slow);
    await paragraphCardImage(env, "demo", card("a-three"), (w) => void waits.push(w), slow);
    await Promise.all(waits);
    expect(renders).toBe(1);
  });

  it("stores nothing when the browser fails or the words overflow, and tries again only after a minute", async () => {
    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const waits: Promise<unknown>[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = async () => {
      throw new Error("no browser");
    };
    expect(await paragraphCardImage(env, "demo", card("a-four"), (w) => void waits.push(w), failing)).toEqual({ pending: true });
    expect(await paragraphCardImage(env, "demo", card("a-five"), (w) => void waits.push(w), async () => null)).toEqual({ pending: true });
    await Promise.all(waits);
    expect(env.CONTENT.objects.size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);

    // Straight away: still pending, but no second browser.
    expect(await paragraphCardImage(env, "demo", card("a-four"), (w) => void waits.push(w), png)).toEqual({ pending: true });
    expect(waits).toHaveLength(2);

    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await paragraphCardImage(env, "demo", card("a-four"), (w) => void waits.push(w), png);
    await Promise.all(waits);
    expect(env.CONTENT.objects.size).toBe(1);
  });
});

describe("quantise", () => {
  it("gives back a PNG of the same size", () => {
    const out = UPNG.decode(quantise(SCREENSHOT).buffer as ArrayBuffer);
    expect([out.width, out.height]).toEqual([4, 4]);
  });
});

describe("a ?p= link to a paragraph without a curated card", () => {
  const sectionUrl = `http://localhost/reports/${REPORT}/${SECTION}?p=${PARAGRAPH}`;
  const defaultCard = `https://reportsthatmatter.org/assets/cards/${REPORT}/default.png`;

  it("previews with the default card first, and with its own card on the second request", async () => {
    const { store, stub } = fakeCaches();
    vi.stubGlobal("caches", stub);
    const env = { CONTENT: fakeBucket(), BROWSER: {}, CF_VERSION_METADATA: { id: "deploy-1" } };

    const first = await get(sectionUrl, env);
    expect(first.response.status).toBe(200);
    expect(ogImage(await first.response.text())).toBe(defaultCard);
    // Not cached anywhere: a cached copy would go on advertising the default card.
    expect(first.response.headers.get("cache-control")).toBe("no-store");
    await Promise.all(first.waits);
    expect(store.size).toBe(0);

    // The browser drew that paragraph's words in the card template, once.
    expect(browser.launches).toBe(1);
    expect(browser.html[0]).toContain("<blockquote");
    const card = planParagraphCard({ id: REPORT, title: "" }, fragmentOf(SECTION), PARAGRAPH)!;
    expect(browser.html[0]).toContain(card.html().match(/<blockquote[^>]*>([^<]{1,40})/)![1]);

    const second = await get(sectionUrl, env);
    const html = await second.response.text();
    const image = ogImage(html)!;
    expect(image).toMatch(new RegExp(`^https://reportsthatmatter\\.org/assets/cards/${REPORT}/p/${PARAGRAPH}\\.[0-9a-f]{8}\\.png$`));
    expect(html).toContain(`<meta name="twitter:image" content="${image}" />`);
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
    expect(second.response.headers.get("cache-control")).not.toBe("no-store");
    await Promise.all(second.waits);
    expect(store.size).toBe(1);
    expect(browser.launches).toBe(1);

    // And the image is served, as a PNG that can be cached for good.
    const png = await get(`http://localhost${new URL(image).pathname}`, env);
    expect(png.response.status).toBe(200);
    expect(png.response.headers.get("content-type")).toBe("image/png");
    expect(png.response.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await png.response.arrayBuffer()).slice(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
  });

  it("does the same on /full", async () => {
    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const fullUrl = `http://localhost/reports/${REPORT}/full?p=${PARAGRAPH}`;
    const first = await get(fullUrl, env);
    expect(ogImage(await first.response.text())).toBe(defaultCard);
    await Promise.all(first.waits);
    const second = await get(fullUrl, env);
    expect(ogImage(await second.response.text())).toContain(`/assets/cards/${REPORT}/p/${PARAGRAPH}.`);
  });

  it("keeps the default card when the browser will not start", async () => {
    browser.fail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const first = await get(sectionUrl, env);
    expect(first.response.status).toBe(200);
    expect(ogImage(await first.response.text())).toBe(defaultCard);
    await Promise.all(first.waits);
    expect(env.CONTENT.objects.size).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("keeps the default card when the words would run off the card", async () => {
    browser.height = 700;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const first = await get(`${sectionUrl}&x=overflow`, env);
    await Promise.all(first.waits);
    expect(env.CONTENT.objects.size).toBe(0);
    warn.mockRestore();
  });

  it("renders nothing without the browser binding, and nothing for a ?h= link", async () => {
    const without = await get(sectionUrl, { CONTENT: fakeBucket() });
    expect(ogImage(await without.response.text())).toBe(defaultCard);
    expect(without.response.headers.get("cache-control")).not.toBe("no-store");

    const env = { CONTENT: fakeBucket(), BROWSER: {} };
    const named = await get(`${sectionUrl}&h=${encodeURIComponent("a|b|c")}`, env);
    expect(ogImage(await named.response.text())).toBe(defaultCard);
    await Promise.all([...without.waits, ...named.waits]);
    expect(browser.launches).toBe(0);
  });
});

describe("GET /assets/cards/<report>/p/<file>", () => {
  it("is a 404 for a card that was never rendered, a name that is not a card, or no bucket", async () => {
    const env = { CONTENT: fakeBucket() };
    expect((await get(`http://localhost/assets/cards/${REPORT}/p/nothing-here.00000000.png`, env)).response.status).toBe(404);
    expect((await get(`http://localhost/assets/cards/${REPORT}/p/default.png`, env)).response.status).toBe(404);
    expect((await get(`http://localhost/assets/cards/${REPORT}/p/nothing-here.00000000.png`, {})).response.status).toBe(404);
  });
});
