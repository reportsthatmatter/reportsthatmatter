# Now

What is being worked on is in Beads, not in this file. This page only says where to look, so it cannot go stale the way the January 2026 checklist that used to live here did ([the old page](https://github.com/reportsthatmatter/reportsthatmatter/blob/654b7d8a/docs/NOW.md)).

```bash
git pull
bd dolt pull
bd ready                           # what can be picked up now
bd ready --label stream:product    # one stream: marketing, reports, quality, product, platform
bd list --type epic --status open  # the big pieces of work
bd list --label needs-user         # what is waiting on Rufus
```

- **Tasks, priorities and dependencies:** Beads. House rules for it are in [AGENTS.md](../AGENTS.md) ("Beads", "Work streams").
- **Which report is at which stage:** `pnpm pipeline status --board`, from [`reports/pipeline.yaml`](../reports/pipeline.yaml); the stages are in [report-pipeline.md](report-pipeline.md).
- **What shipped:** [CHANGELOG.md](CHANGELOG.md), also at [/changelog](https://reportsthatmatter.org/changelog).
- **Open questions of direction:** `pnpm decisions`, from [decisions/](decisions/).
- **The long view:** [ROADMAP.md](ROADMAP.md) and [`v2-features.yaml`](v2-features.yaml).
- **Is the site healthy:** `./scripts/verify.sh` (the done condition) and `pnpm audit:launch` (links, share cards, phones, accessibility; the last report is in [research/](research/)).

Do not add a task list here.
