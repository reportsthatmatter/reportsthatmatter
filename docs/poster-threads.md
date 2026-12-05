# Threads in the scheduled poster

Reportsthatmatter-y2y8.16. The poster ([poster.md](poster.md)) can post a thread: several posts in one run, each a reply to the one before, each with its own card. A thread is one item in [`marketing/queue.yaml`](../marketing/queue.yaml) and counts as the day's one post. This page is the schema, how to queue one, and the decisions behind it.

**Before the first thread is queued, deploy the Worker** (`pnpm wrangler deploy -c workers/poster/wrangler.toml`). The Worker that is running until then knows nothing of threads: it would fail on a thread item on every run until the item is finished by the GitHub backup, which starts hours late. The GitHub workflow needs nothing: it runs the code on `main`.

## The schema

A thread is an entry in `items:` with a `thread:` list in place of an ordinary item's `paragraph`, `quote`, `text`, `link` and `card`:

```yaml
items:
  # ... ordinary items ...
  - id: thread:us-lehman-examiner:repo-105
    report: us-lehman-examiner
    scheduled: 2027-02-03
    posted_url: null
    thread:
      - paragraph: contemporaneous-lehman-e-mails-describe
        quote: Lehman's Global Financial Controller confirmed that ...
        text: |-
          The hook for post 1: a finding, in plain words.

          — Valukas Report (Lehman Brothers Examiner), p. 7
        link: https://reportsthatmatter.org/reports/us-lehman-examiner?p=contemporaneous-lehman-e-mails-describe&h=...&src=bsky&thread=repo-105
        card: assets/cards/us-lehman-examiner/q-9d42ec2b.png
        posted_url: null
      # ... posts 2 to 4, the same fields ...
      - paragraph: lehman-did-not-publicly-disclose
        quote: By September 12, two days after it publicly reported ...
        text: |-
          The hook for the last post.

          — Valukas Report (Lehman Brothers Examiner), p. 9

          https://reportsthatmatter.org/reports/us-lehman-examiner
        link: https://reportsthatmatter.org/reports/us-lehman-examiner?p=lehman-did-not-publicly-disclose&h=...&src=bsky&thread=repo-105
        card: assets/cards/us-lehman-examiner/q-db7cd6c9.png
        posted_url: null
```

| Field | Written by | Meaning |
| --- | --- | --- |
| `id` | hand | Any id no other item has. Convention: `thread:<report>:<name>`. |
| `report` | hand | The one report the thread is from. Not an affected-community or news-day-only report (below). |
| `scheduled` | hand | The day it posts. No other unposted item on that day. |
| `posted_url`, `posted_at` | poster | Set only when every post is out: the first post's URL and the last post's time. Until then the thread is not a posted item. |
| `thread[].paragraph` | hand | The paragraph the post's link opens on. Checked against the report before posting. |
| `thread[].quote` | hand, optional | The words on the card, for whoever reads the queue. Never posted. |
| `thread[].text` | hand | Exactly what is posted, at most 300 graphemes, an address written out counted in full. Nothing rebuilds it (there is no `hook:` here). Keep the `— Name, p. N` source line: the link card's title and page are read from it. |
| `thread[].link` | hand | The deep link for the card, on the site, with `src=bsky`. **The thread's own**: no other queue item may have the same link (see "Why the links must be the thread's own"). |
| `thread[].card` | hand | The card image, a file in the repo. |
| `thread[].posted_url`, `posted_at` | poster | That post's URL and time. |
| `thread[].uri`, `cid` | poster | That post's record on Bluesky. A reply points at the post above it and at the first post by these two, so they are kept for a later run to continue from. |

