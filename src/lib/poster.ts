/**
 * The scheduled poster's logic (reportsthatmatter-y2t.4): which queue item is
 * due, whether it was already posted, and what to do about it. Pure and
 * network-free: the Bluesky calls sit behind `PosterClient`, implemented in
 * `scripts/post-next.mjs` with @atproto/api and faked in tests/poster.test.ts.
 *
 * The three promises, and where each is kept:
 *
 * - never double-posts: an item with `posted_url` is never selected; at most
 *   one item is posted per UTC day (`posted_at`); and before posting, the
 *   account's recent posts are searched for the item's deep link (or exact
 *   text). A post that went out but whose commit was lost is found there and
 *   its URL written back instead of posting a second time.
 * - not early: a live run before `notBefore` (13:00 UTC by default) posts
 *   nothing, so the several scheduled runs a day and an early manual run
 *   cannot post ahead of the intended hour.
 * - fails loud: every problem throws (the script exits 1, the workflow goes
 *   red and GitHub emails the committer); nothing is swallowed or retried.
 * - dry-run: the default. Live needs `POSTER_LIVE=true` and both credentials.
 *
 * A thread (a queue item with a `thread:` list, docs/poster-threads.md) is one unit under the same promises: it is
 * selected, gated and counted once a day like a single post; all its posts go out in one run, each a reply to the one
 * before; and the account is asked post by post, so a run that stopped part-way is continued by the next run from the
 * first post that is missing, never started again.
 */
import { isBlackout, isThread, postProblems, threadPostId, threadProblems, type QueueItem, type QueueThread } from "./posts";

/** A queue row as the poster sees it: `posted_at` is added by the poster. */
export type PosterItem = QueueItem & { posted_at?: string | null };
/** A thread row: one unit, several posts. */
export type PosterThread = QueueThread;
export type PosterEntry = PosterItem | PosterThread;

/** What the poster reads back from the account's recent posts. */
export type FeedPost = {
  uri: string;
  /** The record's content hash. With `uri` it is what a reply points at, so a thread needs it; a single post does not. */
  cid?: string;
  /** The `https://bsky.app/profile/.../post/...` page for it. */
  url: string;
  text: string;
  /** The `app.bsky.embed.external` uri (link card), if any. */
  embedUri: string | null;
  createdAt: string;
  /** Set on a reply: the uri of the post its thread starts from. Absent or null on an ordinary post. */
  replyRoot?: string | null;
};

/** What a reply points at: the thread's first post and the post directly above. */
export type PostRef = { uri: string; cid: string };
export type ReplyRef = { root: PostRef; parent: PostRef };

export type PosterClient = {
  /**
   * The account's own recent posts, newest first. Reposts and replies to other people are excluded; its replies in
   * its own threads are included, each with `replyRoot`.
   */
  recentPosts(): Promise<FeedPost[]>;
  /** Posts the item with its link card, as a reply when `reply` is given, and returns the new post. */
  publish(item: PosterItem, reply?: ReplyRef): Promise<FeedPost>;
  /** Everything `publish` would refuse the item for (a dead deep link, a missing card), without posting. A thread asks for every post before the first is sent. */
  check?(item: PosterItem): Promise<void>;
};

/** A run that stopped after it had something to record: `partial` is the queue to write back before failing. */
export class PosterInterrupted extends Error {
  constructor(message: string, readonly partial: { queue: PosterEntry[]; changed: boolean }) {
    super(message);
    this.name = "PosterInterrupted";
  }
}

export type Mode = { live: boolean; hasCredentials: boolean; why: string };

/**
 * Live only when POSTER_LIVE is exactly "true" AND both credentials are
 * present. No credentials is never a failure: it is a dry run that makes no
 * network request at all. Asking for live without credentials is a
 * misconfiguration and throws (loudly, once a day, until fixed).
 */
