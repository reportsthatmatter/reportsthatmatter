/**
 * Threads in the scheduled poster (reportsthatmatter-y2y8.16, docs/poster-threads.md): a queue item with a `thread:`
 * list goes out as one unit, each post a reply to the one before with its own card; a run that stops part-way is
 * continued, never repeated; and a single post is treated exactly as before (tests/poster.test.ts and
 * tests/poster-worker.test.ts are unchanged and still pass; the cases here are the ones a thread could disturb).
 *
 * Three layers, the same as the single-post tests: the decisions against an in-memory account, the script
 * (scripts/post-next.mjs) against a local stand-in for the PDS, and the Worker (workers/poster/run.ts) with the real
 * Bluesky adapter against that stand-in. POSTER_SHOW=1 prints the script runs.
 */
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { promisify } from "node:util";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";
import { buildQueue, graphemeLength, queuePosts, reportPolicies, threadProblems, threadRefusal, threadViolations, isThread, type QueueEntry, type QueueItem, type ThreadPost } from "../src/lib/posts";
import { linkFacets } from "../src/lib/bluesky-client";
import { PosterInterrupted, overlayAccount, runPoster, selectNext, type FeedPost, type Mode, type PosterClient, type PosterEntry, type PosterItem, type PosterThread, type ReplyRef } from "../src/lib/poster";
import { describe as describeOutcome, runWorkerPoster, type PosterEnv } from "../workers/poster/run";

const root = join(import.meta.dirname, "..");
const ORIGIN = "https://reportsthatmatter.org";
const REPORT = "us-lehman-examiner";
/** Five real card files of one report, so the script and the Worker read real images. */
const CARDS = ["q-9d42ec2b", "q-f329dfde", "q-d82eb4df", "q-ec158ce7", "q-db7cd6c9"].map((c) => `assets/cards/${REPORT}/${c}.png`);

/** A thread post in the shape the drafted threads have: a hook, the source line, and on the last post the report's address. */
function post(n: number, of: number, extra: Partial<ThreadPost> = {}): ThreadPost {
  const last = n === of;
  return {
    paragraph: `para-${n}`,
    quote: `the words on card ${n}`,
    text: `Step ${n} of the story: what happened next, told by someone who was in the room.\n\n— The Demo Report, p. ${n * 10}${last ? `\n\n${ORIGIN}/reports/${REPORT}` : ""}`,
    link: `${ORIGIN}/reports/${REPORT}?p=para-${n}&src=bsky&thread=demo`,
    card: CARDS[(n - 1) % CARDS.length],
    posted_url: null,
    ...extra,
  };
}

function thread(id: string, scheduled: string, count = 5, extra: Partial<PosterThread> = {}): PosterThread {
  return { id, report: REPORT, scheduled, posted_url: null, thread: Array.from({ length: count }, (_, n) => post(n + 1, count)), ...extra };
}

function item(id: string, scheduled: string, extra: Partial<PosterItem> = {}): PosterItem {
  return {
    id,
    report: "demo",
    paragraph: id,
    quote: `quote ${id}`,
    text: `“quote ${id}”\n\n— The Demo Report, p. 7`,
    link: `${ORIGIN}/reports/demo?p=${id}&src=bsky`,
    card: "assets/cards/jack-smith-vol1/default.png",
    scheduled,
    posted_url: null,
    ...extra,
  };
}

const LIVE: Mode = { live: true, hasCredentials: true, why: "" };
const DRY: Mode = { live: false, hasCredentials: false, why: "" };
const DRY_WITH_CREDS: Mode = { live: false, hasCredentials: true, why: "" };

/** A fake account that remembers: what is published shows up in its feed, replies included, as on Bluesky. */
function account(opts: { failAt?: number; refuse?: (i: PosterItem) => string | null } = {}) {
  const posts: (FeedPost & { reply?: ReplyRef; id: string })[] = [];
  const checked: string[] = [];
  let failAt = opts.failAt ?? 0;
  let clock = Date.parse("2026-10-14T13:47:00.000Z");
  const client: PosterClient = {
    async recentPosts() {
      return [...posts].reverse();
    },
    async check(i) {
      checked.push(i.id);
      const why = opts.refuse?.(i);
      if (why) throw new Error(why);
    },
    async publish(i, reply) {
      if (posts.length + 1 === failAt) {
        failAt = 0; // fails once: the next run gets through
        throw new Error("Bluesky answered HTTP 502");
      }
      const n = posts.length + 1;
      clock += 1000;
      const made = { id: i.id, uri: `at://did:plc:x/app.bsky.feed.post/${n}`, cid: `cid-${n}`, url: `https://bsky.app/profile/h/post/${n}`, text: i.text, embedUri: i.link, createdAt: new Date(clock).toISOString(), replyRoot: reply?.root.uri ?? null, reply };
      posts.push(made);
      return made;
    },
  };
  return { client, posts, checked, at: (iso: string) => void (clock = Date.parse(iso)) };
}

const asThread = (e: PosterEntry | undefined) => e as PosterThread;

