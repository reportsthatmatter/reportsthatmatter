/* Report tables on phones.
 *
 * A table wider than a phone scrolls inside itself (assets/styles.css). A region that scrolls must be reachable by
 * keyboard (axe scrollable-region-focusable, WCAG 2.1.1), so a table that does overflow joins the tab order; one
 * that fits is left alone. Its table role is kept: only tabindex changes. Rechecked when the window resizes, since
 * turning a phone round can make a table fit.
 */
// @ts-check

const mark = () => {
  for (const table of document.querySelectorAll(".prose table")) {
    if (table.scrollWidth > table.clientWidth + 1) table.setAttribute("tabindex", "0");
    else table.removeAttribute("tabindex");
  }
};

mark();
addEventListener("resize", mark);