export function decideMode(env: Record<string, string | undefined>): Mode {
  const hasCredentials = Boolean(env.BLUESKY_HANDLE?.trim() && env.BLUESKY_APP_PASSWORD?.trim());
  const wantsLive = (env.POSTER_LIVE ?? "").trim().toLowerCase() === "true";
  if (wantsLive && !hasCredentials) {
    throw new Error(
      "POSTER_LIVE is true but BLUESKY_HANDLE and/or BLUESKY_APP_PASSWORD are not set. " +
        "Add both credentials, or set marketing/poster-live.yaml back to `live: false`."
    );
  }
  if (wantsLive) return { live: true, hasCredentials, why: "POSTER_LIVE=true" };
  if (hasCredentials) {
    return { live: false, hasCredentials, why: "dry run (POSTER_LIVE is not true); credentials are used only to check the account's recent posts, read-only" };
  }
  return { live: false, hasCredentials, why: "dry run (no Bluesky credentials set): no network request is made" };
}

/** The UTC day (YYYY-MM-DD) of a timestamp, whatever offset it was written with; "" if absent or unparseable. */
function utcDay(ts: string | null | undefined): string {
  const t = ts ? Date.parse(ts) : NaN;
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

export type Selection<T extends PosterEntry = PosterEntry> =
  | { kind: "item"; item: T }
  | { kind: "none"; reason: string }
  | { kind: "already-today"; item: T };

/**
 * The next item: the first unposted one in `scheduled` order (queue order
 * breaks ties) whose date has arrived. Past-due items are not skipped, so a
 * missed day is made up one post at a time, never in a burst. At most one
 * item is posted per UTC day. An item still waiting for its hook
 * (`needs_hook`, no `hook`) is skipped, not posted and not a stop: its text
 * is the over-length quote form, which `validateItem` refuses, and one such
 * item must not halt every later post (reportsthatmatter-irro). Once its hook
 * is written it is the oldest due item again and posts next.
 *
 * A thread is one item here: its `posted_url` is set only when every post is out, so it counts for its day once and
 * is never selected again. One that has begun (some posts out, not all: a run failed part-way) is selected before
 * anything else, so it is finished before the next item is posted.
 */
export function selectNext<T extends PosterEntry>(items: readonly T[], today: string): Selection<T> {
  const postedToday = items.find((i) => i.posted_url && utcDay(i.posted_at) === today);
  if (postedToday) return { kind: "already-today", item: postedToday };
  // A kept-clear day (posts.ts isBlackout) posts nothing, not even an item overdue from a missed day before it.
  if (isBlackout(today)) return { kind: "none", reason: `${today} is a kept-clear date: nothing is posted` };

  const begun = items.find((i) => isThread(i) && !i.posted_url && i.scheduled <= today && i.thread.some((p) => p?.posted_url));
  if (begun) return { kind: "item", item: begun };

  const covered = coveredByThread(items);
  const waits = (i: T) => !isThread(i) && (awaitsHook(i) || covered.has(i.id));
  const due = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.posted_url && item.scheduled <= today && !waits(item))
    .sort((a, b) => (a.item.scheduled < b.item.scheduled ? -1 : a.item.scheduled > b.item.scheduled ? 1 : a.index - b.index));
  if (due.length) return { kind: "item", item: due[0].item };

  const skipped = items.filter((i) => !i.posted_url && i.scheduled <= today && waits(i) && !covered.has(i.id)).map((i) => i.id);
  const waiting = items.filter((i) => !i.posted_url && !waits(i)).map((i) => i.scheduled).sort()[0];
  const why = waiting ? `nothing due until ${waiting}` : "the queue is empty or fully posted";
  return { kind: "none", reason: skipped.length ? `${why} (skipped, waiting for a hook: ${skipped.join(", ")})` : why };
}

/**
 * Unposted single items whose card a thread in the queue uses: the thread posts that passage, so the single never does.
 * `pnpm posts` keeps appending the single (it is still a card: true highlight), so it stays in the queue and is skipped
 * here, by both posters, like an item waiting for its hook.
 */
