/**
 * /progress (reportsthatmatter-as31): the public view of reports/pipeline.yaml. Rendered from a fixture with one
 * row per stage group and state, it must carry no bead id, note, evidence or hook; the committed bundle must match
 * the record.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { app } from "../src/index";
import { renderProgress } from "../src/templates/progress";
import { buildProgress, monthYear, reportName, scopeText } from "../scripts/lib/progress";
import { readRecord } from "../scripts/lib/pipeline-status";
import { buildBundle } from "../scripts/progress.mjs";

const PIPELINE = `units:
  - id: alpha
    scope: "the report (served from the HTML, cleanEdition)"
    bead: reportsthatmatter-aaa
    reached: publish
    state: waiting
    waive: {repo.readme: reportsthatmatter-bbb}
    evidence: "EVIDENCE-TEXT"
    notes: "NOTES-TEXT"
  - id: alpha
    scope: "Volume II (appendices a later unit, o2kz)"
    bead: reportsthatmatter-ccc
    reached: candidate
    state: active
  - id: epsilon
    scope: "Volume I"
    reached: promote
    state: ongoing
  - id: beta
    title: "Beta Report"
    scope: "Volume 1 (HC 1, Chapters 1-6)"
    bead: reportsthatmatter-ddd
    reached: ingest
    state: active
    notes: "NOTES-TEXT"
  - id: gamma
    title: "Gamma Inquiry (2020)"
    scope: "First unit: chapter 1"
    reached: candidate
    state: active
    score: {interest: 4, source: 3, size: 2, licence: 5, hook: 3}
    hook: "2027-01-01: HOOK-TEXT"
    issue: 12
    why: "The inquiry that changed the law."
  - id: delta
    title: "Delta Review"
    reached: source
    state: parked
    notes: "NOTES-TEXT"
  - id: zeta
    title: "Zeta Report"
    reached: candidate
    state: active
  - id: eta
    title: "Eta Report, Volume 1"
    scope: "Volume 1"
    reached: repo
    state: active
`;

const REGISTRY = `reports:
  - id: alpha
    title: "The Alpha Report, Volume I"
    date_published: "2011-04-13"
    source_path: reports/alpha/full.md
  - id: epsilon
    title: "Epsilon Report"
    date_published: "1986-10"
    source_path: reports/epsilon/full.md
`;

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "progress-"));
  mkdirSync(join(root, "reports"));
  writeFileSync(join(root, "reports/pipeline.yaml"), PIPELINE);
  writeFileSync(join(root, "reports/registry.yaml"), REGISTRY);
  return root;
}

describe("buildProgress", () => {
  const p = buildProgress(fixture());

  it("groups rows into live, in preparation and planned", () => {
    expect(p.live.map((r) => r.id)).toEqual(["alpha", "epsilon"]);
    expect(p.preparing.map((r) => r.id)).toEqual(["beta", "eta"]);
    // Record order, paused rows last.
    expect(p.planned.map((r) => [r.id, r.paused])).toEqual([["alpha", false], ["gamma", false], ["zeta", false], ["delta", true]]);
  });

  it("takes titles from the row or the registry, and dates as month and year", () => {
    expect(p.live[0]).toMatchObject({ title: "The Alpha Report, Volume I", href: "/reports/alpha", published: "April 2011", scopes: ["The whole report"], toCome: ["Volume II"] });
    expect(p.live[1]).toMatchObject({ published: "October 1986", scopes: ["Volume I"] });
    expect(p.preparing[0]).toMatchObject({ title: "Beta Report", scope: "Volume 1", reached: "ingest", href: undefined });
    // A scope the title already names is not repeated.
    expect(p.preparing[1]).toMatchObject({ title: "Eta Report, Volume 1", scope: undefined });
  });

  it("names a further volume after its report, and shows a candidate's why but not its planned first unit", () => {
    expect(p.planned[0]).toMatchObject({ title: "The Alpha Report", scope: "Volume II" });
    expect(p.planned[1]).toMatchObject({ title: "Gamma Inquiry (2020)", scope: undefined, why: "The inquiry that changed the law." });
  });

  it("accepts the optional why key in pnpm pipeline status --check", () => {
    expect(readRecord(fixture()).problems).toEqual([]);
  });
});

describe("renderProgress", () => {
  const html = renderProgress(buildProgress(fixture()));

  it("renders the three groups and the stage track", () => {
    for (const id of ["live", "in-preparation", "planned"]) expect(html).toContain(`id="${id}"`);
    expect(html).toContain("Step 3 of 8: text extracted");
    expect(html).toContain("Still to come: Volume II");
    expect(html).toContain("Paused");
    expect(html).toContain("The inquiry that changed the law.");
  });

  it("carries only public wording", () => {
    for (const leak of ["reportsthatmatter-", "NOTES-TEXT", "EVIDENCE-TEXT", "HOOK-TEXT", "cleanEdition", "o2kz", "First unit"]) expect(html).not.toContain(leak);
  });
});

describe("public wording helpers", () => {
  it("cleans scopes", () => {
    expect(scopeText("the report")).toBeUndefined();
    expect(scopeText("Volumes I and II (appendices A-D a later unit, o2kz)")).toBe("Volumes I and II");
    expect(scopeText("Full report: the complete web edition (volumes 2 onward), shipped in five batches")).toBe("Full report: the complete web edition");
    expect(scopeText("Syllabus; concurrences as unit 2")).toBeUndefined();
  });

  it("names a report without its live part", () => {
    expect(reportName("The Report of the Iraq Inquiry — Executive Summary")).toBe("The Report of the Iraq Inquiry");
    expect(reportName("The Report of the Bloody Sunday Inquiry, Volume I")).toBe("The Report of the Bloody Sunday Inquiry");
    expect(reportName("Report of Anton R. Valukas — Volumes 1 and 3")).toBe("Report of Anton R. Valukas");
  });

  it("writes month and year", () => {
    expect(monthYear("2025-01")).toBe("January 2025");
    expect(monthYear("2003")).toBe("2003");
    expect(monthYear("January 2025")).toBeUndefined();
  });
});

describe("/progress", () => {
  it("is bundled from the record (run: pnpm progress)", () => {
    expect(readFileSync("src/generated/pipeline-bundle.ts", "utf8")).toBe(buildBundle());
  });

  it("serves a page with one canonical, a title and a short description", async () => {
    const res = await app.request("/progress");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.match(/<link rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain("<title>Progress — Reports that Matter</title>");
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(200);
    expect(html).not.toContain("reportsthatmatter-");
  });

  it("is in the sitemap and linked from /about", async () => {
    expect(await (await app.request("/sitemap.xml")).text()).toContain("/progress</loc>");
    expect(await (await app.request("/about")).text()).toContain('href="/progress"');
  });
});