Types and checks: `ThreadPost`, `QueueThread`, `threadProblems`, `threadViolations` in [`src/lib/posts.ts`](../src/lib/posts.ts). Anything that reads the queue post by post should go through `queuePosts`, which gives one row per post (a thread's rows have the id `<thread id>#<n>`).

## Queuing a thread

1. Write the entry by hand at the end of `items:`. Take each post's `paragraph`, `quote`, `card` and `link` from the single item already in the queue for that card where there is one, and add `&thread=<name>` to the end of the link.
2. `pnpm prerender && pnpm posts` (it leaves the thread as written and keeps it last), then `pnpm posts --check`. The check fails a thread with: a post over 300 graphemes, a link off the site or without `src=bsky`, a missing card file, a paragraph id that is not in the report, a link or text used twice, a link or text another item has, a report the poster may not thread, or a day shared with another unposted item.
3. `pnpm post-next` with `POSTER_TODAY=<its date>` shows the whole thread as a dry run.
4. Commit through a PR, as for any queue change.

`pnpm posts` never dates, re-dates (`--start`), rewrites or drops (`--drop-stale`) a thread. It dates nothing else onto an unposted thread's day: new excerpts and `--start` go round it, so a thread can sit anywhere in the calendar, far ahead included. To move a thread, edit its `scheduled`.

## What a run does with a thread

The rules are the single post's, applied to the thread as one unit; `runPoster` in [`src/lib/poster.ts`](../src/lib/poster.ts) for both posters.

- **Selection.** The thread is due on its `scheduled` day like any item, after any older unposted item. Not before 13:00 UTC (Worker) or 15:00 UTC (workflow), not on a kept-clear day, and nothing else is posted that UTC day.
- **The account first.** The run reads the account's 100 most recent posts, now including its replies in its own threads (`posts_and_author_threads`; replies to other people are still left out). The first post of the thread is looked for among the ordinary posts, each later post among the replies to that first post, by the link in its card or its exact text. Whatever is found is taken as posted. A post on the account belongs to one queue entry: a post made before the thread's day is never its first post, a post a single item records is never a thread's, and a post taken for a thread is never taken for a single item.
- **Checks, all before the first post.** Every post not yet out must pass: length, link, card, the links being the thread's own, and the report being one the poster may thread (read from `reports/registry.yaml`). Then the Worker fetches every remaining post's deep link from the live site and refuses unless the page carries the paragraph id, and reads every card. One failure holds the whole thread: nothing is sent.
- **Posting.** Post 1 is an ordinary post. Each later post carries `reply: { root: post 1, parent: the post before }`, each ref a `uri` and `cid`. Each post has its own `app.bsky.embed.external` card: its deep link, the report's title and page from its source line, its card image as the thumbnail. An address written out in the text (`https://...`) is sent with a link facet so it can be clicked. The posts go out one after another with no pause.
- **Recording.** The workflow writes each post's `posted_url`, `posted_at`, `uri` and `cid`, and the thread's own `posted_url` and `posted_at` once all are out. The Worker writes nothing, as ever.

### A failure part-way

If post 3 of 5 fails, the run stops there and fails loudly: `Thread <id> stopped after post 2 of 5: <why>`. Posts 4 and 5 are not tried. The workflow writes posts 1 and 2 back to the queue before it exits 1 (its commit step runs after a failed post step).

The next run, whichever poster makes it, finds posts 1 and 2 on the account (or, for the workflow, in the queue), takes the reply refs from them, checks posts 3 to 5 again, and posts those three. It never starts the thread again and never repeats a post, for the same reason a single post is never repeated: the account is believed over the queue, now post by post. The Worker's own retries at 14:17 and 14:47 do this the same day.

A thread that has begun is finished before anything else is posted, even if an older item has since become due. If every run of the day fails, the thread is finished on the next posting day and that is that day's one post. It is not continued on a kept-clear day.

Refused rather than guessed at, with an error naming the post: a thread whose later post is on the account while an earlier one is not (someone deleted a post, say), and a continuing run that can find the `uri` and `cid` of the post it must reply to neither on the account nor in the queue. Both need a person: finish or delete the thread on Bluesky by hand and set the queue to match.

### What the backup Action does

[`.github/workflows/post-next.yml`](../.github/workflows/post-next.yml) is unchanged. With a thread it does what it does for a single post, per post:

| The account shows | Before 15:00 UTC | After 15:00 UTC |
| --- | --- | --- |
| the whole thread (the Worker posted it) | records all the posts and the thread; posts nothing | the same |
| part of the thread (the Worker stopped) | records the posts that are there; posts nothing | records them, then posts the rest as replies |
| none of it | nothing | posts the whole thread |

If `pnpm posts --check` failed (`POSTER_RECORD_ONLY`), it records what is on the account and never posts, so it does not continue a thread either; the run ends red.

## Decisions

Made by the agent that built it (5 December 2026); Rufus has not reviewed them.

1. **A thread is one queue item**, with its posts nested under `thread:`. The alternatives were a separate top-level `threads:` list, and ordinary items tagged `thread: <id>` with a position. One item keeps every existing rule true without restating it: an item with a `posted_url` is done, one item posts a day, `pnpm posts` appends after the last date. A separate list would need its own selection and its own place in the one-a-day rule; tagged items could be re-dated or dropped one at a time and come apart.
2. **The thread's `posted_url` is set only when all of it is out.** A thread posted in part is an unposted item with some posted posts, which is what lets the next run select it again.
3. **Reply refs come from the account, and are also stored.** Each reply needs the `uri` and `cid` of the first post and of the post above. The Worker cannot write the queue, so a continuing run must be able to get them from the account's feed; the workflow also stores them per post, so it does not depend on the feed still showing them.
4. **A card on every post.** Each post keeps the single post's link card with its own paragraph link. A thread that should end on the report's address has it in the last post's text, counted in full against 300.
5. **Continue, never restart**, with the account believed over the queue post by post (above).
6. **The backup Action records, continues or posts in full**, by the same code and the same 15:00 gate (above). The workflow file did not change.
7. **Everything is checked before the first post.** One stale paragraph id or missing card holds the whole thread rather than leaving it cut short.
8. **Affected-community and news-day-only reports are refused**, by `pnpm posts --check` and by both posters at posting time. Those threads are posted by a person (strategy section 8). 13 of the 24 reports are marked affected-community today.
9. **Links must be the thread's own** (next section).
10. **Threads are hand-built.** `pnpm posts` generates nothing for a thread and never touches one.

### Why the links must be the thread's own

The poster recognises a post on the account by the link in its card. The cards a thread uses are mostly cards the queue already holds as single items, with the same link. If a thread post shared a link with a single item, a posted single could be taken for the thread's first post (and the first post never sent), or the thread's post for the single. So the check refuses a shared link, and `&thread=<name>` on the end makes one distinct. The site ignores the extra parameter: the link still opens on the paragraph and previews with the same card (tested).

The same goes for the words: a thread post whose text is another item's text, word for word, is refused.

This does not settle the editorial question: a passage in a thread and the same passage as a single item are two queue entries, and both will post unless the single is dealt with.

## Known limits

- **The account check sees 100 feed items.** As for single posts, a post that is on the account but not among the 100 most recent, and not recorded in the queue, would be sent again. A thread uses a slot per post and reposts use slots too, so the window covers fewer days than before; the workflow's write-back, which normally lands the same day, is what makes this not matter. Not checked against the real account: whether `posts_and_author_threads` still returns a thread's replies when the thread sits at the edge of the 100. One read-only call against the account, once it has a thread on it, would show how its replies come back.
- **A first post deleted on Bluesky after it was recorded** is not noticed: the rest would go out as replies to a post that is gone.
- **Worker requests.** A thread of N costs about 5 + 4N requests (the Workers Paid limit is 1,000 a run).
- **A run that crosses midnight UTC** finishes the thread it began.

## Not done

- **`tests/share-links.test.ts`** reads `items[].link` directly. With a thread in the queue it will throw on the thread entry. It should read the queue through `queuePosts` (one line); left alone here because another branch owns that file. [`scripts/marks-check.mjs`](../scripts/marks-check.mjs) and the `pnpm posts` preview already do.
- **The Worker is not deployed** with this code.
- **X and LinkedIn** stay by hand.
- **No generator.** Nothing builds a thread from editorial files, and nothing removes the single items a thread overlaps.
- **Rehearsed against a stand-in server only.** No thread has been posted to Bluesky. The feed filter was checked against the public API on another account's threads (read-only): it returns the account's replies in its own threads with `record.reply.root`, and no replies to other people.

## Tests

`tests/poster-thread.test.ts`: a five-post thread (order, reply refs, a card per post, write-back, one unit a day, the gates, dry run); a failure at post 3 and the run after it (the Worker's retry with no queue written, the workflow with the partial queue, the next day, a kept-clear day, a feed that cannot be read, posts out of order, record-only); checks before the first post; single posts beside a thread; the schema with `pnpm posts`; the script and the Worker against a local stand-in for Bluesky that remembers what was posted. `tests/poster.test.ts` and `tests/poster-worker.test.ts` are unchanged and pass.

```bash
pnpm vitest run tests/poster-thread.test.ts
POSTER_SHOW=1 pnpm vitest run tests/poster-thread.test.ts -t "fake PDS"   # prints the script's runs
```
