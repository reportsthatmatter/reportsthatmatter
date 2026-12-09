/**
 * `pnpm posts export` (reportsthatmatter-y2y8.17): the unposted queue as text a person can post by hand on X and
 * LinkedIn, each cut to that platform's limit, with its card image. There is no X or LinkedIn poster; this only
 * reads `marketing/queue.yaml` and writes local files. Pure here; the files are written by scripts/posts-export.mjs.
 */
import { graphemeLength, isThread, threadPostId, type QueueEntry, type QueueItem } from "../../src/lib/posts";
import { awaitsHook, coveredByThread } from "../../src/lib/poster";

export type Platform = "x" | "linkedin";

/**
 * X: 280, counted the way X counts (twitter-text v3): an address is 23 whatever its length, an emoji 2, a character
 * outside X's light ranges (Latin, general punctuation such as “ ” and —) 2, everything else 1. LinkedIn: 3000
 * characters for a post, counted here as graphemes with addresses in full.
 */
export const PLATFORM_LIMITS: Record<Platform, number> = { x: 280, linkedin: 3000 };
export const X_URL_WEIGHT = 23;
const X_LIGHT_RANGES: readonly [number, number][] = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
];
const URL = /https?:\/\/\S+/g;
const EMOJI = /\p{Extended_Pictographic}/u;

function xWeight(text: string): number {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let n = 0;
  for (const { segment } of segmenter.segment(text.normalize("NFC"))) {
    if (EMOJI.test(segment)) n += 2;
    else for (const ch of segment) n += X_LIGHT_RANGES.some(([a, b]) => ch.codePointAt(0)! >= a && ch.codePointAt(0)! <= b) ? 1 : 2;
  }
  return n;
}

/** The length a platform counts against its limit. */
export function platformLength(text: string, platform: Platform): number {
  if (platform === "linkedin") return graphemeLength(text);
  const urls = text.match(URL) ?? [];
  return xWeight(text.replace(URL, "")) + urls.length * X_URL_WEIGHT;
}

/** The queue's deep link with `src=bsky` swapped for the platform, so analytics can tell the channels apart. */
export function platformLink(link: string, platform: Platform): string {
  return link.replace(/([?&])src=bsky(?=&|$)/, `$1src=${platform}`);
}

/** The opening block cut at a word with "…", longest first; a quotation keeps its closing mark. */
function shorterOpenings(block: string): string[] {
  const quoted = /^“[\s\S]*”$/.test(block);
  const inner = quoted ? block.slice(1, -1) : block;
  const words = inner.split(/(\s+)/);
  const forms: string[] = [];
  for (let k = words.length - 2; k >= 1; k -= 2) {
    const kept = words.slice(0, k).join("").replace(/[\s,;:–—-]+$/, "");
    if (kept) forms.push(quoted ? `“${kept} …”` : `${kept} …`);
  }
  return forms;
}

/** How a post was brought under the limit: not at all, by leaving out the source line, or by also shortening the opening. */
export type Fit = "whole" | "no-source-line" | "shortened";
export type Fitted = { text: string; length: number; limit: number; fit: Fit; fits: boolean };

const isSourceLine = (block: string) => block.startsWith("— ");

/**
 * The post for one platform: the queue text, a blank line, then the platform's link. Over the limit, first the source
 * line (`— Name, p. N`) is left out, since the card image shows the report and page; then the opening block (the hook,
 * or the quote) is cut at a word with "…". Hooks end on their fact, so dropping whole sentences would lose it; that is
 * why the source line goes first. A context line and the link always stay whole.
 */
