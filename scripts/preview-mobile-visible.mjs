// 可见移动端预览：Android 手机 UA + 390x844 视口，打开系统 Chrome 窗口并注入 Tauri 桩/mock。
// 用法: node scripts/preview-mobile-visible.mjs [url]
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildMockInitScript, buildMockLocalLibraryInitScript } from "./mock-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const base = process.argv[2] || "http://127.0.0.1:1420/";

const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.BROWSER_EXECUTABLE || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
});

const page = await context.newPage();
await page.addInitScript(buildMockLocalLibraryInitScript());
await page.addInitScript(buildMockInitScript());
await page.addInitScript(() => {
  try {
    localStorage.setItem(
      "hghubx_usage_agreement",
      JSON.stringify({ version: "2026-11-15-v1", accepted: true, acceptedAt: new Date().toISOString() }),
    );
  } catch {}
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: (cb) => {
      const id = Math.floor(Math.random() * 1e9);
      window.__TAURI_CB__ = window.__TAURI_CB__ || {};
      window.__TAURI_CB__[id] = cb;
      return id;
    },
    unregisterCallback: () => {},
    async invoke(command, args = {}) {
      return window.__hgMockInvoke(command, args);
    },
    async listen() { return () => {}; },
    async emit() {},
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    listeners: {},
    registerListener(event, eventId, cb) {
      this.listeners[`${event}::${eventId}`] = cb;
    },
    unregisterListener(event, eventId) {
      delete this.listeners[`${event}::${eventId}`];
    },
  };
});

await page.goto(base, { waitUntil: "load", timeout: 30000 });
await page.waitForTimeout(2500);
console.log(`Mobile preview opened: ${base}`);

await new Promise(() => {});
