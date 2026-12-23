// Photographs the real chart from the website, so Telegram gets the same image.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";

let queue: Promise<unknown> = Promise.resolve();

// One browser at a time, to save memory.
export function siteShot(patternId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const run = queue.then(() => takeShot(patternId));
  queue = run.catch(() => {});
  return run;
}

async function takeShot(patternId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const site = process.env.SITE_URL;
  if (!site) return null;
  let browser;
  try {
    browser = await puppeteer.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true,
      defaultViewport: { width: 420, height: 900, deviceScaleFactor: 2 },
    });
    const page = await browser.newPage();
    await page.emulateTimezone("Asia/Kolkata");
    const url = new URL(site);
    url.searchParams.set("patternId", patternId);
    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 60_000 });
    const chart = await page.waitForSelector(".pc-inline-detail .pc-chart canvas", { visible: true, timeout: 60_000 });
    if (!chart) return null;
    await new Promise((r) => setTimeout(r, 3000)); // let candles and labels paint
    const box = await page.$(".pc-inline-detail .pc-chart");
    if (!box) return null;
    return new Uint8Array(await box.screenshot({ type: "png" }));
  } catch (e) {
    console.warn("[site shot] failed:", e instanceof Error ? e.message : String(e));
    return null;
  } finally {
    await browser?.close();
  }
}