export function coveredByThread(items: readonly PosterEntry[]): Set<string> {
  const cards = new Set(items.filter(isThread).flatMap((t) => t.thread.map((p) => p?.card)));
  return new Set(items.filter((i) => !isThread(i) && !i.posted_url && cards.has(i.card)).map((i) => i.id));
}

/** Queued only to carry a hook (its quote form is over the limit) and none is written yet: not postable (f9we, irro). */
export function awaitsHook(item: Pick<PosterItem, "needs_hook" | "hook">): boolean {
  return item.needs_hook === true && !item.hook?.trim();
}

/** Which of the account's recent posts is this item, if any: same deep link in its card, or the exact same text. */
export function findPosted(item: Pick<PosterItem, "link" | "text">, recent: readonly FeedPost[]): FeedPost | null {
  return recent.find((p) => p.embedUri === item.link || p.text.trim() === item.text.trim()) ?? null;
}

/** Checks everything about an item that would make Bluesky reject it or the post wrong, before any network call. */
export function validateItem(item: PosterItem, siteOrigin: string): void {
  const problems = postProblems(item, siteOrigin);
  if (problems.length) throw new Error(`Queue item ${item.id} is not postable: ${problems.join("; ")}`);
}

/**
 * The same for a thread, and for all of it at once: every post not yet out must pass before the first is sent, so one
 * bad post holds the whole thread rather than cutting it short. `queue` is what its links must not be shared with.
 */
export function validateThread(thread: PosterThread, siteOrigin: string, queue: readonly PosterEntry[] = []): void {
  const problems = threadProblems(thread, siteOrigin, queue);
  if (problems.length) throw new Error(`Queue item ${thread.id} is not postable: ${problems.join("; ")}`);
}

/** A thread's nth post (from 0) as the item the client posts: id `<thread>#<n+1>`. */
export function threadPostItem(thread: PosterThread, n: number): PosterItem {
  const p = thread.thread[n];
  return {
    id: threadPostId(thread, n + 1),
    report: thread.report,
    paragraph: p.paragraph,
    quote: p.quote ?? "",
    text: p.text,
    link: p.link,
    card: p.card,
    scheduled: thread.scheduled,
    posted_url: p.posted_url ?? null,
    posted_at: p.posted_at ?? null,
  };
}

/**
 * Title and description for the link card: the report's title and page from the source line, never any commentary. A
 * multi-volume report's source line names the volume ("— Grenfell Tower Inquiry: Phase 2 Report, Vol. 1, p. 28", s5jm):
 * the volume goes in the description, not the title.
 */
export function cardMeta(item: Pick<PosterItem, "text">): { title: string; description: string } {
  // The source line, not the last line: an affected-community post ends with its context line after it.
  const source = item.text.split("\n").reverse().find((line) => line.trim().startsWith("— "))?.trim() ?? "";
  const m = /^—\s*(.+?),\s*(?:(Vol\.\s*[0-9IVXL]+),\s*)?p\.\s*(\d+)\s*$/.exec(source);
  return m
    ? { title: m[1], description: `${m[2] ? `${m[2]}, page` : "Page"} ${m[3]}. Read the passage in context.` }
    : { title: "Reports that Matter", description: "Read the passage in context." };
}

/** The earliest UTC time of day (HH:MM) a live run may post. Scheduled runs fire after it; a run before it waits. */
export const DEFAULT_NOT_BEFORE = "13:00";

/** True when `now` (UTC) is earlier in its day than `notBefore` ("HH:MM"). A malformed `notBefore` throws. */
export function isTooEarly(now: Date, notBefore: string): boolean {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(notBefore.trim());
  if (!m) throw new Error(`POSTER_NOT_BEFORE must be HH:MM in UTC, got "${notBefore}"`);
  return now.getUTCHours() * 60 + now.getUTCMinutes() < Number(m[1]) * 60 + Number(m[2]);
}

