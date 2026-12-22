// 移动端实时预览：启动一个带移动端上下文的 Chromium 窗口，直连正在运行的 Vite dev server。
// - Android 14 手机 UA、390x844、触屏、DPR 2
// - 注入 Tauri 运行时桩（纯浏览器预览，无真实 Tauri 宿主），并预写已同意协议
// - Vite HMR 保持生效：改前端代码后窗口内自动热更新
// 用法: node scripts/preview-live.mjs [devUrl]
import { chromium } from "playwright-core";
import { buildMockInitScript, buildMockLocalLibraryInitScript } from "./mock-data.mjs";

const base = process.argv[2] || "http://localhost:1420/";

const browser = await chromium.launch({
  headless: false,
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
});

const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  locale: "zh-CN",
});

const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

// 在任何应用脚本之前注入：mock 分发（整段脚本字符串，不经参数序列化）。
await page.addInitScript(buildMockLocalLibraryInitScript());
await page.addInitScript(buildMockInitScript());
// 注入 Tauri 桩 + 事件插件桩 + 已同意协议。
await page.addInitScript(() => {
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: (cb) => {
      window.__TAURI_CB__ = window.__TAURI_CB__ || {};
      const id = Math.floor(Math.random() * 1e9);
      window.__TAURI_CB__[id] = cb;
      return id;
    },
    unregisterCallback: () => {},
    async invoke(cmd, args) {
      return window.__hgMockInvoke(cmd, args);
    },
    async listen() {
      return () => {};
    },
    async emit() {},
    convertFileSrc(p) {
      return p;
    },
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
  try {
    localStorage.setItem(
      "hghubx_usage_agreement",
      JSON.stringify({ version: "2026-11-15-v1", accepted: true, acceptedAt: new Date().toISOString() }),
    );
  } catch {}
});

await page.goto(base, { waitUntil: "load", timeout: 30000 });
await page.waitForTimeout(6000);

const probe = await page.evaluate(() => ({
  ua: navigator.userAgent,
  width: window.innerWidth,
  height: window.innerHeight,
  touch: navigator.maxTouchPoints,
  bodyText: document.body.innerText.slice(0, 200),
}));
console.log("PROBE", JSON.stringify(probe, null, 2));
console.log("ERRORS", JSON.stringify(errors.slice(0, 10), null, 2));
console.log("预览窗口已打开，保持本进程运行；关闭窗口即退出。");

// 首屏留档，便于离线核对布局。
await page.screenshot({ path: "test-results/mobile-preview/live-home.png", fullPage: false }).catch(() => {});

// 保持进程存活，直到预览窗口被关闭。
await page.waitForEvent("close", { timeout: 0 }).catch(() => {});
await context.close();
await browser.close();