export function fitPost(queueText: string, link: string, platform: Platform): Fitted {
  const limit = PLATFORM_LIMITS[platform];
  const build = (blocks: string[]) => [...blocks, platformLink(link, platform)].join("\n\n");
  const blocks = queueText.trim().split(/\n{2,}/);
  const attempt = (bs: string[], fit: Fit) => {
    const text = build(bs);
    const length = platformLength(text, platform);
    return { text, length, limit, fit, fits: length <= limit };
  };
  const whole = attempt(blocks, "whole");
  if (whole.fits) return whole;
  const rest = blocks.slice(1).filter((b) => !isSourceLine(b));
  if (rest.length < blocks.length - 1) {
    const noSource = attempt([blocks[0], ...rest], "no-source-line");
    if (noSource.fits) return noSource;
  }
  for (const opening of shorterOpenings(blocks[0])) {
    const shortened = attempt([opening, ...rest], "shortened");
    if (shortened.fits) return shortened;
  }
  return whole;
}

export type ExportRow = {
  seq: number;
  folder: string;
  id: string;
  report: string;
  scheduled: string;
  /** For a thread's post: the thread's id and this post's place in it (from 1) of how many. */
  thread: { id: string; part: number; of: number } | null;
  card: string;
  quote: string;
  x: Fitted;
  linkedin: Fitted;
};

export type Skipped = { id: string; reason: string };

/**
 * Every unposted post in the queue, in posting order (by `scheduled`, ties in queue order; a thread's posts together
 * and in their own order), as the X and LinkedIn text. Left out, as the posters leave them out: anything posted (a
 * thread's posts already out included), an item still waiting for its hook, a single whose card a thread posts.
 */
export function exportRows(queue: readonly QueueEntry[]): { rows: ExportRow[]; skipped: Skipped[] } {
  const covered = coveredByThread(queue);
  const skipped: Skipped[] = [];
  const posts: { post: QueueItem; thread: ExportRow["thread"] }[] = [];
  const order = queue
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => !entry.posted_url)
    .sort((a, b) => (a.entry.scheduled < b.entry.scheduled ? -1 : a.entry.scheduled > b.entry.scheduled ? 1 : a.index - b.index));
  for (const { entry } of order) {
    if (isThread(entry)) {
      entry.thread.forEach((p, n) => {
        if (p.posted_url) return;
        const post: QueueItem = { id: threadPostId(entry, n + 1), report: entry.report, paragraph: p.paragraph, quote: p.quote ?? "", text: p.text, link: p.link, card: p.card, scheduled: entry.scheduled, posted_url: null };
        posts.push({ post, thread: { id: entry.id, part: n + 1, of: entry.thread.length } });
      });
    } else if (awaitsHook(entry)) skipped.push({ id: entry.id, reason: "waiting for its hook (needs_hook)" });
    else if (covered.has(entry.id)) skipped.push({ id: entry.id, reason: "its card is posted by a thread" });
    else posts.push({ post: entry, thread: null });
  }
  const rows = posts.map(({ post, thread }, i) => {
    const seq = i + 1;
    const folder = `${String(seq).padStart(3, "0")}-${post.scheduled}-${post.report}${thread ? `-part${thread.part}` : ""}`;
    return { seq, folder, id: post.id, report: post.report, scheduled: post.scheduled, thread, card: post.card, quote: post.quote, x: fitPost(post.text, post.link, "x"), linkedin: fitPost(post.text, post.link, "linkedin") };
  });
  return { rows, skipped };
}

export const CSV_COLUMNS = ["seq", "folder", "scheduled", "report", "id", "thread", "thread_part", "card", "x_text", "x_length", "x_fit", "linkedin_text", "linkedin_length", "linkedin_fit", "quote"] as const;

const csvCell = (v: string | number) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/** RFC 4180: one row per post, fields with commas, quotes or line breaks quoted; `card` is the copy in the post's folder. */
export function toCsv(rows: readonly ExportRow[]): string {
  const lines = rows.map((r) =>
    [r.seq, r.folder, r.scheduled, r.report, r.id, r.thread?.id ?? "", r.thread ? `${r.thread.part}/${r.thread.of}` : "", `${r.folder}/card.png`, r.x.text, r.x.length, r.x.fit, r.linkedin.text, r.linkedin.length, r.linkedin.fit, r.quote]
      .map(csvCell)
      .join(",")
  );
  return [CSV_COLUMNS.join(","), ...lines].join("\r\n") + "\r\n";
}