export type Outcome<T extends PosterEntry = PosterEntry> =
  | { outcome: "too-early"; item: T; notBefore: string }
  | { outcome: "nothing-due"; reason: string }
  | { outcome: "already-posted-today"; item: T }
  | { outcome: "dry-run"; item: T; wouldReconcile: FeedPost | null }
  | { outcome: "reconciled"; item: T; post: FeedPost }
  /** For a thread, `post` is its first post, `posts` are the ones this run sent, and `resumedAfter` how many were already out (0: a fresh thread). */
  | { outcome: "posted"; item: T; post: FeedPost; posts?: FeedPost[]; resumedAfter?: number };

export type RunResult<T extends PosterEntry = PosterEntry> = { queue: T[]; changed: boolean } & Outcome<T>;

/**
 * One run of the poster. Never mutates its input: returns the queue to write
 * back (changed only for `posted` and `reconciled`). `client` may be null only
 * for a dry run without credentials.
 */
export async function runPoster<T extends PosterEntry>(params: {
  queue: readonly T[];
  today: string;
  mode: Mode;
  client: PosterClient | null;
  siteOrigin: string;
  now?: () => Date;
  /** Live runs earlier than this UTC time of day (HH:MM) post nothing. Unset: no gate (the script passes DEFAULT_NOT_BEFORE). Dry runs are never gated, so a rehearsal at any hour shows the post. */
  notBefore?: string;
  /** Why the scheduled poster must not post a thread from this report (posts.ts `threadRefusal`, read from the registry), or null. Asked only when a thread is about to be posted. */
  refuseThread?: (report: string) => Promise<string | null> | string | null;
}): Promise<RunResult<T>> {
  const { queue, today, mode, client, siteOrigin } = params;
  const now = params.now ?? (() => new Date());
  const unchanged = { queue: queue.map((i) => ({ ...i })), changed: false };
  const validate = async (entry: T, among: readonly T[]) => {
    if (!isThread(entry)) return validateItem(entry as PosterItem, siteOrigin);
    validateThread(entry, siteOrigin, among);
    const refused = await params.refuseThread?.(entry.report);
    if (refused) throw new Error(`Queue item ${entry.id} is not postable: ${refused}`);
  };

  if (mode.live && !client) throw new Error("Live mode needs a Bluesky client.");

  const picked = selectNext(queue, today);
  if (picked.kind === "none") return { ...unchanged, outcome: "nothing-due", reason: picked.reason };
  if (picked.kind === "already-today") return { ...unchanged, outcome: "already-posted-today", item: picked.item };

  const item = picked.item;
  // With no client (a dry run without credentials) this is the item; otherwise only the item chosen after the account
  // check is validated, so a post already made is recorded even if its queue row would no longer pass.
  if (!client) await validate(item, queue);

  // The schedule fires several times a day (GitHub starts runs late, so one cron is not enough); this keeps any
  // of them from posting before the intended hour, e.g. a run on launch morning before the post is due.
  if (mode.live && params.notBefore && isTooEarly(now(), params.notBefore)) {
    return { ...unchanged, outcome: "too-early", item, notBefore: params.notBefore };
  }

  if (!client) return { ...unchanged, outcome: "dry-run", item, wouldReconcile: null };

  // Idempotency, second layer: ask the account itself (in dry runs too, so a dry run also proves the secrets work).
  // Every queue item found among the account's recent posts counts as posted at that post's time (overlayAccount),
  // so the decision is the same whichever poster makes it: the Worker, which never writes the queue, or a GitHub
  // run whose queue is behind (a lost commit, a missed day, or a queue edit that hid an item from the Worker).
  const recent = await client.recentPosts();
  const overlaid = overlayAccount(queue, recent, now().toISOString());
  const found = overlaid.filter((i, n) => i.posted_url && !queue[n].posted_url);
  // A thread found part-way on the account is recorded too, though it is not yet a posted item.
  const changed = found.length > 0 || JSON.stringify(overlaid) !== JSON.stringify(queue);
  const again = selectNext(overlaid, today);
  const reconciledToday = again.kind === "already-today" && found.some((i) => i.id === again.item.id) ? again.item : null;

  if (!mode.live) {
    if (reconciledToday) return { ...unchanged, outcome: "dry-run", item: reconciledToday, wouldReconcile: recent.find((p) => p.url === reconciledToday.posted_url)! };
    if (again.kind === "item") {
      // A rehearsal of a thread says so if it could not post. `item` is the account's view: its posts already out carry their URLs.
      if (isThread(again.item)) await validate(again.item, overlaid);
      return { ...unchanged, outcome: "dry-run", item: again.item, wouldReconcile: null };
    }
    return { ...unchanged, outcome: "nothing-due", reason: again.kind === "none" ? again.reason : "already posted today" };
  }

  const recorded = { queue: overlaid, changed };
  if (again.kind === "already-today") {
    const post = recent.find((p) => p.url === again.item.posted_url);
    return post ? { ...recorded, outcome: "reconciled", item: again.item, post } : { ...recorded, outcome: "already-posted-today", item: again.item };
  }
  if (again.kind === "none") {
    // Only earlier days' posts were found: recorded; nothing more is due today.
    return { ...recorded, outcome: "nothing-due", reason: again.reason };
  }
  if (isThread(again.item)) {
    const thread = again.item;
    const posts = thread.thread.map((p) => ({ ...p }));
    const withPosts = () => overlaid.map((i) => (i.id === thread.id ? (finishThread({ ...thread, thread: posts }) as PosterEntry as T) : i));
    const before = posts.filter((p) => p?.posted_url).length;
    const sent: FeedPost[] = [];
    let sending = false;
    const ref = (n: number): PostRef => {
      const { uri, cid } = posts[n];
      if (!uri || !cid) throw new Error(`cannot reply to post ${n + 1}: its record (uri and cid) is neither among the account's recent posts nor in the queue`);
      return { uri, cid };
    };
    try {
      await validate(again.item, overlaid);
      const todo = posts.map((_, n) => n).slice(before);
      for (const n of todo) await client.check?.(threadPostItem(thread, n));
      sending = true;
      for (const n of todo) {
        const post = await client.publish(threadPostItem(thread, n), n ? { root: ref(0), parent: ref(n - 1) } : undefined);
        posts[n] = { ...posts[n], posted_url: post.url, posted_at: post.createdAt || now().toISOString(), uri: post.uri, ...(post.cid ? { cid: post.cid } : {}) };
        sent.push(post);
      }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      const out = before + sent.length;
      const message = !out
        ? why
        : sending
          ? `Thread ${thread.id} stopped after post ${out} of ${posts.length}: ${why}. The ${out} already out are not posted again: the next run continues from post ${out + 1}.`
          : `Thread ${thread.id} has ${out} of ${posts.length} posts out and was not continued (nothing was sent): ${why}`;
      throw new PosterInterrupted(message, { queue: withPosts(), changed: changed || sent.length > 0 });
    }
    const next = withPosts();
    const done = next.find((i) => i.id === thread.id)!;
    const first: FeedPost = { uri: posts[0].uri ?? "", cid: posts[0].cid ?? undefined, url: posts[0].posted_url!, text: posts[0].text, embedUri: posts[0].link, createdAt: posts[0].posted_at ?? "" };
    return { queue: next, changed: true, outcome: "posted", item: done, post: first, posts: sent, resumedAfter: before };
  }
  validateItem(again.item as PosterItem, siteOrigin);
  const post = await client.publish(again.item as PosterItem);
  const next = overlaid.map((i) => (i.id === again.item.id ? { ...i, posted_url: post.url, posted_at: post.createdAt || now().toISOString() } : i));
  return { queue: next, changed: true, outcome: "posted", item: next.find((i) => i.id === again.item.id)!, post };
}

