// Photographs the real chart from the website, so Telegram gets the same image.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";

let queue: Promise<unknown> = Promise.resolve();

// One browser at a time, to save memory.
export function siteShot(target: string | Record<string, string>): Promise<Uint8Array<ArrayBuffer> | null> {
  const run = queue.then(() => takeShot(target));
  queue = run.catch(() => {});
  return run;
}

async function takeShot(target: string | Record<string, string>): Promise<Uint8Array<ArrayBuffer> | null> {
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
    const params = typeof target === "string" ? { patternId: target } : target;
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
        // load only a little pattern history, so the page opens fast on a small server
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const u = new URL(request.url());
      if (!u.pathname.endsWith("/patterns/history")) return void request.continue();
      u.searchParams.set("limit", u.searchParams.has("symbol") ? "100" : "20");
      void request.continue({ url: u.href });
    });
    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 90_000 });
    const chart = await page.waitForSelector(".pc-inline-detail .pc-chart canvas", { visible: true, timeout: 90_000 });
    if (!chart) return null;
    await new Promise((r) => setTimeout(r, 3000)); // let candles and labels paint
    const box = await page.$(".pc-inline-detail .pc-chart");
        if (!box) return null;
    // dark label text on the white chart, and no emoji (the server has no emoji font)
    await page.addStyleTag({ content: '.pc-chart div[style*="z-index: 3"]{color:#142235 !important;background:rgba(255,255,255,.9) !important}' });
    await page.evaluate(`document.querySelectorAll('.pc-chart div').forEach(d => { if (!d.children.length) d.textContent = d.textContent.replace('🕒 ', ''); })`);
    return new Uint8Array(await box.screenshot({ type: "png" }));
  } catch (e) {
    console.warn("[site shot] failed:", e instanceof Error ? e.message : String(e));
    return null;
  } finally {
    await browser?.close();
  }
}

// One Telegram message: chart image with the alert text as its caption. false = send text only.
export async function sendAlertPhoto(
  slug: string | null,
  tf: string,
  html: string,
  backup: () => Uint8Array<ArrayBuffer>
): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN ?? "";
  const chat = process.env.TELEGRAM_CHAT_ID ?? "";
  if (!token || !chat) return false;
  try {
    const image = (slug ? await siteShot({ symbol: slug, tf }) : null) ?? backup();
    for (let attempt = 1; attempt <= 2; attempt++) {
      const form = new FormData();
      form.append("chat_id", chat);
      form.append("caption", html);
      form.append("parse_mode", "HTML");
      form.append("photo", new Blob([image], { type: "image/png" }), "pattern.png");
      const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return true;
      const error = await res.text();
      console.warn(`[alert image] Telegram HTTP ${res.status}: ${error}`);
      if (res.status !== 429) return false;
      // Telegram says "too fast": wait, then try once more
      const wait = Number(/"retry_after":(\d+)/.exec(error)?.[1] ?? 5);
      await new Promise((r) => setTimeout(r, Math.min(wait, 60) * 1000));
    }
    return false;
  } catch (e) {
    console.warn("[alert image] failed:", e instanceof Error ? e.message : String(e));
    return false;
  }
}
