/* Report tables on phones.
 *
 * A table wider than a phone scrolls inside itself (assets/styles.css). A region that scrolls must be reachable by
 * keyboard (axe scrollable-region-focusable, WCAG 2.1.1), so a table that does overflow joins the tab order; one
 * that fits is left alone. Its table role is kept: only tabindex changes. Measured again once fonts and images have
 * loaded (a font swap can widen a table) and on resize (turning a phone round can make one fit), at most once a
 * frame, all reads before any write: Southport's /full has 51 tables.
 */
// @ts-check

let queued = false;

const mark = () => {
  queued = false;
  const tables = [...document.querySelectorAll(".prose table")];
  const overflows = tables.map((table) => table.scrollWidth > table.clientWidth + 1);
  tables.forEach((table, i) => {
    if (overflows[i]) table.setAttribute("tabindex", "0");
    else table.removeAttribute("tabindex");
  });
};

const schedule = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(mark);
};

mark();
document.fonts?.ready.then(schedule);
addEventListener("load", schedule);
addEventListener("resize", schedule);