/**
 * The queue as the account says it is: every unposted item found among the account's recent posts gets that post's
 * `posted_url` and `posted_at`. The Worker poster (workers/poster/) cannot write the queue back, and the GitHub run
 * that records its posts may be hours or days late, so the Worker decides from this view: an item it posted
 * yesterday is not selected again, and today's post counts as today's. Never mutates its input.
 *
 * A single post is looked for among the account's ordinary posts only, as before threads (a reply is never one). A
 * thread is looked for post by post: its first among the ordinary posts, each later one among the replies to that
 * first post. Whatever is found is recorded on the post, with the record (`uri`, `cid`) a later reply needs; the
 * thread itself counts as posted only when all of it is found.
 */
export function overlayAccount<T extends PosterEntry>(queue: readonly T[], recent: readonly FeedPost[], fallbackTime = new Date().toISOString()): T[] {
  const ordinary = recent.filter((p) => !p.replyRoot);
  // A post on the account belongs to one queue entry. Threads are placed first, and never on a post a single item
  // already records; a single item is then looked for only among the posts no thread has.
  const singles = new Set(queue.filter((i) => !isThread(i) && i.posted_url).map((i) => i.posted_url));
  const threads = new Map((queue as readonly PosterEntry[]).filter(isThread).map((t) => [t.id, overlayThread(t, recent.filter((p) => !singles.has(p.url)), fallbackTime)]));
  const inThreads = new Set([...threads.values()].flatMap((t) => t.thread.map((p) => p?.posted_url)));
  const free = ordinary.filter((p) => !inThreads.has(p.url));
  return queue.map((i) => {
    if (isThread(i)) return threads.get(i.id) as PosterEntry as T;
    if (i.posted_url) return { ...i };
    const p = findPosted(i as PosterItem, free);
    // A post with no readable time counts as now: the safe direction (it holds back today's post, never doubles one).
    return p ? { ...i, posted_url: p.url, posted_at: p.createdAt || fallbackTime } : { ...i };
  });
}