describe("a five-post thread is one queue item, posted in one run", () => {
  it("posts all five in order, each a reply to the one before, with the first post as the root", async () => {
    const a = account();
    const queue: PosterEntry[] = [thread("t", "2026-10-14"), item("next", "2026-10-15")];
    const r = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });

    expect(r.outcome).toBe("posted");
    expect(a.posts.map((p) => p.id)).toEqual(["t#1", "t#2", "t#3", "t#4", "t#5"]);
    expect(a.posts[0].reply).toBeUndefined();
    for (let n = 1; n < 5; n++) {
      expect(a.posts[n].reply, `post ${n + 1}`).toEqual({
        root: { uri: a.posts[0].uri, cid: a.posts[0].cid },
        parent: { uri: a.posts[n - 1].uri, cid: a.posts[n - 1].cid },
      });
    }
  });

  it("gives every post its own text, link and card", async () => {
    const a = account();
    const t = thread("t", "2026-10-14");
    const published: PosterItem[] = [];
    const client: PosterClient = { ...a.client, publish: async (i, reply) => (published.push(i), a.client.publish(i, reply)) };
    await runPoster({ queue: [t], today: "2026-10-14", mode: LIVE, client, siteOrigin: ORIGIN });
    expect(published.map((p) => p.text)).toEqual(t.thread.map((p) => p.text));
    expect(published.map((p) => p.link)).toEqual(t.thread.map((p) => p.link));
    expect(published.map((p) => p.card)).toEqual(CARDS);
    expect(new Set(published.map((p) => p.link)).size).toBe(5);
  });

  it("records each post (URL, time, uri, cid), and the thread itself only once all five are out", async () => {
    const a = account();
    const queue: PosterEntry[] = [thread("t", "2026-10-14"), item("next", "2026-10-15")];
    const before = JSON.stringify(queue);
    const r = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    const t = asThread(r.queue[0]);
    expect(r.changed).toBe(true);
    expect(t.thread.map((p) => p.posted_url)).toEqual(a.posts.map((p) => p.url));
    expect(t.thread.map((p) => p.uri)).toEqual(a.posts.map((p) => p.uri));
    expect(t.thread.map((p) => p.cid)).toEqual(a.posts.map((p) => p.cid));
    expect(t.posted_url).toBe(a.posts[0].url);
    expect(t.posted_at).toBe(a.posts[4].createdAt);
    expect(r.queue[1].posted_url).toBeNull();
    expect(JSON.stringify(queue), "input not mutated").toBe(before);
    if (r.outcome === "posted") expect(r).toMatchObject({ post: { url: a.posts[0].url }, resumedAfter: 0, posts: { length: 5 } });
  });

  it("is the day's one unit: a second run that day posts nothing, and the next item goes the day after", async () => {
    const a = account();
    const first = await runPoster({ queue: [thread("t", "2026-10-14"), item("next", "2026-10-14")] as PosterEntry[], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    const second = await runPoster({ queue: first.queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(second.outcome).toBe("already-posted-today");
    expect(a.posts).toHaveLength(5);
    a.at("2026-10-15T13:47:00.000Z");
    const third = await runPoster({ queue: second.queue, today: "2026-10-15", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(third).toMatchObject({ outcome: "posted", item: { id: "next" } });
    expect(a.posts).toHaveLength(6);
    expect(a.posts[5].reply).toBeUndefined();
  });

  it("obeys the same gates as a single post: not before the hour, not on a kept-clear day, not before its date", async () => {
    const a = account();
    const queue = [thread("t", "2026-10-24")];
    const early = await runPoster({ queue, today: "2026-10-24", mode: LIVE, client: a.client, siteOrigin: ORIGIN, notBefore: "13:00", now: () => new Date("2026-10-24T12:50:00Z") });
    expect(early.outcome).toBe("too-early");
    expect(selectNext(queue, "2026-10-21")).toEqual({ kind: "none", reason: "nothing due until 2026-10-24" });
    expect(await runPoster({ queue, today: "2026-10-21", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).toMatchObject({ outcome: "nothing-due" });
    expect(selectNext([thread("late", "2026-10-22")], "2026-10-23")).toMatchObject({ kind: "none", reason: expect.stringMatching(/kept-clear/) });
    expect(a.posts).toHaveLength(0);
  });

  it("a dry run posts nothing and changes nothing, with or without credentials", async () => {
    const a = account();
    const queue = [thread("t", "2026-10-14")];
    const offline = await runPoster({ queue, today: "2026-10-14", mode: DRY, client: null, siteOrigin: ORIGIN });
    const online = await runPoster({ queue, today: "2026-10-14", mode: DRY_WITH_CREDS, client: a.client, siteOrigin: ORIGIN });
    for (const r of [offline, online]) expect(r).toMatchObject({ outcome: "dry-run", changed: false, item: { id: "t" } });
    expect(a.posts).toHaveLength(0);
    expect(describeOutcome(online)).toBe("dry run: would post t (a thread of 5)");
  });
});

describe("a failure part-way through a thread, and the run after it", () => {
  it("post 3 fails: the run throws, posts 1 and 2 stay recorded, nothing after 3 is tried", async () => {
    const a = account({ failAt: 3 });
    const err = await runPoster({ queue: [thread("t", "2026-10-14")], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch((e) => e);
    expect(err).toBeInstanceOf(PosterInterrupted);
    expect(err.message).toMatch(/Thread t stopped after post 2 of 5: Bluesky answered HTTP 502.*continues from post 3/);
    expect(a.posts.map((p) => p.id)).toEqual(["t#1", "t#2"]);
    const t = asThread(err.partial.queue[0]);
    expect(err.partial.changed).toBe(true);
    expect(t.thread.map((p) => Boolean(p.posted_url))).toEqual([true, true, false, false, false]);
    expect(t.posted_url, "an unfinished thread is not a posted item").toBeNull();
  });

  it("the Worker's retry (no queue written back) reads the account and posts 3, 4 and 5 only, replying to the posts already there", async () => {
    const a = account({ failAt: 3 });
    const queue = [thread("t", "2026-10-14"), item("next", "2026-10-15")] as PosterEntry[];
    await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch(() => null);
    // 14:17: the same queue as before, because the Worker cannot write it.
    const retry = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });

    expect(retry).toMatchObject({ outcome: "posted", resumedAfter: 2, posts: { length: 3 } });
    expect(a.posts.map((p) => p.id), "five posts, none twice").toEqual(["t#1", "t#2", "t#3", "t#4", "t#5"]);
    expect(a.posts[2].reply).toEqual({ root: { uri: a.posts[0].uri, cid: a.posts[0].cid }, parent: { uri: a.posts[1].uri, cid: a.posts[1].cid } });
    expect(a.posts[4].reply).toEqual({ root: { uri: a.posts[0].uri, cid: a.posts[0].cid }, parent: { uri: a.posts[3].uri, cid: a.posts[3].cid } });
    expect(asThread(retry.queue[0]).posted_url).toBe(a.posts[0].url);
    expect(describeOutcome(retry)).toContain("posts 3 to 5 (continuing a thread that stopped after post 2)");

    // 14:47, and the late GitHub run: nothing more.
    const again = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(again.outcome).toBe("reconciled");
    expect(a.posts).toHaveLength(5);
  });

  it("the backup run with the partial queue written back continues the same way, even if the feed no longer shows the first posts", async () => {
    const a = account({ failAt: 3 });
    const err = await runPoster({ queue: [thread("t", "2026-10-14")], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch((e) => e);
    const written = err.partial.queue as PosterEntry[];
    const [first, second] = a.posts;
    // The queue alone carries what a reply needs (uri and cid), so an account whose feed has moved on is still enough.
    const blind: PosterClient = { ...a.client, recentPosts: async () => [] };
    const r = await runPoster({ queue: written, today: "2026-10-14", mode: LIVE, client: blind, siteOrigin: ORIGIN });
    expect(r).toMatchObject({ outcome: "posted", resumedAfter: 2 });
    expect(a.posts.map((p) => p.id)).toEqual(["t#1", "t#2", "t#3", "t#4", "t#5"]);
    expect(a.posts[2].reply).toEqual({ root: { uri: first.uri, cid: first.cid }, parent: { uri: second.uri, cid: second.cid } });
  });

  it("every run fails that day: the thread is finished the next day, before anything else, and that is the day's unit", async () => {
    const a = account({ failAt: 3 });
    // "older" was waiting for its hook when the thread began; the hook is written overnight, which makes it the oldest due item.
    const start = [item("older", "2026-10-13", { needs_hook: true }), thread("t", "2026-10-14"), item("next", "2026-10-15")] as PosterEntry[];
    await runPoster({ queue: start, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch(() => null);
    const queue = [{ ...start[0], hook: "A hook." }, start[1], start[2]] as PosterEntry[];

    a.at("2026-10-15T13:47:00.000Z");
    const next = await runPoster({ queue, today: "2026-10-15", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(next).toMatchObject({ outcome: "posted", item: { id: "t" }, resumedAfter: 2 });
    expect(a.posts.map((p) => p.id)).toEqual(["t#1", "t#2", "t#3", "t#4", "t#5"]);
    const later = await runPoster({ queue, today: "2026-10-15", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(later.outcome).toBe("reconciled");
    expect(a.posts).toHaveLength(5);
    a.at("2026-10-16T13:47:00.000Z");
    expect(await runPoster({ queue, today: "2026-10-16", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).toMatchObject({ outcome: "posted", item: { id: "older" } });
  });

  it("a thread that stopped is not continued on a kept-clear day", async () => {
    const a = account({ failAt: 3 });
    a.at("2026-10-22T13:47:00.000Z");
    const queue = [thread("t", "2026-10-22")];
    await runPoster({ queue, today: "2026-10-22", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch(() => null);
    expect(await runPoster({ queue, today: "2026-10-23", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).toMatchObject({ outcome: "nothing-due" });
    expect(a.posts).toHaveLength(2);
    expect(await runPoster({ queue, today: "2026-10-24", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).toMatchObject({ outcome: "posted", resumedAfter: 2 });
  });

  it("a failed feed read stops a continuing run before anything is posted (no blind post)", async () => {
    const a = account({ failAt: 3 });
    const queue = [thread("t", "2026-10-14")];
    await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch(() => null);
    const down: PosterClient = { ...a.client, recentPosts: async () => Promise.reject(new Error("feed unavailable")) };
    await expect(runPoster({ queue, today: "2026-10-14", mode: LIVE, client: down, siteOrigin: ORIGIN })).rejects.toThrow("feed unavailable");
    expect(a.posts).toHaveLength(2);
  });

  it("a post missing from the middle (2 deleted on the account, or 3 recorded without 2) is refused, not patched", async () => {
    const a = account();
    const queue = [thread("t", "2026-10-14")];
    await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    const holed: PosterClient = { ...a.client, recentPosts: async () => [...a.posts].reverse().filter((p) => p.id !== "t#2") };
    const err = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: holed, siteOrigin: ORIGIN }).catch((e) => e);
    expect(err.message).toMatch(/Thread t has 4 of 5 posts out and was not continued \(nothing was sent\): .*post 3: recorded as posted but post 2 is not/);
    expect(a.posts).toHaveLength(5);

    const t = thread("t", "2026-10-14");
    t.thread[0] = { ...t.thread[0], posted_url: "https://bsky.app/profile/h/post/1", uri: "at://did:plc:x/app.bsky.feed.post/1", cid: "c1" };
    t.thread[2] = { ...t.thread[2], posted_url: "https://bsky.app/profile/h/post/3", uri: "at://did:plc:x/app.bsky.feed.post/3", cid: "c3" };
    const b = account();
    await expect(runPoster({ queue: [t], today: "2026-10-14", mode: LIVE, client: b.client, siteOrigin: ORIGIN })).rejects.toThrow(/post 3: recorded as posted but post 2 is not/);
    expect(b.posts).toHaveLength(0);
  });

  it("the late GitHub run after the Worker posted the thread records all five posts and posts nothing", async () => {
    const a = account();
    const queue = [thread("t", "2026-10-14"), item("next", "2026-10-15")] as PosterEntry[];
    await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    // GitHub's run at 17:30, on the queue as committed (nothing written back yet), with the workflow's 15:00 gate.
    const late = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN, notBefore: "15:00", now: () => new Date("2026-10-14T17:30:00Z") });
    expect(late.outcome).toBe("reconciled");
    expect(late.changed).toBe(true);
    expect(a.posts).toHaveLength(5);
    const t = asThread(late.queue[0]);
    expect(t.thread.map((p) => p.posted_url)).toEqual(a.posts.map((p) => p.url));
    expect(t.thread.map((p) => p.posted_at)).toEqual(a.posts.map((p) => p.createdAt));
    expect(t).toMatchObject({ posted_url: a.posts[0].url, posted_at: a.posts[4].createdAt });
  });

  it("a dry run on a thread that stopped shows which posts are out, and sends and writes nothing", async () => {
    const a = account({ failAt: 3 });
    const queue = [thread("t", "2026-10-14")];
    await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN }).catch(() => null);
    const dry = await runPoster({ queue, today: "2026-10-14", mode: DRY_WITH_CREDS, client: a.client, siteOrigin: ORIGIN });
    expect(dry).toMatchObject({ outcome: "dry-run", changed: false });
    if (dry.outcome === "dry-run") expect(asThread(dry.item).thread.map((p) => Boolean(p.posted_url))).toEqual([true, true, false, false, false]);
    expect(a.posts).toHaveLength(2);
  });
});

describe("every post must pass before the first is sent", () => {
  it("one over-long post holds the whole thread", async () => {
    const a = account();
    const t = thread("t", "2026-10-14");
    t.thread[3] = { ...t.thread[3], text: "x".repeat(301) };
    await expect(runPoster({ queue: [t], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).rejects.toThrow(/Queue item t is not postable: post 4: text is 301 graphemes/);
    expect(a.posts).toHaveLength(0);
    await expect(runPoster({ queue: [t], today: "2026-10-14", mode: DRY, client: null, siteOrigin: ORIGIN })).rejects.toThrow(/post 4/);
  });

  it("one post the client refuses (a dead deep link, a missing card) holds the whole thread, and every post is asked first", async () => {
    const a = account({ refuse: (i) => (i.id === "t#5" ? "Deep link for t#5 does not open on paragraph para-5" : null) });
    await expect(runPoster({ queue: [thread("t", "2026-10-14")], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).rejects.toThrow("Deep link for t#5");
    expect(a.checked).toEqual(["t#1", "t#2", "t#3", "t#4", "t#5"]);
    expect(a.posts).toHaveLength(0);
  });

  it("refuses a thread whose link is also another queue item's: the account check tells posts apart by link", () => {
    const t = thread("t", "2026-10-14");
    const single = item("single", "2026-09-01", { link: t.thread[1].link, posted_url: "https://bsky.app/profile/h/post/old" });
    expect(threadProblems(t, ORIGIN, [single, t])).toEqual([expect.stringMatching(/^post 2: its link is also another queue item's/)]);
    expect(threadProblems(t, ORIGIN, [t])).toEqual([]);
  });

  it("refuses a thread of one, a repeated link or text, an off-site or untagged link, a missing card", () => {
    expect(threadProblems(thread("t", "2026-10-14", 1), ORIGIN)).toEqual(["a thread needs at least 2 posts, this has 1"]);
    const t = thread("t", "2026-10-14", 3);
    t.thread[1] = { ...t.thread[1], link: t.thread[0].link, card: "" };
    t.thread[2] = { ...t.thread[2], text: t.thread[0].text, link: "https://example.org/x" };
    expect(threadProblems(t, ORIGIN)).toEqual([
      "post 2: no card image",
      "post 2: same link as an earlier post in the thread",
      "post 3: link is not on https://reportsthatmatter.org: https://example.org/x",
      "post 3: link has no src=bsky",
      "post 3: same text as an earlier post in the thread",
    ]);
  });

  it("refuses a thread from a report whose threads a person posts (affected-community, news-day-only), in both posters", async () => {
    const policies = reportPolicies(parse(readFileSync(join(root, "reports/registry.yaml"), "utf8")));
    expect(threadRefusal(REPORT, policies)).toBeNull();
    expect(threadRefusal("uk-grenfell-tower-inquiry", policies)).toMatch(/affected-community report: its threads are posted by a person/);
    expect(threadRefusal("jack-smith-vol1", policies)).toMatch(/news days/);
    expect(threadRefusal("no-such-report", policies)).toMatch(/not in reports\/registry.yaml/);

    const a = account();
    const t = thread("t", "2026-10-14", 5, { report: "uk-grenfell-tower-inquiry" });
    const refuseThread = (report: string) => threadRefusal(report, policies);
    await expect(runPoster({ queue: [t], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN, refuseThread })).rejects.toThrow(/Queue item t is not postable: uk-grenfell-tower-inquiry is an affected-community report/);
    expect(a.posts).toHaveLength(0);
  });

  it("the drafted threads' shape fits: a last post that ends on the report's address is counted in full and its address is made a link", () => {
    const last = thread("t", "2026-10-14").thread[4];
    expect(graphemeLength(last.text)).toBeLessThanOrEqual(300);
    const facets = linkFacets(last.text);
    expect(facets).toHaveLength(1);
    expect(facets[0].features[0]).toMatchObject({ $type: "app.bsky.richtext.facet#link", uri: `${ORIGIN}/reports/${REPORT}` });
    // No address written out, no facet: a single post is sent exactly as it was before.
    expect(linkFacets("“The U.S. report said so.”\n\n— The Demo Report, p. 7")).toEqual([]);
    expect(linkFacets(item("a", "2026-10-14").text)).toEqual([]);
  });
});

describe("a post on the account belongs to one queue entry", () => {
  const posted = (n: number, text: string, link: string, createdAt: string): FeedPost => ({ uri: `at://did:plc:x/app.bsky.feed.post/s${n}`, cid: `s${n}`, url: `https://bsky.app/profile/h/post/s${n}`, text, embedUri: link, createdAt });

  it("a single post made before a thread's day is never taken for the thread's first post, even with the same words", async () => {
    // The single went out on 1 October; the thread, dated 20 November, opens with the same hook under its own link.
    const t = thread("t", "2026-11-20");
    const single = item("single", "2026-10-01", { text: t.thread[0].text, posted_url: "https://bsky.app/profile/h/post/s1", posted_at: "2026-10-01T13:47:00Z" });
    const old = posted(1, single.text, single.link, "2026-10-01T13:47:00Z");
    const a = account();
    const client: PosterClient = { ...a.client, recentPosts: async () => [...(await a.client.recentPosts()), old] };
    const queue = [single, item("due", "2026-10-14"), t] as PosterEntry[];
    // Even with the single unrecorded (the Worker's view), the thread is not begun.
    expect(asThread(overlayAccount([item("single", "2026-10-01", { text: t.thread[0].text }), t] as PosterEntry[], [old])[1]).thread[0].posted_url).toBeNull();

    const r = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client, siteOrigin: ORIGIN });
    expect(r).toMatchObject({ outcome: "posted", item: { id: "due" } });
    expect(asThread(r.queue[2]).thread.every((p) => !p.posted_url)).toBe(true);
    // And the check says so before it is ever merged: the same words as another item.
    expect(threadProblems(t, ORIGIN, queue)).toEqual([expect.stringMatching(/^post 1: its text is also another queue item's/)]);
  });

  it("a thread dated ahead that cannot post does not hold up the items due before it", async () => {
    const t = thread("t", "2026-11-20");
    t.thread[1] = { ...t.thread[1], text: "x".repeat(301) };
    const a = account();
    const r = await runPoster({ queue: [item("due", "2026-10-14"), t] as PosterEntry[], today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(r).toMatchObject({ outcome: "posted", item: { id: "due" } });
  });

  it("a thread's first post is not taken for an unposted single item with the same words or link", () => {
    const t = thread("t", "2026-10-14", 2);
    const root = posted(1, t.thread[0].text, t.thread[0].link, "2026-10-14T13:47:01Z");
    const twin = item("twin", "2026-10-20", { text: t.thread[0].text });
    const [single, seen] = overlayAccount([twin, t] as PosterEntry[], [root]);
    expect(single.posted_url).toBeNull();
    expect(asThread(seen).thread[0].posted_url).toBe(root.url);
  });

  it("a malformed thread (an empty post, no date) fails with a message, not a crash, and only once it is due", async () => {
    const broken = { ...thread("t", "2026-11-20"), thread: [post(1, 3), null, post(3, 3)] } as unknown as PosterThread;
    const a = account();
    const queue = [item("due", "2026-10-14"), broken] as PosterEntry[];
    expect(await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).toMatchObject({ outcome: "posted", item: { id: "due" } });
    await expect(runPoster({ queue: [broken], today: "2026-11-20", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).rejects.toThrow(/Queue item t is not postable: post 2: not a post/);
    expect(threadViolations([{ ...thread("u", ""), scheduled: undefined } as unknown as PosterThread], { siteOrigin: ORIGIN, policies: new Map([[REPORT, { affected: false, newsDayOnly: false }]]) })).toEqual(["u: scheduled is not a date: undefined"]);
  });
});

describe("a single whose card a thread uses", () => {
  it("is never posted, by either poster, and does not take the thread's day", async () => {
    const t = thread("t", "2026-10-15", 2);
    const twin = item("twin", "2026-10-14", { card: t.thread[0].card });
    const queue = [twin, t, item("other", "2026-10-16")] as PosterEntry[];
    expect(selectNext(queue, "2026-10-14")).toEqual({ kind: "none", reason: "nothing due until 2026-10-15" });
    const a = account();
    a.at("2026-10-15T13:47:00.000Z");
    expect(await runPoster({ queue, today: "2026-10-15", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).toMatchObject({ outcome: "posted", item: { id: "t" } });
    a.at("2026-10-16T13:47:00.000Z");
    const next = await runPoster({ queue: (await runPoster({ queue, today: "2026-10-15", mode: LIVE, client: a.client, siteOrigin: ORIGIN })).queue, today: "2026-10-16", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(next).toMatchObject({ outcome: "posted", item: { id: "other" } });
    expect(a.posts.map((p) => p.id)).toEqual(["t#1", "t#2", "other"]);
    const policies = new Map([[REPORT, { affected: false, newsDayOnly: false }]]);
    expect(threadViolations([{ ...twin, scheduled: "2026-10-15" } as QueueItem, t], { siteOrigin: ORIGIN, policies })).toEqual([]);
  });
});

describe("single posts are unchanged beside a thread", () => {
  it("the record sent for a single post has exactly the fields it had before threads: text, langs, embed", async () => {
    const pds = await startPds();
    try {
      const { connectBluesky } = await import("../src/lib/bluesky-client");
      const client = await connectBluesky({ service: pds.base, handle: "rtm.test", password: "p", readCard: async () => new Uint8Array([137, 80, 78, 71]) });
      const single = item("a", "2026-10-14");
      await client.publish(single);
      const { createdAt, ...record } = pds.creates[0].record;
      expect(createdAt).toMatch(/^\d{4}-/);
      // toEqual is exact about keys: no `reply`, no `facets`, nothing else new.
      expect(record).toEqual({
        $type: "app.bsky.feed.post",
        text: single.text,
        langs: ["en"],
        embed: { $type: "app.bsky.embed.external", external: { uri: single.link, title: "The Demo Report", description: "Page 7. Read the passage in context.", thumb: record.embed.external.thumb } },
      });
      expect(Object.keys(record.embed.external.thumb).sort()).toEqual(["$type", "mimeType", "ref", "size"]);
    } finally {
      pds.close();
    }
  });

  it("a reply on the account never counts as a single item, even with the same link", () => {
    const single = item("single", "2026-10-14");
    const reply: FeedPost = { uri: "at://did:plc:x/app.bsky.feed.post/9", url: "https://bsky.app/profile/h/post/9", text: single.text, embedUri: single.link, createdAt: "2026-10-14T13:47:00Z", replyRoot: "at://did:plc:x/app.bsky.feed.post/1" };
    expect(overlayAccount([single], [reply])[0].posted_url).toBeNull();
    expect(overlayAccount([single], [{ ...reply, replyRoot: null }])[0].posted_url).toBe(reply.url);
  });

  it("a thread's later post is looked for only among the replies to its own first post", () => {
    const t = thread("t", "2026-10-14", 2);
    const rootPost: FeedPost = { uri: "at://did:plc:x/app.bsky.feed.post/1", cid: "c1", url: "https://bsky.app/profile/h/post/1", text: t.thread[0].text, embedUri: t.thread[0].link, createdAt: "2026-10-14T13:47:01Z" };
    const stray: FeedPost = { uri: "at://did:plc:x/app.bsky.feed.post/8", cid: "c8", url: "https://bsky.app/profile/h/post/8", text: t.thread[1].text, embedUri: t.thread[1].link, createdAt: "2026-10-01T13:47:00Z", replyRoot: "at://did:plc:x/app.bsky.feed.post/7" };
    const [seen] = overlayAccount([t], [stray, rootPost]);
    expect(seen.thread.map((p) => p.posted_url)).toEqual([rootPost.url, null]);
    expect(seen.posted_url).toBeNull();
  });

  it("a queue of single posts and a finished thread selects and posts as a queue of single posts does", async () => {
    const a = account();
    const done = thread("t", "2026-10-13", 2, { posted_url: "https://bsky.app/profile/h/post/a", posted_at: "2026-10-13T13:47:02Z" });
    done.thread = done.thread.map((p, n) => ({ ...p, posted_url: `https://bsky.app/profile/h/post/${"ab"[n]}`, posted_at: "2026-10-13T13:47:02Z" }));
    const queue = [done, item("a", "2026-10-14"), item("b", "2026-10-15")] as PosterEntry[];
    const r = await runPoster({ queue, today: "2026-10-14", mode: LIVE, client: a.client, siteOrigin: ORIGIN });
    expect(r).toMatchObject({ outcome: "posted", item: { id: "a" } });
    expect(a.posts).toHaveLength(1);
    expect(a.posts[0].reply).toBeUndefined();
    expect(r.queue[0]).toEqual(done);
  });
});

describe("the queue schema: pnpm posts and the checks", () => {
  const resolved = [] as Parameters<typeof buildQueue>[0]["resolved"];

  it("pnpm posts carries a thread through untouched: never stale, dropped or re-dated, and written last", () => {
    const t = thread("t", "2026-10-20");
    const existing: QueueEntry[] = [item("posted", "2026-10-01", { posted_url: "u" }) as QueueItem, t, item("gone", "2026-10-14") as QueueItem];
    const plain = buildQueue({ resolved, existing, today: "2026-10-10", reportOrder: [] });
    expect(plain.staleUnposted).toEqual(["gone"]);
    expect(plain.queue.map((i) => i.id)).toEqual(["posted", "gone", "t"]);
    expect(plain.queue[2]).toEqual(t);
    const dropped = buildQueue({ resolved, existing, today: "2026-10-10", reportOrder: [], dropStale: true, restartFrom: "2026-11-01" });
    expect(dropped.queue.map((i) => i.id)).toEqual(["posted", "t"]);
    expect(dropped.queue[1]).toEqual(t);
  });

  it("nothing is dated onto a thread's day: new excerpts and --start go round it, and a thread far ahead leaves no gap", () => {
    const fresh = (id: string) => ({ id, report: "demo", paragraph: id, quote: "q", text: `t ${id}`, link: `${ORIGIN}/reports/demo?p=${id}&src=bsky`, card: "c", cardIsDefault: false, page: 1 });
    const a = item("a", "2026-10-14") as QueueItem;
    const existing: QueueEntry[] = [a, thread("t", "2026-10-16"), thread("anniversary", "2027-03-01")];
    const resolved = [{ ...a, cardIsDefault: false, page: 7 }, fresh("n1"), fresh("n2")];
    const { queue } = buildQueue({ resolved, existing, today: "2026-10-10", reportOrder: ["demo"] });
    expect(queue.map((i) => [i.id, i.scheduled])).toEqual([["a", "2026-10-14"], ["n1", "2026-10-15"], ["n2", "2026-10-17"], ["t", "2026-10-16"], ["anniversary", "2027-03-01"]]);
    const restarted = buildQueue({ resolved, existing: queue, today: "2026-10-10", reportOrder: ["demo"], restartFrom: "2026-10-15" });
    expect(restarted.queue.map((i) => [i.id, i.scheduled])).toEqual([["a", "2026-10-15"], ["n1", "2026-10-17"], ["n2", "2026-10-18"], ["t", "2026-10-16"], ["anniversary", "2027-03-01"]]);
  });

  it("queuePosts lists a thread post by post, for anything that reads the queue's links and cards", () => {
    const rows = queuePosts([item("a", "2026-10-14") as QueueItem, thread("t", "2026-10-20", 2)]);
    expect(rows.map((r) => r.id)).toEqual(["a", "t#1", "t#2"]);
    expect(rows[2]).toMatchObject({ report: REPORT, paragraph: "para-2", scheduled: "2026-10-20", card: CARDS[1], posted_url: null });
  });

  it("pnpm posts --check fails a thread that cannot post: wrong report, missing card, moved paragraph, a shared day", () => {
    const policies = reportPolicies(parse(readFileSync(join(root, "reports/registry.yaml"), "utf8")));
    const ctx = { siteOrigin: ORIGIN, policies, cardExists: (p: string) => existsSync(join(root, p)), hasParagraph: (_r: string, p: string) => p !== "para-3" };
    const good = thread("good", "2026-10-20");
    expect(threadViolations([good], { ...ctx, hasParagraph: () => true })).toEqual([]);
    const bad = thread("bad", "2026-10-21", 3, { report: "uk-grenfell-tower-inquiry" });
    bad.thread[1] = { ...bad.thread[1], card: "assets/cards/nowhere.png" };
    expect(threadViolations([bad, item("same-day", "2026-10-21") as QueueItem], ctx)).toEqual([
      expect.stringMatching(/^bad: uk-grenfell-tower-inquiry is an affected-community report/),
      "bad: post 2: card image missing: assets/cards/nowhere.png",
      "bad: post 3: paragraph para-3 is not in uk-grenfell-tower-inquiry (moved by a re-ingest?)",
      expect.stringMatching(/^bad: shares 2026-10-21 with same-day/),
    ]);
    // A finished thread already happened: nothing about it fails the check.
    expect(threadViolations([{ ...bad, posted_url: "u" }], ctx)).toEqual([]);
  });

  it("the committed queue's threads, if any, pass every check that needs no build", () => {
    const queue = (parse(readFileSync(join(root, "marketing/queue.yaml"), "utf8")).items ?? []) as QueueEntry[];
    const policies = reportPolicies(parse(readFileSync(join(root, "reports/registry.yaml"), "utf8")));
    expect(threadViolations(queue, { siteOrigin: ORIGIN, policies, cardExists: (p) => existsSync(join(root, p)) })).toEqual([]);
    for (const t of queue.filter(isThread)) expect(t.thread.length, t.id).toBeGreaterThanOrEqual(2);
  });
});

describe("a thread's own link", () => {
  // threadProblems asks for a link no other queue item has; `&thread=<name>` after `src=bsky` is the suggested way.
  it("with &thread=<name> added, a queued passage's link still opens on its paragraph and previews with its card", async () => {
    const { app } = await import("../src/index");
    const queue = (parse(readFileSync(join(root, "marketing/queue.yaml"), "utf8")).items ?? []) as QueueEntry[];
    const single = queuePosts(queue).find((i) => !i.posted_url && /\/q-[0-9a-f]+\.png$/.test(i.card))!;
    const own = `${single.link}&thread=demo`;
    expect(threadProblems({ ...thread("t", "2027-06-01", 2), thread: [{ ...post(1, 2), link: own }, post(2, 2)] }, ORIGIN, queue)).toEqual([]);
    let url = own.replace(ORIGIN, "http://localhost");
    let html = "";
    for (let hop = 0; hop < 3 && !html; hop++) {
      const res = await app.request(url);
      if (res.status >= 300 && res.status < 400) url = new URL(res.headers.get("location")!, url).toString();
      else html = await res.text();
    }
    expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/${single.card}" />`);
    expect(html).toContain(`id="${single.paragraph}"`);
  });
});

// ---------- a stand-in for the PDS that remembers, as Bluesky does ----------

const DID = "did:plc:fakeaccount";
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const fakeCid = (n: number) => `bafyreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquv${B32[Math.floor(n / 32) % 32]}${B32[n % 32]}u`;

type Pds = { base: string; server: Server; records: { rkey: string; cid: string; record: any }[]; creates: any[]; uploads: number; failCreateAt: number; close(): void };

/** Login, feed, blob upload and createRecord. What is created shows up in the feed, newest first, replies included. */
async function startPds(opts: { failCreateAt?: number } = {}): Promise<Pds> {
  const pds: Pds = { base: "", server: null as any, records: [], creates: [], uploads: 0, failCreateAt: opts.failCreateAt ?? 0, close: () => pds.server.close() };
  pds.server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const path = (req.url ?? "").split("?")[0];
      const send = (o: unknown, status = 200) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(o));
      };
      if (path.endsWith("createSession")) return send({ accessJwt: "a", refreshJwt: "r", handle: "rtm.test", did: DID, active: true });
      if (path.endsWith("getAuthorFeed")) {
        const filter = new URL(req.url!, "http://x").searchParams.get("filter");
        const feed = [...pds.records]
          .reverse()
          .filter((r) => filter !== "posts_no_replies" || !r.record.reply)
          .map((r) => ({
            post: {
              uri: `at://${DID}/app.bsky.feed.post/${r.rkey}`,
              cid: r.cid,
              author: { did: DID, handle: "rtm.test" },
              indexedAt: r.record.createdAt,
              record: r.record,
              embed: { $type: "app.bsky.embed.external#view", external: { uri: r.record.embed.external.uri, title: "t", description: "d" } },
            },
          }));
        return send({ feed });
      }
      if (path.endsWith("uploadBlob")) {
        pds.uploads++;
        return send({ blob: { $type: "blob", ref: { $link: "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku" }, mimeType: "image/png", size: raw.length } });
      }
      if (path.endsWith("createRecord")) {
        const body = JSON.parse(raw.toString());
        pds.creates.push(body);
        if (pds.creates.length === pds.failCreateAt) return send({ error: "InvalidRequest", message: "the stand-in refused this record" }, 400);
        const n = pds.records.length + 1;
        pds.records.push({ rkey: `3kthread${n}`, cid: fakeCid(n), record: body.record });
        return send({ uri: `at://${DID}/app.bsky.feed.post/3kthread${n}`, cid: fakeCid(n) });
      }
      send({ error: "NotFound" }, 404);
    });
  });
  await new Promise<void>((r) => pds.server.listen(0, "127.0.0.1", r));
  pds.base = `http://127.0.0.1:${(pds.server.address() as any).port}`;
  return pds;
}

const refOfRecord = (pds: Pds, n: number) => ({ uri: `at://${DID}/app.bsky.feed.post/${pds.records[n].rkey}`, cid: pds.records[n].cid });

const LIVE_RUN_MS = 25_000;
describe("scripts/post-next.mjs: a five-post thread against a local fake PDS", { timeout: 4 * LIVE_RUN_MS }, () => {
  async function run(queuePath: string, env: Record<string, string>) {
    let status = 0;
    let out = "";
    try {
      const r = await promisify(execFile)("node_modules/.bin/tsx", ["scripts/post-next.mjs"], {
        cwd: root,
        timeout: LIVE_RUN_MS,
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", POSTER_QUEUE: queuePath, POSTER_TODAY: "2026-10-14", POSTER_NOT_BEFORE: "00:00", BLUESKY_HANDLE: "rtm.test", BLUESKY_APP_PASSWORD: "app-pass", ...env },
      });
      out = r.stdout;
    } catch (e: any) {
      status = e.code ?? 1;
      out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    }
    if (process.env.POSTER_SHOW) console.log(`$ pnpm post-next   # ${Object.entries(env).filter(([k]) => k !== "POSTER_SERVICE").map(([k, v]) => `${k}=${v}`).join(" ")}\n${out}`);
    return { status, out, after: parse(readFileSync(queuePath, "utf8")).items as PosterEntry[] };
  }
  const queueFile = (queue: PosterEntry[]) => {
    const path = join(mkdtempSync(join(tmpdir(), "poster-thread-")), "queue.yaml");
    writeFileSync(path, stringify({ items: queue }));
    return path;
  };

  it("dry run, then live: five records, each with its card and link, chained by reply, the last with its address linked; all written back", async () => {
    const pds = await startPds();
    try {
      const t = thread("lehman-repo-105", "2026-10-14");
      const path = queueFile([t, item("next", "2026-10-15")]);

      const dry = await run(path, { POSTER_SERVICE: pds.base });
      expect(dry.status).toBe(0);
      expect(dry.out).toContain("DRY RUN: would post lehman-repo-105");
      expect(dry.out).toContain("--- 5/5 ---");
      expect(pds.creates).toHaveLength(0);
      expect(dry.after).toEqual([t, item("next", "2026-10-15")]);

      const live = await run(path, { POSTER_SERVICE: pds.base, POSTER_LIVE: "true" });
      expect(live.out).toContain("Posted lehman-repo-105: https://bsky.app/profile/rtm.test/post/3kthread1");
      expect(live.status).toBe(0);
      expect(pds.creates).toHaveLength(5);
      expect(pds.uploads).toBe(5);
      pds.creates.forEach((c, n) => {
        expect(c.record.text).toBe(t.thread[n].text);
        expect(c.record.embed).toMatchObject({ $type: "app.bsky.embed.external", external: { uri: t.thread[n].link, title: "The Demo Report", description: `Page ${(n + 1) * 10}. Read the passage in context.` } });
        expect(c.record.embed.external.thumb.ref.$link).toBeTruthy();
        expect(c.record.reply).toEqual(n ? { root: refOfRecord(pds, 0), parent: refOfRecord(pds, n - 1) } : undefined);
        expect(c.record.facets?.length ?? 0).toBe(n === 4 ? 1 : 0);
      });
      const written = live.after[0] as PosterThread;
      expect(written.thread.map((p) => p.posted_url)).toEqual([1, 2, 3, 4, 5].map((n) => `https://bsky.app/profile/rtm.test/post/3kthread${n}`));
      expect(written.thread.map((p) => p.cid)).toEqual([1, 2, 3, 4, 5].map(fakeCid));
      expect(written.posted_url).toBe("https://bsky.app/profile/rtm.test/post/3kthread1");
      expect(written.posted_at).toMatch(/^\d{4}-/);
      expect(live.after[1].posted_url).toBeNull();

      // A second live run: the thread is done, and nothing is sent.
      const again = await run(path, { POSTER_SERVICE: pds.base, POSTER_LIVE: "true", POSTER_TODAY: String(written.posted_at).slice(0, 10) }); // the day the child stamped, not this process's clock
      expect(again.status).toBe(0);
      expect(pds.creates).toHaveLength(5);
    } finally {
      pds.close();
    }
  });

  it("the third record is refused: exit 1 with posts 1 and 2 written back; the next run sends 3, 4 and 5 as replies and nothing twice", async () => {
    const pds = await startPds({ failCreateAt: 3 });
    try {
      const t = thread("lehman-repo-105", "2026-10-14");
      const path = queueFile([t]);

      const failed = await run(path, { POSTER_SERVICE: pds.base, POSTER_LIVE: "true" });
      expect(failed.status).toBe(1);
      expect(failed.out).toMatch(/POSTER FAILED: Thread lehman-repo-105 stopped after post 2 of 5/);
      expect(pds.records).toHaveLength(2);
      const partial = failed.after[0] as PosterThread;
      expect(partial.thread.map((p) => Boolean(p.posted_url))).toEqual([true, true, false, false, false]);
      expect(partial.posted_url).toBeNull();

      const resumed = await run(path, { POSTER_SERVICE: pds.base, POSTER_LIVE: "true" });
      expect(resumed.out).toContain("Continued a thread that had stopped after post 2");
      expect(resumed.status).toBe(0);
      expect(pds.records.map((r) => r.record.text), "five on the account, in order, none twice").toEqual(t.thread.map((p) => p.text));
      expect(pds.records[2].record.reply).toEqual({ root: refOfRecord(pds, 0), parent: refOfRecord(pds, 1) });
      expect(pds.records[4].record.reply).toEqual({ root: refOfRecord(pds, 0), parent: refOfRecord(pds, 3) });
      expect((resumed.after[0] as PosterThread).posted_url).toBe("https://bsky.app/profile/rtm.test/post/3kthread1");
    } finally {
      pds.close();
    }
  });

  it("the Worker posted two and died; the backup run on the untouched queue finds them in the feed and continues", async () => {
    const pds = await startPds({ failCreateAt: 3 });
    try {
      const t = thread("lehman-repo-105", "2026-10-14");
      await run(queueFile([t]), { POSTER_SERVICE: pds.base, POSTER_LIVE: "true" }); // stands in for the Worker: its queue file is thrown away
      expect(pds.records).toHaveLength(2);
      const path = queueFile([t]);
      const backup = await run(path, { POSTER_SERVICE: pds.base, POSTER_LIVE: "true", POSTER_NOT_BEFORE: "15:00", POSTER_NOW: "2026-10-14T17:30:00Z" });
      expect(backup.status).toBe(0);
      expect(pds.records.map((r) => r.record.text)).toEqual(t.thread.map((p) => p.text));
      expect(pds.records[2].record.reply).toEqual({ root: refOfRecord(pds, 0), parent: refOfRecord(pds, 1) });

      // And with the queue check failed (POSTER_RECORD_ONLY) it records what is there and never continues.
      const pds2 = await startPds({ failCreateAt: 3 });
      try {
        await run(queueFile([t]), { POSTER_SERVICE: pds2.base, POSTER_LIVE: "true" });
        const recordOnly = queueFile([t]);
        const r = await run(recordOnly, { POSTER_SERVICE: pds2.base, POSTER_LIVE: "true", POSTER_RECORD_ONLY: "1" });
        expect(r.status).toBe(1);
        expect(r.out).toContain("queue check failed");
        expect(pds2.records).toHaveLength(2);
        expect((r.after[0] as PosterThread).thread.map((p) => Boolean(p.posted_url))).toEqual([true, true, false, false, false]);
      } finally {
        pds2.close();
      }
    } finally {
      pds.close();
    }
  });
});

describe("the Worker (workers/poster/run.ts) with the real Bluesky adapter against the fake PDS", { timeout: 30_000 }, () => {
  // The adapter stamps posts with the real clock, so the runs below happen "today". Pin today to an ordinary
  // October day: on the real date these tests went red from 18 December, a kept-clear date that posts nothing
  // (posts.ts BLACKOUT, reportsthatmatter-smgs). Only Date is faked; the fake PDS still needs real timers.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-20T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const RAW = "https://raw.example/repo/main";
  // The adapter stamps posts with the system clock, so the clock is pinned to the queue's October dates: on a real
  // date in a kept-clear stretch (18 Dec to 2 Jan) the poster rightly posts nothing and these failed (smgs).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-10-14T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  function world(queue: PosterEntry[], pds: Pds, opts: { deadParagraph?: string } = {}) {
    const fetched: string[] = [];
    const fetchFn = (async (input: RequestInfo | URL) => {
      const url = String(input).replace(/\?t=\d+$/, "");
      fetched.push(url);
      if (url === `${RAW}/marketing/poster-live.yaml`) return new Response("live: true\n");
      if (url === `${RAW}/marketing/queue.yaml`) return new Response(stringify({ items: queue }));
      if (url === `${RAW}/reports/registry.yaml`) return new Response(readFileSync(join(root, "reports/registry.yaml"), "utf8"));
      if (url.startsWith(`${RAW}/assets/cards/`)) return new Response(new Uint8Array(readFileSync(join(root, url.slice(RAW.length + 1)))));
      if (url.startsWith(`${ORIGIN}/reports/`)) {
        const p = new URL(url).searchParams.get("p")!;
        return new Response(`<html><p id="${p === opts.deadParagraph ? "somewhere-else" : p}">text</p></html>`);
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const env: PosterEnv = { BLUESKY_HANDLE: "rtm.test", BLUESKY_APP_PASSWORD: "app-pass", REPO_RAW_BASE: RAW, POSTER_SERVICE: pds.base };
    const log: string[] = [];
    const at = (iso: string) => runWorkerPoster({ env, now: new Date(iso), fetch: fetchFn, log: (l) => log.push(l) });
    return { at, log, fetched };
  }

  it("13:47 posts the thread of five; 14:17 and 14:47 find it and post nothing", async () => {
    const pds = await startPds();
    try {
      const today = new Date().toISOString().slice(0, 10); // the adapter stamps posts with the real clock
      const w = world([thread("t", "2026-10-14"), item("next", "2026-10-15")], pds);
      const first = await w.at(`${today}T13:47:00Z`);
      expect(first).toMatchObject({ outcome: "posted", resumedAfter: 0 });
      expect(w.log[0]).toBe("posted t: a thread of 5: https://bsky.app/profile/rtm.test/post/3kthread1");
      expect(pds.records).toHaveLength(5);
      expect(pds.records[4].record.reply).toEqual({ root: refOfRecord(pds, 0), parent: refOfRecord(pds, 3) });
      // The registry was read once, the five deep links and five cards once each, before the first post.
      expect(w.fetched.filter((u) => u.endsWith("registry.yaml"))).toHaveLength(1);
      expect(w.fetched.filter((u) => u.startsWith(`${ORIGIN}/reports/`))).toHaveLength(5);
      expect(w.fetched.filter((u) => u.includes("/assets/cards/"))).toHaveLength(5);
      for (const u of w.fetched.filter((u) => u.startsWith(`${ORIGIN}/reports/`))) expect(u).not.toContain("src=bsky");

      for (const time of ["14:17", "14:47"]) expect((await w.at(`${today}T${time}:00Z`)).outcome).toBe("reconciled");
      expect(pds.records).toHaveLength(5);
    } finally {
      pds.close();
    }
  });

  it("13:47 dies at the third record; 14:17 continues from the account alone", async () => {
    const pds = await startPds({ failCreateAt: 3 });
    try {
      const today = new Date().toISOString().slice(0, 10);
      const t = thread("t", "2026-10-14");
      const w = world([t], pds);
      await expect(w.at(`${today}T13:47:00Z`)).rejects.toThrow(/Thread t stopped after post 2 of 5/);
      expect(pds.records).toHaveLength(2);
      const retry = await w.at(`${today}T14:17:00Z`);
      expect(retry).toMatchObject({ outcome: "posted", resumedAfter: 2 });
      expect(pds.records.map((r) => r.record.text)).toEqual(t.thread.map((p) => p.text));
      expect(pds.records[2].record.reply).toEqual({ root: refOfRecord(pds, 0), parent: refOfRecord(pds, 1) });
    } finally {
      pds.close();
    }
  });

  it("one deep link that no longer opens on its paragraph holds the whole thread: nothing is uploaded or posted", async () => {
    const pds = await startPds();
    try {
      const today = new Date().toISOString().slice(0, 10);
      const w = world([thread("t", "2026-10-14")], pds, { deadParagraph: "para-4" });
      await expect(w.at(`${today}T13:47:00Z`)).rejects.toThrow(/Deep link for t#4 does not open on paragraph para-4/);
      expect(pds.creates).toHaveLength(0);
      expect(pds.uploads).toBe(0);
    } finally {
      pds.close();
    }
  });
});
