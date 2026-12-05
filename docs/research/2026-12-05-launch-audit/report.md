# Launch audit, 2026-12-05

`pnpm audit:launch` against http://localhost:3126 (a local worker) at commit c8c2f953, in 285 s. Checks run: crawl, queue, cards, phones, axe, network. Read-only: GET requests, nothing posted.

**Passes:** no broken internal link, no queue item with a dead link or the wrong card, no serious or critical accessibility rule outside the allowlist.

## Links

2184 internal links requested, each once: 1414 of them pages read for more links (home, the archive, the fixed pages, the sitemap, 24 landings, every `/full`, every section), the rest `?p=`/`?h=` links, assets and downloads. 674 redirect and end at 200 (a landing's `?p=` link goes to its section, by design). **0 broken.**

## Posting queue

72 items in `marketing/queue.yaml`, 72 with a card. **0 wrong**: a link that is not 200, or an `og:image` that is not the item's card, or a card that is not served as an image.

## Default share cards

24 default cards (each landing's `og:image`), 21 KB to 162 KB. **0 over 300 KB**, the size WhatsApp is said to stop showing a preview at.

## Phones

Report only. Overflow is how far the page is wider than the screen, in CSS pixels; tap targets are the height of the header's visible links (decision 0018; the phone header is reportsthatmatter-f2qx).

| Page | Pixel 7: overflow | iPhone 13: overflow | 320 px: overflow |
|---|---|---|---|
| home | 0 | 0 | 0 |
| archive | 0 | 0 | 0 |
| about | 0 | 0 | 0 |
| search results | 0 | 0 | 0 |
| landing | 0 | 0 | 0 |
| section | 0 | 0 | 0 |
| shared quote (?h=) | 0 | 0 | 0 |
| full text (small report) | 0 | **151 px** | 0 |
| changelog | 0 | 0 | 0 |
| press | 0 | 0 | 0 |
| highlights | 0 | 0 | 0 |
| blog | 0 | 0 | 0 |
| blog post | 0 | 0 | 0 |
| newsletter | 0 | 0 | 0 |
| data | 0 | 0 | 0 |
| processing notes | 0 | 0 | 0 |
| not found | 0 | 0 | 0 |

- Pixel 7: the shortest header link is 16 px tall (44 px is Apple's guideline, 48 px Google's).
- iPhone 13: the shortest header link is 16 px tall (44 px is Apple's guideline, 48 px Google's).
- 320 px: the shortest header link is 16 px tall (44 px is Apple's guideline, 48 px Google's).

## Accessibility (axe-core)

17 pages on desktop and Pixel 7; rules tagged wcag2a, wcag2aa, wcag21aa fail the audit at impact serious or critical unless `tests/fixtures/axe-allow.yaml` lists them; moderate, minor and best-practice rules are listed only.

### Failing: 0 rule(s)

### Allowed, with the bead that owns the fix: 1 rule(s)

| Rule | Impact | What | Pages | Most nodes on a page | First selector | Why allowed |
|---|---|---|---|---|---|---|
| `list` | serious | <ul> and <ol> must only directly contain <li>, <script> or <template> elements | `/reports/challenger-accident?p=committee-concurs-…`, `/reports/us-ica-2017-russia-elections/full`, `/changelog` | 3 | `#i-1` | reportsthatmatter-fd08 |

### Listed only: 2 rule(s)

| Rule | Impact | What | Pages | Most nodes on a page | First selector |
|---|---|---|---|---|---|
| `heading-order` | moderate | Heading levels should only increase by one | `/reports/challenger-accident?p=committee-concurs-…`, `/press` | 2 | `h4:nth-child(2)` |
| `empty-table-header` | minor | Table header text should not be empty | `/reports/us-ica-2017-russia-elections/full` | 7 | `th:nth-child(1)` |

## Network (report only)

Bluesky's card extractor on 29 production links (the first queue items and every landing): **0 without a title and image.**

External links: 431 unique on the pages read, 80 sampled 400 ms apart, **32 did not answer 200.** A refusal (403, 429) is often the host turning away a script, not a dead link.

| Link | Status | Linked from |
|---|---|---|
| http://2050.nies.go.jp/200606workshop/presentations/4-2Garibaldi.pdf | 404 | `/reports/uk-stern-review/23-supporting-the-transi…` |
| http://data.iea.org/stats/eng/main.html | ENOTFOUND | `/reports/uk-stern-review/8-the-challenge-of-stabi…` |
| http://feedstockreview.ornl.gov/pdf/billion_ton_vision.pdf | ENOTFOUND | `/reports/uk-stern-review/16-accelerating-technolo…` |
| http://hillaiyclinton.com/ | ENOTFOUND | `/reports/us-mueller-report/russian-hacking-and-du…` |
| http://judiciary.senate.gov/hearings/testimony.cfm?id=38428wit_id=7906. | 403 | `/reports/us-senate-cia-torture-report/f-the-eight…` |
| http://mit.edu/globalchange/www/MITJPSPGC_Rpt120.pdf | 404 | `/reports/uk-stern-review/16-accelerating-technolo…` |
| http://putintrnmp.org/ | ENOTFOUND | `/reports/us-mueller-report/role-of-roger-stone` |
| http://twitter.com/@levesoninquiry | 520 | `/reports/uk-leveson-inquiry/chapter-2-the-approach` |
| http://wildprotest.com/ | ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR | `/reports/us-jan6-committee/611-how-the-white-hous…` |
| http://www.abi.org.uk/flooding | 403 | `/reports/uk-stern-review/5-costs-of-climate-chang…` |
| http://www.boemre.gov/adm/budget.html | ENOTFOUND | `/reports/us-deepwater-horizon/full` |
| http://www.ceres.org/news/news_item.php?nid=221 | 404 | `/reports/uk-stern-review/19-adaptation-in-the-dev…` |
| http://www.cru.uea.ac.uk/tiempo/newswatch/report060401.htm | ENOTFOUND | `/reports/uk-stern-review/26-international-support…` |
| http://www.dti.gov.uk/files/file31647.pdf | 410 | `/reports/uk-stern-review/16-accelerating-technolo…` |
| http://www.gechs.org/activities/holmen/Niasse.pdf | ERR_TLS_CERT_ALTNAME_INVALID | `/reports/uk-stern-review/4-implications-of-climat…` |
| http://www.houseofmenthol.com/ | UND_ERR_CONNECT_TIMEOUT | `/reports/us-v-philip-morris/tracking-youth-behavi…` |
| http://www.iea.org/Textbase/work/2006/ghget/Blyth.pdf | 404 | `/reports/uk-stern-review/15-carbon-pricing-and-em…` |
| http://www.internetworldstats.com/stats.htm | 502 | `/reports/uk-stern-review/20-adaptation-in-the-dev…` |
| http://www.london.gov.uk/assembly/reports/environment/frontgardens.pdf | 404 | `/reports/uk-stern-review/19-adaptation-in-the-dev…` |
| http://www.metoffice.com/research/hadleycentre/pubs/brochures | ENOTFOUND | `/reports/uk-stern-review/1-the-science-of-climate…` |
| http://www.oecd.org/dataoecd/57/23/1922648.pdf | 404 | `/reports/uk-stern-review/23-supporting-the-transi…` |
| http://www.olis.oecd.org/olis/2005doc.nsf/43bb6130e5e86e5fc12569fa005d004c/5d1216660b7d8 | 403 | `/reports/uk-stern-review/23-supporting-the-transi…` |
| http://www.pewclimate.org/global-warming-in-depth/all_reports/marketconsequences | 404 | `/reports/uk-stern-review/5-costs-of-climate-chang…` |
| http://www.proventionconsortium.org/goodpractices/ | 523 | `/reports/uk-stern-review/20-adaptation-in-the-dev…` |
| http://www.rics.org/NR/rdonlyres/DFDBBBEB-7F01-42FA-B338-2860945C4DAE/0/Effect_of_floodin… | 403 | `/reports/uk-stern-review/19-adaptation-in-the-dev…` |
| http://www.survas.mdx.ac.uk/pdfs/3anwaral.pdf | ENOTFOUND | `/reports/uk-stern-review/3-how-climate-change-wil…` |
| http://www.ukcip.org.uk/resources/tools/adapt.asp | UND_ERR_CONNECT_TIMEOUT | `/reports/uk-stern-review/19-adaptation-in-the-dev…` |
| http://www.unesco.org/water/wwap | 404 | `/reports/uk-stern-review/3-how-climate-change-wil…` |
| http://www.who.int/heli/risks/climate/climatechange | 404 | `/reports/uk-stern-review/3-how-climate-change-wil…` |
| https://webarchive.nationalarchives.gov.uk/20140122145147/http://www.official-documents.g… | 405 | `/data` |
| https://www.dni.gov/files/documents/ICA_2017_01.pdf | 404 | `/data` |
| https://www.ons.gov.uk/peoplepopulationandcommunity/healthandsocialcare/conditionsanddise… | 404 | `/reports/uk-covid-inquiry-module-2/chapter-8-lear…` |
