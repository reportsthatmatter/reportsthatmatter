Delete this file before merging.

# Review: thread support in the scheduled poster (brief 24)

Branch `poster-threads`, from `origin/main` at `654b7d8a`. Covers bead **reportsthatmatter-y2y8.16** (poster threads); no Beads state was changed. Nothing was merged, deployed or posted; `marketing/queue.yaml` and `marketing/poster-live.yaml` are untouched; the stuck Grenfell item is as it was.

## Look at first

1. [`docs/poster-threads.md`](docs/poster-threads.md): the schema, how to queue a thread, what a run does, the decisions and the known limits. Ten minutes; it is the whole design.
2. `runPoster`, `selectNext` and `overlayAccount` in [`src/lib/poster.ts`](src/lib/poster.ts): the thread branch, and the rule that a post on the account belongs to one queue entry.
3. [`tests/poster-thread.test.ts`](tests/poster-thread.test.ts): 41 tests, listed below.

## What was built

- **A thread is one queue item** with a `thread:` list of posts (`ThreadPost`, `QueueThread` in `src/lib/posts.ts`). Its own `posted_url` is set only when every post is out.
- **Reply chaining**: post 1 is an ordinary post; each later one carries `reply: { root: post 1, parent: the post before }` (`uri` and `cid`). Refs come from the account's feed, and the workflow also stores them per post.
- **A card per post**: each post keeps the single post's link card. An address written out in the text (the drafted threads end on the report's address) is sent with a link facet.
- **Resume without double posting**: the account is read with its self-replies (`posts_and_author_threads`) and matched post by post. A run that stopped after post 2 is continued from post 3 by the next run, Worker or workflow; the workflow writes the partial result back before exiting 1.
- **The backup Action**: workflow file unchanged. It records the Worker's thread, continues one that stopped (after 15:00 UTC), or posts it whole if the Worker posted nothing; in record-only mode it records and never continues.
- **Checks before the first post**: every post must pass (length, link, card, the Worker's live deep-link check), and the report must be one the poster may thread. `pnpm posts --check` checks the same plus the card files and paragraph ids.
- **`pnpm posts`** carries a thread through untouched and dates nothing else onto its day.

## How to run it

```bash
pnpm bootstrap
pnpm vitest run tests/poster-thread.test.ts tests/poster.test.ts tests/poster-worker.test.ts
POSTER_SHOW=1 pnpm vitest run tests/poster-thread.test.ts -t "fake PDS"   # prints the runs below
RTM_REPORT_DIRS=$HOME/src/reportsthatmatter VERIFY_SHARED=1 ./scripts/verify.sh
```

`RTM_REPORT_DIRS` is needed only because this worktree does not sit beside the report repos; without it verify fails on "report repo does not exist", with or without this branch.

## Evidence

### verify.sh

Passed on the final code: exit 0, 652 checks, "All checks passed." (run with the two variables above, 5 December 2026). Its lines for this change:

```
Typecheck
  ✓ tsc --noEmit
Unit tests
  ✓ Tests  1604 passed
...
All checks passed.
```

### The thread tests (all pass; the two existing poster test files are unchanged and pass: 109 tests in the three files)

```
 ✓ tests/poster-thread.test.ts > a five-post thread is one queue item, posted in one run > posts all five in order, each a reply to the one before, with the first post as the root
 ✓ tests/poster-thread.test.ts > a five-post thread is one queue item, posted in one run > gives every post its own text, link and card
 ✓ tests/poster-thread.test.ts > a five-post thread is one queue item, posted in one run > records each post (URL, time, uri, cid), and the thread itself only once all five are out
 ✓ tests/poster-thread.test.ts > a five-post thread is one queue item, posted in one run > is the day's one unit: a second run that day posts nothing, and the next item goes the day after
 ✓ tests/poster-thread.test.ts > a five-post thread is one queue item, posted in one run > obeys the same gates as a single post: not before the hour, not on a kept-clear day, not before its date
 ✓ tests/poster-thread.test.ts > a five-post thread is one queue item, posted in one run > a dry run posts nothing and changes nothing, with or without credentials
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > post 3 fails: the run throws, posts 1 and 2 stay recorded, nothing after 3 is tried
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > the Worker's retry (no queue written back) reads the account and posts 3, 4 and 5 only, replying to the posts already there
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > the backup run with the partial queue written back continues the same way, even if the feed no longer shows the first posts
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > every run fails that day: the thread is finished the next day, before anything else, and that is the day's unit
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > a thread that stopped is not continued on a kept-clear day
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > a failed feed read stops a continuing run before anything is posted (no blind post)
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > a post missing from the middle (2 deleted on the account, or 3 recorded without 2) is refused, not patched
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > the late GitHub run after the Worker posted the thread records all five posts and posts nothing
 ✓ tests/poster-thread.test.ts > a failure part-way through a thread, and the run after it > a dry run on a thread that stopped shows which posts are out, and sends and writes nothing
 ✓ tests/poster-thread.test.ts > every post must pass before the first is sent > one over-long post holds the whole thread
 ✓ tests/poster-thread.test.ts > every post must pass before the first is sent > one post the client refuses (a dead deep link, a missing card) holds the whole thread, and every post is asked first
 ✓ tests/poster-thread.test.ts > every post must pass before the first is sent > refuses a thread whose link is also another queue item's: the account check tells posts apart by link
 ✓ tests/poster-thread.test.ts > every post must pass before the first is sent > refuses a thread of one, a repeated link or text, an off-site or untagged link, a missing card
 ✓ tests/poster-thread.test.ts > every post must pass before the first is sent > refuses a thread from a report whose threads a person posts (affected-community, news-day-only), in both posters
 ✓ tests/poster-thread.test.ts > every post must pass before the first is sent > the drafted threads' shape fits: a last post that ends on the report's address is counted in full and its address is made a link
 ✓ tests/poster-thread.test.ts > a post on the account belongs to one queue entry > a single post made before a thread's day is never taken for the thread's first post, even with the same words
 ✓ tests/poster-thread.test.ts > a post on the account belongs to one queue entry > a thread dated ahead that cannot post does not hold up the items due before it
 ✓ tests/poster-thread.test.ts > a post on the account belongs to one queue entry > a thread's first post is not taken for an unposted single item with the same words or link
 ✓ tests/poster-thread.test.ts > a post on the account belongs to one queue entry > a malformed thread (an empty post, no date) fails with a message, not a crash, and only once it is due
 ✓ tests/poster-thread.test.ts > single posts are unchanged beside a thread > the record sent for a single post has exactly the fields it had before threads: text, langs, embed
 ✓ tests/poster-thread.test.ts > single posts are unchanged beside a thread > a reply on the account never counts as a single item, even with the same link
 ✓ tests/poster-thread.test.ts > single posts are unchanged beside a thread > a thread's later post is looked for only among the replies to its own first post
 ✓ tests/poster-thread.test.ts > single posts are unchanged beside a thread > a queue of single posts and a finished thread selects and posts as a queue of single posts does
 ✓ tests/poster-thread.test.ts > the queue schema: pnpm posts and the checks > pnpm posts carries a thread through untouched: never stale, dropped or re-dated, and written last
 ✓ tests/poster-thread.test.ts > the queue schema: pnpm posts and the checks > nothing is dated onto a thread's day: new excerpts and --start go round it, and a thread far ahead leaves no gap
 ✓ tests/poster-thread.test.ts > the queue schema: pnpm posts and the checks > queuePosts lists a thread post by post, for anything that reads the queue's links and cards
 ✓ tests/poster-thread.test.ts > the queue schema: pnpm posts and the checks > pnpm posts --check fails a thread that cannot post: wrong report, missing card, moved paragraph, a shared day
 ✓ tests/poster-thread.test.ts > the queue schema: pnpm posts and the checks > the committed queue's threads, if any, pass every check that needs no build
 ✓ tests/poster-thread.test.ts > a thread's own link > with &thread=<name> added, a queued passage's link still opens on its paragraph and previews with its card
 ✓ tests/poster-thread.test.ts > scripts/post-next.mjs: a five-post thread against a local fake PDS > dry run, then live: five records, each with its card and link, chained by reply, the last with its address linked; all written back
 ✓ tests/poster-thread.test.ts > scripts/post-next.mjs: a five-post thread against a local fake PDS > the third record is refused: exit 1 with posts 1 and 2 written back; the next run sends 3, 4 and 5 as replies and nothing twice
 ✓ tests/poster-thread.test.ts > scripts/post-next.mjs: a five-post thread against a local fake PDS > the Worker posted two and died; the backup run on the untouched queue finds them in the feed and continues
 ✓ tests/poster-thread.test.ts > the Worker (workers/poster/run.ts) with the real Bluesky adapter against the fake PDS > 13:47 posts the thread of five; 14:17 and 14:47 find it and post nothing
 ✓ tests/poster-thread.test.ts > the Worker (workers/poster/run.ts) with the real Bluesky adapter against the fake PDS > 13:47 dies at the third record; 14:17 continues from the account alone
 ✓ tests/poster-thread.test.ts > the Worker (workers/poster/run.ts) with the real Bluesky adapter against the fake PDS > one deep link that no longer opens on its paragraph holds the whole thread: nothing is uploaded or posted
 Test Files  3 passed (3)
      Tests  109 passed (109)
```

### A five-post thread against the fake server (`scripts/post-next.mjs`, real Bluesky adapter, local stand-in for the PDS)

Dry run, live run, a second live run; then a run whose third record is refused, and the run after it. Placeholder text in the drafted threads' shape, real card files.

```
$ pnpm post-next   # 
Poster mode: DRY RUN — dry run (POSTER_LIVE is not true); credentials are used only to check the account's recent posts, read-only. Date: 2026-10-14.
DRY RUN: would post lehman-repo-105 (scheduled 2026-10-14), nothing was sent:
A thread of 5, each post a reply to the one before, all in one run.

--- 1/5 ---
Step 1 of the story: what happened next, told by someone who was in the room.

— The Demo Report, p. 10

link card: https://reportsthatmatter.org/reports/us-lehman-examiner?p=para-1&src=bsky&thread=demo
card image: assets/cards/us-lehman-examiner/q-9d42ec2b.png

[posts 2 to 4 the same shape]

--- 5/5 ---
Step 5 of the story: what happened next, told by someone who was in the room.

— The Demo Report, p. 50

https://reportsthatmatter.org/reports/us-lehman-examiner

link card: https://reportsthatmatter.org/reports/us-lehman-examiner?p=para-5&src=bsky&thread=demo
card image: assets/cards/us-lehman-examiner/q-db7cd6c9.png

$ pnpm post-next   # POSTER_LIVE=true
Poster mode: LIVE — POSTER_LIVE=true. Date: 2026-10-14.
Posted lehman-repo-105: https://bsky.app/profile/rtm.test/post/3kthread1
  1/5 posted      https://bsky.app/profile/rtm.test/post/3kthread1
  2/5 posted      https://bsky.app/profile/rtm.test/post/3kthread2
  3/5 posted      https://bsky.app/profile/rtm.test/post/3kthread3
  4/5 posted      https://bsky.app/profile/rtm.test/post/3kthread4
  5/5 posted      https://bsky.app/profile/rtm.test/post/3kthread5
Wrote posted_url back to marketing/queue.yaml (the workflow commits it).

$ pnpm post-next   # POSTER_LIVE=true POSTER_TODAY=2026-12-05
Poster mode: LIVE — POSTER_LIVE=true. Date: 2026-12-05.
Already posted today (lehman-repo-105 -> https://bsky.app/profile/rtm.test/post/3kthread1). Not posting a second item.

$ pnpm post-next   # POSTER_LIVE=true
Poster mode: LIVE — POSTER_LIVE=true. Date: 2026-10-14.
Wrote what was posted back to marketing/queue.yaml before failing (the workflow commits it).

POSTER FAILED: Thread lehman-repo-105 stopped after post 2 of 5: the stand-in refused this record. The 2 already out are not posted again: the next run continues from post 3.

$ pnpm post-next   # POSTER_LIVE=true
Poster mode: LIVE — POSTER_LIVE=true. Date: 2026-10-14.
Posted lehman-repo-105: https://bsky.app/profile/rtm.test/post/3kthread1
Continued a thread that had stopped after post 2: posts 1 to 2 were on the account and were not posted again.
  1/5 already out https://bsky.app/profile/rtm.test/post/3kthread1
  2/5 already out https://bsky.app/profile/rtm.test/post/3kthread2
  3/5 posted      https://bsky.app/profile/rtm.test/post/3kthread3
  4/5 posted      https://bsky.app/profile/rtm.test/post/3kthread4
  5/5 posted      https://bsky.app/profile/rtm.test/post/3kthread5
Wrote posted_url back to marketing/queue.yaml (the workflow commits it).
```

The test asserts what the server received: five `createRecord` calls, each with its own text, link card and uploaded thumbnail; posts 2 to 5 with `reply.root` = post 1 and `reply.parent` = the post before; a link facet on post 5 only. After the refused record: two records on the server, then three more, five in all, none twice.

### Rehearsed outside the tests

In a scratch copy of the repo (not committed), a thread built from the five Lehman cards in the drafted thread was appended to the queue: `pnpm posts --check` refused it because all five links are also single items' links; with `&thread=repo-105` added it passed, `pnpm posts --verify` reported the queue up to date, `scripts/marks-check.mjs us-lehman-examiner --no-marks` replayed its five links with the report's other nine (14 of 14 anchoring) and the preview listed its posts.

The feed filter was checked read-only against the public Bluesky API on another account: `posts_and_author_threads` returned 18 self-replies with `record.reply.root` and no replies to other people; `posts_no_replies` returned none.

### Independent review

A second agent reviewed the diff for double posts and wrong matches. It found no double-post path, and five real defects that are now fixed with tests: a thread taken for an older single post with the same words; a thread dated ahead blocking the queue once it looked "begun"; a single item swallowed by a thread's first post; `--start` dating items onto a thread's day; a malformed thread crashing instead of failing with a message. What it raised that is not fixed is under "Known limits" in the doc.

## Defaults taken

- **Nested `thread:` list in one item**, not a top-level `threads:` list or tagged ordinary items (reasons in the doc, decision 1).
- **Affected-community and news-day-only reports are refused** for threads, by the check and by both posters. That is 13 of 24 reports today, Challenger and 9/11 among them. The five drafted threads are from reports that are allowed.
- **Links (and texts) must be the thread's own.** The suggested way is `&thread=<name>` on the end of the link; a test shows the page and its share card are unaffected.
- **No pause between posts**; the thread counts for the day its last post went out; a thread that stopped is not continued on a kept-clear day; a thread that has begun is finished before any other item.
- **Decisions are recorded in `docs/poster-threads.md`**, not as a numbered record in `docs/decisions/`: that needs a bead, and this run may not create one.
- **No changelog entry**: nothing shipped. Add one when it is merged and the Worker deployed.

## Outside the files the brief named

- `scripts/post-next.mjs`: prints a thread, writes a partial result back. It is the poster's file I/O, so thread support cannot avoid it.
- `scripts/posts.mjs`: calls the thread checks; the preview lists a thread's posts.
- `scripts/marks-check.mjs`: two lines, so a thread's links are replayed before a re-ingest ships.
- `tests/poster-thread.test.ts` is new; `tests/poster.test.ts` and `tests/poster-worker.test.ts` are not edited.

## Before a thread is queued (the integrator)

1. Merge, then **deploy the Worker** (`pnpm wrangler deploy -c workers/poster/wrangler.toml`). The Worker running today fails on a thread item.
2. Change `tests/share-links.test.ts` to read the queue through `queuePosts` (one line at the top). Left alone because brief 25 owns that file; with a thread in the queue the test throws until this is done.
3. One read-only look at the real account's feed with `posts_and_author_threads`, to see a thread's replies come back as the stand-in assumes (if the account has a thread on it).

## Open questions

1. **The same passage twice.** The drafted threads use cards that are already queued as single items (all five Lehman cards are unposted singles today). Nothing here removes or holds those singles, so the passage would post in the thread and again alone. Who decides, and should `pnpm posts` hold a single whose card a thread uses?
2. **Affected-community threads.** Is "never by the scheduled poster" right for all 13, or only for the reports with a context line (Post Office, Grenfell, Hillsborough)?
3. **First real thread.** Nothing has been posted to Bluesky. The first one should be watched at 13:47 UTC, with the switch file to hand.