function overlayThread(thread: PosterThread, recent: readonly FeedPost[], fallbackTime: string): PosterThread {
  // A malformed thread is left as it is: validation names what is wrong with it.
  if (thread.posted_url || thread.thread.some((p) => !p || typeof p !== "object")) return { ...thread };
  const posts = thread.thread.map((p) => ({ ...p }));
  // A thread is never posted before its day, so an older post that happens to carry the same link or text is not its first post.
  const ordinary = recent.filter((p) => !p.replyRoot && !(utcDay(p.createdAt) && utcDay(p.createdAt) < thread.scheduled));
  let rootUri: string | null = null;
  posts.forEach((p, n) => {
    const found = p.posted_url
      ? (recent.find((r) => r.url === p.posted_url) ?? null) // already recorded: only its record is read, for the reply
      : n === 0
        ? findPosted(p, ordinary)
        : rootUri
          ? findPosted(p, recent.filter((r) => r.replyRoot === rootUri))
          : null;
    if (found) {
      p.posted_at = (p.posted_url && p.posted_at) || found.createdAt || fallbackTime;
      p.posted_url = found.url;
      p.uri = found.uri;
      if (found.cid) p.cid = found.cid;
    }
    if (n === 0) rootUri = p.uri ?? null;
  });
  return finishThread({ ...thread, thread: posts });
}

/** A thread with every post out is a posted item: its `posted_url` is its first post's, its `posted_at` its last post's (the day it counts for). */
function finishThread(thread: PosterThread): PosterThread {
  if (thread.posted_url || !thread.thread.length || !thread.thread.every((p) => p.posted_url)) return thread;
  const times = thread.thread.map((p) => p.posted_at ?? "").sort();
  return { ...thread, posted_url: thread.thread[0].posted_url, posted_at: times[times.length - 1] || null };
}

/** Where the one on/off switch lives, read by both posters: the workflow from its checkout, the Worker from GitHub. */
export const SWITCH_PATH = "marketing/poster-live.yaml";

/**
 * Parses the switch file. Live only for `live: true` exactly; anything else, including a file that will not parse,
 * is off (the caller fails loudly on a fetch error rather than reading that as off, so a GitHub outage is visible).
 */
export function readSwitch(yamlText: string): boolean {
  const m = /^live:\s*(\S+)\s*(#.*)?$/m.exec(yamlText);
  return m?.[1] === "true";
}
