// 移动端预览：以 Android 手机 UA + 390x844 视口打开本地 dev server，
// 注入 Tauri 运行时桩（纯浏览器预览，无真实 Tauri 宿主），截首屏与可滚动长图。
// 用法: node scripts/preview-mobile.mjs [url]
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { buildMockInitScript, buildMockLocalLibraryInitScript } from "./mock-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(new URL(import.meta.url))), "..");
const base = process.argv[2] || "http://localhost:1420/";
const outDir = path.join(root, "test-results", "mobile-preview");
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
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
const errors = [];
page.on("pageerror", (e) => {
  errors.push("PAGEERROR: " + e.message + " @ " + (e.filename || "") + ":" + (e.lineno || "") + ":" + (e.colno || "") + "\n" + (e.stack || ""));
});
page.on("console", (m) => {
  errors.push(`CONSOLE[${m.type()}]: ${m.text()} ${m.location()?.url || ""}`);
});
page.on("requestfailed", (r) => errors.push(`REQFAIL ${r.url()} ${r.failure()?.errorText}`));
page.on("response", (r) => { if (r.status() === 404) errors.push(`404 ${r.url()} (${r.request().method()})`); });
page.on("request", (r) => errors.push(`REQ ${r.url().split("/").pop().slice(0, 50)}`));

