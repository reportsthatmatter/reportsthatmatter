---
theme: measurement
---
- **Run accessibility checks on a phone profile as well as desktop: a style that applies only on phones brings rules that only fire there** (2026-12-06, reportsthatmatter-9fn5 and -b50s, rtm-checks) #501 made wide report tables scroll inside themselves below 52rem; verify's axe step ran on desktop only, where nothing scrolls, so it passed, and the production run of `pnpm audit:launch` (desktop and Pixel 7) found `scrollable-region-focusable` (serious) on the ICA `/full` page. #503 made overflowing tables focusable and added Pixel 7 to verify's axe step (11 s), which fails on the pre-fix build. [status: done in #503]
