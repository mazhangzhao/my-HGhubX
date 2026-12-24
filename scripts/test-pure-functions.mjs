#!/usr/bin/env node
// 纯函数回归：qualityPolicy（画质/流选择）、内容解析（detail/分集/片段）、取流归一化。
// 不拉起完整应用，只在无头浏览器内加载纯函数模块并在页面侧断言，node 侧汇总报告。
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { allocLoopbackPort } from "./fixtures/vite-port.mjs";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let vite, browser;

try {
  vite = await createServer({ root, server: { host: "127.0.0.1", port: await allocLoopbackPort(), strictPort: false } });
  await vite.listen();
  const origin = vite.resolvedUrls.local[0];

  let executablePath = process.env.BROWSER_EXECUTABLE;
  if (!executablePath) {
    const candidates = [
      "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ];
    for (const candidate of candidates) {
      if (await access(candidate).then(() => true, () => false)) {
        executablePath = candidate;
        break;
      }
    }
  }
  browser = await chromium.launch({ headless: true, executablePath: executablePath || chromium.executablePath() });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.route("**/*", (route) => {
    const target = new URL(route.request().url());
    return target.origin === new URL(origin).origin ? route.continue() : route.abort();
  });

  await page.goto(new URL("/tests/pure-functions.html", origin).href, { waitUntil: "networkidle" });
  await page.waitForFunction(
    () => (document.querySelector("#results")?.textContent || "").trim().startsWith("{"),
    null,
    { timeout: 10_000 },
  );

  const report = await page.evaluate(() => (window).__pureTestReport);
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  assert.ok(report, "pure-function report was not produced");

  for (const entry of report.results) {
    if (!entry.passed) assert.fail(`${entry.name}: ${entry.error ?? "failed"}`);
  }
  assert.equal(report.failed, 0, `${report.failed} pure-function case(s) failed`);

  console.log(`PASS: ${report.passed} pure-function cases (qualityPolicy / content parsing / stream normalization)`);
  await context.close();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await vite?.close();
}
