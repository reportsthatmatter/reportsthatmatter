/* `pnpm pipeline status [--board] [--check] [--network] [--base <url>] [--deep] [--verbose] [--json]`
 * `pnpm pipeline ready <id> [--json]`
 *
 * For each unit in reports/pipeline.yaml: the stage its artefacts show it has reached, checked against
 * the stage recorded, and the next action. See scripts/lib/pipeline-status.ts for what is derived and
 * how a claim is judged (reportsthatmatter-ifb5.9).
 *
 *   --board     every row by stage instead: Inbox (open beads labelled report-idea), Backlog (candidate rows,
 *               next first), In preparation, Live (project 2601)
 *   --check     exit 1 on drift (a claim the artefacts do not support, or a record that is behind them)
 *   --network   also compare the served content hash with this checkout's prerender (publish-report
 *               --all --status's code; needs `pnpm prerender`); --base defaults to production
 *   --deep      recompute the SHA-256 of every pinned archive file
 *   --verbose   print every gate item, not just the problems
 *   --json      machine-readable
 *
 * Without --network, and for a sibling report repo that is not checked out, the items that need them are
 * "unknown", which is never drift.
 *
 * `ready <id>`: stage 4's exit gate (.claude/skills/report-evaluate/SKILL.md) as a checklist for one report: the
 * evaluate items, the row's claim, open beads against PROCESSING.md's Known limitations (advisory; skipped
 * quietly when bd is missing), and the manual items. Exits 1 on an unmet or unknown item (reportsthatmatter-ifb5.12).
 */
import "./lib/help.mjs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { buildBoard, formatBoard, formatReady, formatStatus, hasDrift, pipelineStatus, readyChecklist } from "./lib/pipeline-status.ts";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1] ?? true;
};

const bdJson = (bdArgs) => JSON.parse(execFileSync("bd", bdArgs, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })) ?? [];
const bdError = (error) => String(error.stderr || error.message).split("\n")[0];

if (args[0] === "ready") {
  const id = args[1];
  if (!id || id.startsWith("--")) {
    console.error("Usage: pnpm pipeline ready <report-id> [--json]");
    process.exit(2);
  }
  let beads;
  try {
    beads = bdJson(["list", "--status", "open", "--limit", "0", "--json"]).map((i) => ({ id: i.id, title: i.title, type: i.issue_type }));
  } catch (error) {
    beads = { error: bdError(error) };
  }
  const ready = await readyChecklist({ root, env: process.env, beads }, id);
  console.log(args.includes("--json") ? JSON.stringify(ready, null, 2) : formatReady(ready));
  process.exit(ready.ok ? 0 : 1);
}

if (args[0] !== "status") {
  console.error("Usage: pnpm pipeline status [--board] [--check] [--network] [--base <url>] [--deep] [--verbose] [--json]\n       pnpm pipeline ready <report-id> [--json]");
  process.exit(2);
}

let publish;
if (args.includes("--network")) {
  const base = String(flag("--base") ?? "https://reportsthatmatter.org").replace(/\/$/, "");
  const { assertFresh } = await import("./prerender-stamp.mjs");
  const { localHash } = await import("./lib/publish-local.mjs");
  let freshness = null;
  try {
    assertFresh("pnpm pipeline status --network");
  } catch (error) {
    freshness = error.message?.split("\n")[0] ?? String(error);
  }
  publish = async (id) => {
    if (freshness) return { error: freshness };
    try {
      const response = await fetch(`${base}/reports/${id}`, { method: "HEAD", redirect: "manual" });
      const served = response.headers.get("x-rtm-content-version");
      if (!served) return { error: `${base}: ${response.status}, no x-rtm-content-version` };
      return { local: await localHash(root, id), served };
    } catch (error) {
      return { error: `unreachable: ${error.cause?.code ?? error.message}` };
    }
  };
}

const result = await pipelineStatus({ root, deep: args.includes("--deep"), publish, env: process.env });
if (args.includes("--board")) {
  let inbox;
  try {
    inbox = bdJson(["list", "--label", "report-idea", "--status", "open", "--limit", "0", "--json"]).map((i) => ({ id: i.id, title: i.title }));
  } catch (error) {
    inbox = { error: bdError(error) };
  }
  const board = buildBoard(result, { root, inbox });
  console.log(args.includes("--json") ? JSON.stringify(board, null, 2) : formatBoard(board));
  process.exit(args.includes("--check") && hasDrift(result) ? 1 : 0);
}
if (args.includes("--json")) console.log(JSON.stringify({ drift: hasDrift(result), ...result }, null, 2));
else console.log(formatStatus(result, args.includes("--verbose")));
process.exit(args.includes("--check") && hasDrift(result) ? 1 : 0);
