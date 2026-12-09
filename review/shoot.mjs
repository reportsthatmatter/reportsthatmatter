// Phone screenshots of /progress for the as31 review (delete review/ before merging).
import { chromium, devices, webkit } from "playwright";
const base = process.argv[2] ?? "http://localhost:3112";
for (const [name, engine, device] of [["iphone13", webkit, devices["iPhone 13"]], ["pixel7", chromium, devices["Pixel 7"]], ["320", chromium, { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }]]) {
  const browser = await engine.launch();
  const page = await (await browser.newContext(device)).newPage();
  await page.goto(`${base}/progress`, { waitUntil: "networkidle" });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(`${name}: horizontal overflow ${overflow}px`);
  if (name !== "320") {
    await page.screenshot({ path: `review/progress-${name}-top.png` });
    await page.locator("#in-preparation").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `review/progress-${name}-preparing.png` });
  }
  await browser.close();
}