// 复刻测试用例里的 __TAURI_INTERNALS__ 桩，避免纯浏览器下 getCurrentWindow 读 metadata 崩溃。
await page.addInitScript(buildMockLocalLibraryInitScript());
await page.addInitScript(buildMockInitScript());
await page.addInitScript(() => {
  window.__PREVIEW_CAPTURE__ = [];
  const origErr = window.onerror;
  window.addEventListener("error", (e) => {
    window.__PREVIEW_CAPTURE__.push("error: " + e.message + " @" + (e.filename || "") + ":" + (e.lineno || ":" + (e.colno || "")));
  }, true);
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    window.__PREVIEW_CAPTURE__.push("reject: " + (r && (r.message || String(r))) + " @ " + (r && r.stack ? r.stack.split("\n")[1] : ""));
  }, true);
  // 观测 React 根卸载：拦截 createRoot 后的 unmount
  const origRemove = Element.prototype.remove;
  window.__PREVIEW_ROOT_MOUNTS__ = [];
  // 包装 ReactDOM createRoot，记录挂载/卸载
  const rootEl = document.getElementById("root");
  if (rootEl) {
    new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of [...m.removedNodes]) {
          window.__PREVIEW_CAPTURE__.push("removed: " + (n.tagName || "#text") + "." + (n.className || "").toString().slice(0, 30));
        }
      }
    }).observe(rootEl, { childList: true, subtree: true });
  }
  // 标记 root 上的 React fiber 标识：监听属性/子树变化，检查是否存在 _reactRootContainer
  const scanFiber = () => {
    const r = document.getElementById("root");
    if (r) window.__PREVIEW_CAPTURE__.push("fiber-key: " + Object.keys(r).filter(k => k.startsWith("_react")).join(","));
  };
  setInterval(scanFiber, 300);
  scanFiber();
  // 包装 mock invoke，记录每次命令与返回/异常
  const origInvoke = window.__hgMockInvoke;
  if (origInvoke) {
    window.__hgMockInvoke = function (cmd, args) {
      const start = performance.now();
      try {
        const r = origInvoke(cmd, args);
        Promise.resolve(r).then(() => {
          window.__PREVIEW_CAPTURE__.push(`invoke-ok: ${cmd} (${Math.round(performance.now() - start)}ms)`);
        }, (e) => {
          window.__PREVIEW_CAPTURE__.push(`invoke-reject: ${cmd} ${e && e.message}`);
        });
        return r;
      } catch (e) {
        window.__PREVIEW_CAPTURE__.push("invoke-err: " + cmd + " " + (e && e.message));
        throw e;
      }
    };
  }
  // 覆盖核心 invoke，捕获没走 mock 分发的命令
  const core = window.__TAURI_INTERNALS__;
  if (core && typeof core.invoke === "function") {
    const origCore = core.invoke.bind(core);
    core.invoke = function (cmd, args) {
      try {
        const r = origCore(cmd, args);
        Promise.resolve(r).then(() => {}, (e) => {
          window.__PREVIEW_CAPTURE__.push(`core-reject: ${cmd} ${e && e.message}`);
        });
        return r;
      } catch (e) {
        window.__PREVIEW_CAPTURE__.push("core-err: " + cmd + " " + (e && e.message));
        throw e;
      }
    };
  }
});
await page.addInitScript(() => {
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
    async listen() {
      return () => {};
    },
    async emit() {},
  };
  // 事件插件内部：listen/unlisten 需要的本地监听器注册表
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
const earlyProbe = await page.evaluate(() => ({
  root: document.getElementById("root")?.children.length ?? -1,
  agreed: JSON.parse(localStorage.getItem("hghubx_usage_agreement") || "null"),
  bodyChildren: [...document.body.children].map((el) => el.tagName + "#" + (el.id || "") + "." + (el.className || "").toString().slice(0, 30)),
}));
console.log("EARLY", JSON.stringify(earlyProbe));
// 密集轮询 App 卸载瞬间，记录每次 root 子节点标签
for (let i = 0; i < 20; i++) {
  await page.waitForTimeout(150);
  const p = await page.evaluate(() => ({
    root: document.getElementById("root")?.children.length ?? -1,
    rootHtml: document.getElementById("root")?.outerHTML.slice(0, 500),
  }));
  console.log(`POLL${i}`, JSON.stringify(p));
  // 一旦 root 变空，立刻抓 React fiber 内部状态与组件树
  if (p.root === 0 && i === 7) {
    const probe = await page.evaluate(() => {
      const root = document.getElementById("root");
      const fiber = root?._reactRootContainer?._internalRoot?.current
        || root?._reactInternalFiber;
      const walk = (f, depth) => {
        if (!f || depth > 4) return null;
        return {
          name: f.type && (f.type.displayName || f.type.name || (typeof f.type === "string" ? f.type : "?")) || "?",
          state: f.memoizedState ? "state" : "-",
          child: f.child ? walk(f.child, depth + 1) : null,
          sibling: f.sibling ? walk(f.sibling, depth + 1) : null,
        };
      };
      return { fiber: fiber ? walk(fiber, 0) : null, reactVersion: typeof f !== "undefined" };
    });
    console.log("FIBER", JSON.stringify(probe, null, 2));
  }
}
const captured = await page.evaluate(() => window.__PREVIEW_CAPTURE__);
console.log("CAPTURE", JSON.stringify(captured, null, 2));
const missing = await page.evaluate(() => ({
  react: typeof window.React,
  reactDOM: typeof window.ReactDOM,
  rootProto: document.getElementById("root")?.constructor.name,
  hasRootFiber: !!document.getElementById("root")?._reactRootContainer || !!document.getElementById("root")?._reactInternalInstance,
}));
console.log("GLOBALS", JSON.stringify(missing));

// 强制关闭 MD3 主题类，避免分类页固定色板被主题样式覆盖
await page.evaluate(() => {
  document.documentElement.classList.remove("theme-md3", "theme-dynamic");
});

const diag = await page.evaluate(() => ({
  html: document.documentElement.outerHTML.slice(0, 600),
  rootChildren: document.getElementById("root")?.children.length ?? -1,
  startupPanel: !!document.querySelector("#hg-startup-error"),
  startupText: document.querySelector("#hg-startup-error")?.innerText || "",
}));
console.log("DIAG", JSON.stringify(diag, null, 2));

// 监听所有 404/失败请求，定位启动失败的资源
page.on("requestfailed", (r) => errors.push(`REQFAIL ${r.url()} ${r.failure()?.errorText}`));
page.on("response", (r) => { if (r.status() === 404) errors.push(`404 ${r.url()} (${r.request().method()})`); });

const probe = await page.evaluate(() => ({
  ua: navigator.userAgent,
  width: window.innerWidth,
  height: window.innerHeight,
  touch: navigator.maxTouchPoints,
  bodyText: document.body.innerText.slice(0, 300),
  ready: !!window.__HG_STARTUP__,
  tauri: !!window.__TAURI_INTERNALS__,
  rootHtml: document.getElementById("root")?.outerHTML.slice(0, 400),
  bodyChildren: [...document.body.children].map((el) => el.tagName + "#" + (el.id || "") + "." + (el.className || "").toString().slice(0, 30)),
  perf: performance.getEntriesByType("navigation").map((e) => ({ name: e.name, dom: e.domContentLoadedEventEnd, load: e.loadEventEnd, dur: e.duration })),
  failedResources: performance.getEntriesByType("resource")
    .filter((e) => e.responseStatus >= 400 || e.transferSize === 0)
    .map((e) => `${e.name} [status=${e.responseStatus}, size=${e.transferSize}]`),
  allResources: performance.getEntriesByType("resource").map((e) => e.name.split("/").pop().slice(0, 40)),
}));
console.log("PROBE", JSON.stringify(probe, null, 2));

await page.screenshot({ path: path.join(outDir, "mobile-agreement.png"), fullPage: false });

// 勾选协议复选框，进入主界面
const checkbox = page.locator('[role="checkbox"], input[type="checkbox"]').first();
if (await checkbox.count()) {
  await checkbox.click();
  await page.waitForTimeout(300);
  const accept = page.locator('button[data-tv-focus="agreement-accept"], .hg-agreement-accept').first();
  if (await accept.count() && await accept.isEnabled()) {
    await accept.click();
    await page.waitForTimeout(2000);
  }
}

const after = await page.evaluate(() => ({
  bodyText: document.body.innerText.slice(0, 300),
  url: location.href,
}));
console.log("AFTER", JSON.stringify(after, null, 2));

await page.screenshot({ path: path.join(outDir, "mobile-home.png"), fullPage: false });

// 依次截取底部导航各标签页
const tabs = ["搜索", "分类", "我的"];
for (const label of tabs) {
  const btn = page.locator(`nav [role="tab"], nav button, .mobile-tab-bar button, [data-tab]`).filter({ hasText: label }).first();
  const n = await btn.count();
  console.log("TAB", label, "count=" + n);
  if (n) {
    await btn.click();
    await page.waitForTimeout(1000);
    const shot = path.join(outDir, `mobile-${label}.png`);
    await page.screenshot({ path: shot, fullPage: false });
    console.log("SHOT", shot);
  }
}

const full = path.join(outDir, "mobile-home-full.png");
await page.screenshot({ path: full, fullPage: true });
console.log("SHOT", full);

// 在分类页第二行 tab 区模拟下滑手势，验证展开三列分类网格
const catBtn = page.locator(`nav [role="tab"], nav button, .mobile-tab-bar button, [data-tab]`).filter({ hasText: "分类" }).first();
if (await catBtn.count()) {
  await catBtn.click();
  await page.waitForTimeout(800);
  // 网格布局首屏
  await page.screenshot({ path: path.join(outDir, "mobile-分类网格.png"), fullPage: false });
  const strip = page.locator(".ios-channel-tab-strip").first();
  if (await strip.count()) {
    const box = await strip.boundingBox();
    if (box) {
      const sx = box.x + box.width / 2;
      const sy = box.y + box.height / 2;
      await page.touchscreen.tap(sx, sy);
      await page.dispatchEvent(".ios-channel-tab-strip", "touchstart", { touches: [{ clientX: sx, clientY: sy, identifier: 0 }] });
      await page.dispatchEvent(".ios-channel-tab-strip", "touchend", { changedTouches: [{ clientX: sx, clientY: sy + 90, identifier: 0 }] });
      await page.waitForTimeout(500);
      const gridShot = path.join(outDir, "mobile-分类展开.png");
      await page.screenshot({ path: gridShot, fullPage: false });
      console.log("SHOT", gridShot);
    }
  }
  // 点击布局切换按钮，切到列表布局（先关闭展开遮罩，避免遮罩拦截点击）
  await page.locator(".category-expand-mask").first().click({ force: true }).catch(() => {});
  await page.waitForTimeout(300);
  const layoutBtn = page.locator(".ios-layout-toggle").first();
  if (await layoutBtn.count()) {
    await layoutBtn.click();
    await page.waitForTimeout(600);
    const listShot = path.join(outDir, "mobile-分类列表.png");
    await page.screenshot({ path: listShot, fullPage: false });
    console.log("SHOT", listShot);
  }
}

console.log("ERRORS", JSON.stringify(errors.slice(0, 15), null, 2));
await browser.close();
