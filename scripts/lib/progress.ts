/**
 * The public view of reports/pipeline.yaml for /progress (reportsthatmatter-as31): which reports are live,
 * which are being prepared and how far along, and which are planned.
 *
 * Only public wording leaves this file. A row's id, title, scope, stage, state and optional `why` are read;
 * its bead, evidence, notes, waive, score, hook and issue never are, so the generated bundle cannot carry a
 * bead id or an agent's note. Titles come from the row or, failing that, the registry; dates are month and year.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { readRecord, STAGES, type Stage, type Unit } from "./pipeline-status";
import type { Progress, PublicStage } from "../../src/templates/progress";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2011-04-13" or "2011-04" to "April 2011"; a year alone stays a year; anything else is dropped. */
export function monthYear(iso?: string): string | undefined {
  const m = iso?.match(/^(\d{4})(?:-(\d{2}))?/);
  if (!m) return undefined;
  return m[2] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : m[1];
}

const rank = (s: Stage) => STAGES.indexOf(s);
const isLive = (u: Unit) => rank(u.reached) >= rank("publish");
/** Working words that leak from a scope into public text: if any survives the cleaning, the scope is not shown. */
const INTERNAL = /reportsthatmatter-|cleanEdition|\bunits?\b|\bbatch(es)?\b|\bbeads?\b|\bingest\b/i;

/**
 * A scope as a reader sees it: the record's asides in brackets dropped ("(served from the Commission HTML,
 * cleanEdition)", "(appendices A-D a later unit, o2kz)"), as is how it shipped. "the report" is no scope at all.
 */
export function scopeText(scope?: string): string | undefined {
  const s = scope
    ?.replace(/\s*\([^)]*\)/g, "")
    .replace(/,?\s*shipped in [^;]*/i, "")
    .trim();
  return !s || /^the report$/i.test(s) || INTERNAL.test(s) ? undefined : s;
}

/** A live report's title without the part that is live ("…, Volume I", "… — Executive Summary"), for its further volumes. */
export const reportName = (title: string) => title.replace(/\s*(?:—|–|,|:)\s*(?:Volumes?\b.*|Executive Summary)$/i, "");
/** The record's optional public one-liner for a planned unit (not yet in the Unit type). */
const why = (u: Unit) => {
  const w = (u as Unit & { why?: unknown }).why;
  return typeof w === "string" && w.trim() ? w.trim() : undefined;
};

/** The public progress data, from reports/pipeline.yaml and reports/registry.yaml under `root`. Throws on a malformed record. */
export function buildProgress(root: string): Progress {
  const { units, problems } = readRecord(root);
  if (problems.length) throw new Error(`reports/pipeline.yaml: ${problems.join("; ")}`);
  const registry = (parse(readFileSync(join(root, "reports/registry.yaml"), "utf8"))?.reports ?? []) as Array<Record<string, any>>;
  const reg = new Map(registry.map((r) => [r.id as string, r]));
  const title = (u: Unit) => u.title ?? reg.get(u.id)?.title;
  const href = (id: string) => (reg.has(id) ? `/reports/${id}` : undefined);

  const progress: Progress = { live: [], preparing: [], planned: [] };
  const liveIds: string[] = [];
  for (const u of units) if (isLive(u) && !liveIds.includes(u.id)) liveIds.push(u.id);
  for (const id of liveIds) {
    const rows = units.filter((u) => u.id === id);
    const first = rows.find(isLive)!;
    const name = title(first);
    if (!name) continue;
    progress.live.push({
      id,
      title: name,
      href: href(id),
      published: monthYear(reg.get(id)?.date_published),
      scopes: rows.filter(isLive).map((u) => scopeText(u.scope) ?? "The whole report"),
      toCome: rows.filter((u) => !isLive(u)).map((u) => scopeText(u.scope)).filter((s): s is string => !!s),
    });
  }
  for (const u of units) {
    if (isLive(u)) continue;
    // A further volume of a live report is named after the report, with its scope; a new report by its title
    // alone, since a candidate's scope is our plan for a first instalment, not yet a promise.
    const further = liveIds.includes(u.id);
    const name = further ? reportName(title(u) ?? "") : title(u);
    if (!name) continue;
    const shown = further || u.reached !== "candidate" ? scopeText(u.scope) : undefined;
    // "Southport Inquiry Report, Volume 1" needs no "Volume 1" under it.
    const scope = shown && !name.toLowerCase().includes(shown.toLowerCase()) ? shown : undefined;
    if (u.reached === "candidate" || u.state === "parked") {
      progress.planned.push({ id: u.id, title: name, scope, why: why(u), paused: u.state === "parked" });
    } else {
      progress.preparing.push({ id: u.id, title: name, scope, reached: u.reached as PublicStage, href: href(u.id) });
    }
  }
  // Paused rows after the active ones; otherwise the record's order, so the bundle does not change from day to day.
  progress.planned = [...progress.planned.filter((r) => !r.paused), ...progress.planned.filter((r) => r.paused)];
  return progress;
}
