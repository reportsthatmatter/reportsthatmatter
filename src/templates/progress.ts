import { SITE_ORIGIN } from "./site";
import { escapeHtml, renderLayout } from "./layout";

/** The stages after candidate, in order, with the words a reader sees (reports/pipeline.yaml `reached`). */
export const PUBLIC_STAGES = [
  ["source", "Source found"],
  ["repo", "Source archived"],
  ["ingest", "Text extracted"],
  ["evaluate", "Text checked"],
  ["editorial", "Introduction written"],
  ["publish", "Live"],
  ["announce", "Announced"],
  ["promote", "Shared"],
] as const;
export type PublicStage = (typeof PUBLIC_STAGES)[number][0];

/** What /progress shows: public fields only, built by scripts/progress.mjs into src/generated/pipeline-bundle.ts. */
export type Progress = {
  live: { id: string; title: string; href?: string; published?: string; scopes: string[]; toCome: string[] }[];
  preparing: { id: string; title: string; scope?: string; reached: PublicStage; href?: string }[];
  planned: { id: string; title: string; scope?: string; why?: string; paused: boolean }[];
};

/** Eight small bars, filled up to the stage reached; the words carry the meaning, the bars are decoration. */
function stageTrack(reached: PublicStage): string {
  const at = PUBLIC_STAGES.findIndex(([s]) => s === reached);
  const bars = PUBLIC_STAGES.map(
    ([, label], i) =>
      `<span title="${label}" style="flex: 1; height: 0.35rem; border-radius: 1px; background: var(${i <= at ? "--ink" : "--rule-strong"})"></span>`
  ).join("");
  return `<span aria-hidden="true" style="display: flex; gap: 3px; max-width: 16rem; margin-top: 0.25rem">${bars}</span>
          <span class="meta mono">Step ${at + 1} of ${PUBLIC_STAGES.length}: ${PUBLIC_STAGES[at][1].toLowerCase()}</span>`;
}

/** A row that is not a link: the `.report-list a` padding and grid, without the hover. */
const ROW = `style="display: grid; gap: 0.5rem; padding-block: 1.5rem"`;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The public progress page (reportsthatmatter-as31): live, in preparation and planned, from the pipeline
 * record. Static: the data is bundled at build time, so it is at most one deploy behind the record.
 */
export function renderProgress(p: Progress): string {
  const live = p.live
    .map((r) => {
      const inner = `
        <span class="row-text">
          <span class="title">${escapeHtml(r.title)}</span>
          <span class="meta mono">Live: ${escapeHtml(r.scopes.join("; "))}</span>
          ${r.toCome.length ? `<span class="meta mono">Still to come: ${escapeHtml(r.toCome.join("; "))}</span>` : ""}
        </span>
        <span class="meta mono">${r.published ? escapeHtml(r.published) : ""}</span>`;
      return `<li>${r.href ? `<a href="${r.href}">${inner}</a>` : `<div ${ROW}>${inner}</div>`}</li>`;
    })
    .join("");

  const preparing = p.preparing
    .map(
      (r) => `<li><div ${ROW}>
        <span class="title">${r.href ? `<a href="${r.href}">${escapeHtml(r.title)}</a>` : escapeHtml(r.title)}</span>
        ${r.scope ? `<span class="tagline">${escapeHtml(r.scope)}</span>` : ""}
        ${stageTrack(r.reached)}
      </div></li>`
    )
    .join("");

  const planned = p.planned
    .map(
      (r) => `<li><div ${ROW}>
        <span class="title">${escapeHtml(r.title)}</span>
        ${r.scope ? `<span class="meta mono">${escapeHtml(r.scope)}</span>` : ""}
        ${r.why ? `<span class="tagline">${escapeHtml(r.why)}</span>` : ""}
        ${r.paused ? `<span class="meta mono">Paused</span>` : ""}
      </div></li>`
    )
    .join("");

  const body = `
<main>
  <section class="report-header wrap">
    <p class="kicker mono">Progress</p>
    <h1>Where each report stands</h1>
  </section>

  <div class="prose wrap measure">
    <p>${count(p.live.length, "report is", "reports are")} live, ${count(p.preparing.length, "is", "are")} being prepared and ${count(p.planned.length, "is", "are")} planned.
    Each goes through the same steps before it goes live: the official source is found and archived, the text
    extracted and checked against the original, and an introduction written. This page is built from our working
    record of those steps and is current to the last update of the site.</p>
  </div>

  <section class="section wrap" id="live">
    <p class="section-label mono">Live · ${count(p.live.length, "report", "reports")}</p>
    <ul class="report-list">${live}</ul>
  </section>

  <section class="section wrap" id="in-preparation">
    <p class="section-label mono">In preparation · ${count(p.preparing.length, "report", "reports")}</p>
    ${preparing ? `<ul class="report-list">${preparing}</ul>` : `<p>Nothing in preparation just now.</p>`}
  </section>

  <section class="section wrap" id="planned">
    <p class="section-label mono">Planned · ${count(p.planned.length, "report", "reports")}</p>
    <div class="prose measure"><p>Reports we mean to add, not yet started. A report marked paused was started and set aside.</p></div>
    ${planned ? `<ul class="report-list">${planned}</ul>` : ""}
  </section>
</main>`;

  return renderLayout("Progress — Reports that Matter", body, {
    description: "Which public reports are live on Reports that Matter, which are being prepared and how far along, and which are planned.",
    url: `${SITE_ORIGIN}/progress`,
    follow: true,
  });
}
