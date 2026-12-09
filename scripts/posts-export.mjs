/* Exports the unposted posting queue for X and LinkedIn, posted by hand (reportsthatmatter-y2y8.17).
 *
 *   pnpm posts export        (the same as pnpm posts:export)
 *
 * Reads marketing/queue.yaml only. For each post not yet out, in posting order (a thread's posts together, in order),
 * writes a folder under out/posts-export/ (git-ignored) holding x.txt, linkedin.txt and card.png, and one
 * out/posts-export/posts.csv with a row per post. The folder is replaced on every run.
 *
 * Each text is the queue's text, a blank line, then the deep link with src=x or src=linkedin in place of src=bsky.
 * Over the platform's limit (X 280, counted as X counts: an address 23, an emoji 2; LinkedIn 3000 graphemes) the
 * source line ("— Name, p. N") is left out first, since the card image shows both; only if that is not enough is the
 * opening (hook or quote) cut at a word with "…". A context line and the link always stay whole. The CSV's x_fit and
 * linkedin_fit say which was done (whole, no-source-line, shortened); read a shortened one before posting.
 *
 * Left out, as the posters leave them out: posted items and thread posts, items waiting for a hook, singles whose card
 * a thread posts. Exits 1 if a post cannot be brought under a limit or its card file is missing (the rest is still
 * written). Posts nothing and makes no network request.
 */
import "./lib/help.mjs";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parse } from "yaml";
import { exitOnUnknownFlags } from "./lib/args.ts";
import { exportRows, toCsv } from "./lib/posts-export.ts";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2).filter((a) => a !== "export");
exitOnUnknownFlags(args, []);

const queue = parse(readFileSync(join(root, "marketing/queue.yaml"), "utf8")).items ?? [];
const { rows, skipped } = exportRows(queue);

const outDir = join(root, "out/posts-export");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const problems = [];
for (const r of rows) {
  const dir = join(outDir, r.folder);
  mkdirSync(dir);
  writeFileSync(join(dir, "x.txt"), r.x.text + "\n");
  writeFileSync(join(dir, "linkedin.txt"), r.linkedin.text + "\n");
  if (existsSync(join(root, r.card))) copyFileSync(join(root, r.card), join(dir, "card.png"));
  else problems.push(`${r.id}: card file missing: ${r.card}`);
  for (const p of ["x", "linkedin"]) if (!r[p].fits) problems.push(`${r.id}: ${p} text is ${r[p].length} of ${r[p].limit} and cannot be cut further`);
}
writeFileSync(join(outDir, "posts.csv"), toCsv(rows));

const threads = new Set(rows.filter((r) => r.thread).map((r) => r.thread.id)).size;
const count = (p, fit) => rows.filter((r) => r[p].fit === fit).length;
console.log(`${rows.length} post(s) exported${threads ? ` (${threads} thread(s))` : ""} to ${relative(root, outDir)}/: posts.csv and a folder per post`);
for (const p of ["x", "linkedin"]) console.log(`${p}: ${count(p, "whole")} whole, ${count(p, "no-source-line")} without the source line, ${count(p, "shortened")} shortened (read those before posting)`);
for (const s of skipped) console.log(`left out: ${s.id}: ${s.reason}`);
for (const p of problems) console.error(`PROBLEM ${p}`);
if (problems.length) process.exit(1);
