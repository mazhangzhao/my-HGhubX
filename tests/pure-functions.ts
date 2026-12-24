// 纯函数回归：不依赖浏览器/DOM/Tauri IPC，只断言 qualityPolicy、内容解析与取流归一化。
// 报告写入 #results 与 window.__pureTestReport，由 scripts/test-pure-functions.mjs 读取并在 node 侧断言。
import {
  resolveTvResume,
  detailContent,
  videoParts,
  postParts,
  playStreams,
  failureMessage,
  type TvPart,
} from "../src/tv/player/content";
import type { Detail, PlayInfo, Post } from "../src/shared/api/types";
import {
  sanitizePlayQualities,
  resolveQualityPlan,
  resolvePreferredStreamUrl,
  pickFallbackQuality,
  formatQualitySwitchedMessage,
  AUTO_QUALITY_ID,
  LEGACY_HD_QUALITY_ID,
  LEGACY_SD_QUALITY_ID,
} from "../src/features/playback/qualityPolicy";

type ReportEntry = { name: string; passed: boolean; error?: string };
const results: ReportEntry[] = [];

function test(name: string, run: () => void): void {
  try {
    run();
    results.push({ name, passed: true });
  } catch (error) {
    results.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
  }
}

function eq<T>(actual: T, expected: T, message?: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message ?? "eq"}: got ${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`);
  }
}

function ok(value: unknown, message?: string): void {
  if (!value) throw new Error(message ?? "expected truthy");
}

function throws(fn: () => unknown, message?: string): void {
  try {
    fn();
  } catch {
    return;
  }
  throw new Error(message ?? "expected function to throw");
}

// ── resolveTvResume ────────────────────────────────────────────────────────
const parts: TvPart[] = [
  { id: "1", label: "第1集", duration: 100 },
  { id: "2", label: "第2集", duration: 120 },
  { id: "3", label: "第3集", duration: 140 },
];

test("resolveTvResume: no progress resumes from first part", () => {
  const r = resolveTvResume(parts, "video:7");
  eq(r.firstPart, "1");
  eq(r.resumeSeconds, 0);
  eq(r.resumable, false);
  eq(r.nextPart, undefined);
});

test("resolveTvResume: matching unfinished part resumes at saved seconds", () => {
  const r = resolveTvResume(parts, "video:7", {
    key: "video:7", content: { kind: "video", id: 7, title: "", cover: "", tags: [], hot: 0 },
    part: "2", seconds: 40, duration: 100, updatedAt: 0,
  });
  eq(r.firstPart, "2");
  eq(r.resumeSeconds, 40);
  eq(r.resumable, true);
  eq(r.nextPart, undefined);
});

test("resolveTvResume: finished part advances to next episode", () => {
  const r = resolveTvResume(parts, "video:7", {
    key: "video:7", content: { kind: "video", id: 7, title: "", cover: "", tags: [], hot: 0 },
    part: "1", seconds: 98, duration: 100, updatedAt: 0,
  });
  eq(r.firstPart, "2");
  eq(r.resumeSeconds, 0);
  ok(r.nextPart);
  eq(r.nextPart?.id, "2");
});

test("resolveTvResume: finished last part stays on last episode", () => {
  const r = resolveTvResume(parts, "video:7", {
    key: "video:7", content: { kind: "video", id: 7, title: "", cover: "", tags: [], hot: 0 },
    part: "3", seconds: 139, duration: 140, updatedAt: 0,
  });
  eq(r.firstPart, "3");
  eq(r.nextPart, undefined);
});

test("resolveTvResume: mismatched progress key is ignored", () => {
  const r = resolveTvResume(parts, "video:7", {
    key: "video:8", content: { kind: "video", id: 8, title: "", cover: "", tags: [], hot: 0 },
    part: "2", seconds: 40, duration: 100, updatedAt: 0,
  });
  eq(r.resumable, false);
  eq(r.firstPart, "1");
});

// ── detailContent ───────────────────────────────────────────────────────────
test("detailContent: video detail maps title, cover, tags, score and counts", () => {
  const base = { kind: "video" as const, id: 7, title: "旧标题", cover: "old.jpg", tags: [], hot: 10 };
  const detail = {
    id: 7, title: " 新标题 ", description: "简介", cover: "new.jpg", cover_fallbacks: ["a.jpg"],
    tags: ["都市"], score: 9.2, episode_count: 24,
    counts: { collect: 1, comment: 1, hot: 88, like: 1 },
  } as unknown as Detail;
  const out = detailContent(base, detail);
  eq(out.title, "新标题");
  eq(out.cover, "new.jpg");
  eq(out.coverFallbacks, ["a.jpg"]);
  eq(out.description, "简介");
  eq(out.score, 9.2);
  eq(out.episodeCount, 24);
  eq(out.hot, 88);
  eq(out.metadataState, "ready");
});

test("detailContent: missing incoming title falls back to base title", () => {
  const base = { kind: "video" as const, id: 7, title: "旧标题", cover: "old.jpg", tags: [], hot: 10 };
  const out = detailContent(base, { id: 7, title: "", description: "", cover: "", tags: [], score: 0, episode_count: 0, counts: { collect: 0, comment: 0, hot: 0, like: 0 } } as unknown as Detail);
  eq(out.title, "旧标题");
});

test("detailContent: post maps desc and hot from counts", () => {
  const base = { kind: "post" as const, id: 9, title: "", cover: "", tags: [], hot: 5 };
  const out = detailContent(base, { id: 9, title: "p", desc: "正文", cover: "c.jpg", tags: [], counts: { hot: 7 } } as unknown as Post);
  eq(out.description, "正文");
  eq(out.hot, 7);
});

// ── videoParts ──────────────────────────────────────────────────────────────
test("videoParts: sorts, dedups and drops invalid episode numbers", () => {
  const detail = {
    id: 1, title: "", description: "", cover: "", tags: [], score: 0, episode_count: 0,
    episodes: [
      { ep_num: 3, title: "第三集", duration: 120, status: 1 },
      { ep_num: 1, title: "第1集", duration: 100, status: 1 },
      { ep_num: 1, title: "重复集", duration: 100, status: 1 },
      { ep_num: 2, title: "", duration: 110, status: 1 },
      { ep_num: 0, title: "无效", duration: 1, status: 1 },
      { ep_num: 1.5, title: "小数", duration: 1, status: 1 },
    ],
    counts: { collect: 0, comment: 0, hot: 0, like: 0 },
  } as unknown as Detail;
  const partsOut = videoParts(detail);
  eq(partsOut.map((p) => p.id), ["1", "2", "3"]);
  ok(partsOut.every((p) => typeof p.label === "string" && p.label.length > 0));
});

test("videoParts: synthesizes episodes from episode_count when episodes absent", () => {
  const detail = {
    id: 1, title: "", description: "", cover: "", tags: [], score: 0, episode_count: 3, episodes: [],
    counts: { collect: 0, comment: 0, hot: 0, like: 0 },
  } as unknown as Detail;
  const partsOut = videoParts(detail);
  eq(partsOut.map((p) => p.id), ["1", "2", "3"]);
});

// ── postParts ───────────────────────────────────────────────────────────────
test("postParts: keeps valid segments, drops empty urls and dedups", () => {
  const partsOut = postParts([
    { index: 0, url: "" },
    { index: 2, url: "http://a/2.mp4" },
    { index: 2, url: "http://a/dup.mp4" },
    { index: 1, url: "http://a/1.mp4" },
    { index: 1.2, url: "http://a/x.mp4" },
  ]);
  eq(partsOut.map((p) => p.id).sort(), ["1", "2"]);
  ok(partsOut.every((p) => typeof p.label === "string" && p.label.length > 0));
});

// ── playStreams ─────────────────────────────────────────────────────────────
test("playStreams: normalizes main and hevc streams on matching identity", () => {
  const info = {
    id: 10, ep: 1, duration: 1, title: "",
    video_url: "http://x/main.mp4", video_url_hevc: "http://x/hevc.mp4",
  } as PlayInfo;
  const streams = playStreams(info, 10, "1");
  eq(streams.main, "http://x/main.mp4");
  eq(streams.hevc, "http://x/hevc.mp4");
});

test("playStreams: throws when identity mismatches", () => {
  throws(() => playStreams({ id: 11, ep: 1, duration: 1, title: "", video_url: "http://x/main.mp4" } as PlayInfo, 10, "1"));
});

test("playStreams: throws when no playable stream exists", () => {
  throws(() => playStreams({ id: 10, ep: 1, duration: 1, title: "" } as PlayInfo, 10, "1"));
});

// ── failureMessage ──────────────────────────────────────────────────────────
test("failureMessage: extracts Error message, string, else fallback", () => {
  eq(failureMessage(new Error("boom"), "fallback"), "boom");
  eq(failureMessage("plain", "fallback"), "plain");
  eq(failureMessage(123, "fallback"), "fallback");
});

// ── sanitizePlayQualities ───────────────────────────────────────────────────
test("sanitizePlayQualities: drops invalid and dedups by id", () => {
  const out = sanitizePlayQualities([
    { id: " hd ", label: "高清", url: " http://a/hd ", width: 1920, height: 1080, bandwidth: 2_000_000, badge: "BD" },
    { id: "sd", label: "标清", url: "http://a/sd" },
    { id: "sd", label: "标清重复", url: "http://a/sd2" },
    { id: "auto", label: "自动", url: "http://a/auto", isAuto: true },
    { id: "", label: "x", url: "http://a/x" },
  ]);
  eq(out.map((q) => q.id), ["hd", "sd", "auto"]);
  eq(out[0].url, "http://a/hd");
  eq(out[0].badge, "BD");
  eq(out[1].url, "http://a/sd");
  eq(out[2].isAuto, true);
});

// ── resolveQualityPlan: declared ──────────────────────────────────────────────
const declaredQualities = [
  { id: "auto", label: "自动", url: "http://a/auto", isAuto: true },
  { id: "sd", label: "标清", url: "http://a/sd", height: 480 },
  { id: "hd", label: "高清", url: "http://a/hd", height: 1080 },
];

test("resolveQualityPlan: declared non-hevc picks auto option", () => {
  const plan = resolveQualityPlan({ qualities: declaredQualities, preferHevc: false });
  eq(plan.mode, "declared");
  ok(plan.active?.isAuto);
  eq(plan.url, "http://a/auto");
  eq(plan.canSwitch, true);
});

test("resolveQualityPlan: declared hevc preference picks highest non-auto", () => {
  const plan = resolveQualityPlan({ qualities: declaredQualities, preferHevc: true });
  eq(plan.active?.id, "hd");
  eq(plan.url, "http://a/hd");
});

test("resolveQualityPlan: selected quality id is honored", () => {
  const plan = resolveQualityPlan({ qualities: declaredQualities, preferHevc: true, selectedQualityId: "sd" });
  eq(plan.active?.id, "sd");
  eq(plan.url, "http://a/sd");
});

test("resolveQualityPlan: failed quality ids are excluded from active pool", () => {
  const plan = resolveQualityPlan({ qualities: declaredQualities, preferHevc: true, failedQualityIds: ["hd"] });
  eq(plan.active?.id, "sd");
});

// ── resolveQualityPlan: legacy ──────────────────────────────────────────────
test("resolveQualityPlan: legacy two-stream picks HD under hevc preference", () => {
  const plan = resolveQualityPlan({
    mainUrl: "http://a/main.mp4", hevcUrl: "http://a/hevc.mp4", preferHevc: true,
    legacyLabels: { hd: "高清", sd: "标清" },
  });
  eq(plan.mode, "legacy");
  eq(plan.active?.id, LEGACY_HD_QUALITY_ID);
  eq(plan.url, "http://a/hevc.mp4");
  eq(plan.canSwitch, true);
});

test("resolveQualityPlan: legacy honors selected SD and falls back without hevc", () => {
  const plan = resolveQualityPlan({
    mainUrl: "http://a/main.mp4", hevcUrl: "http://a/hevc.mp4", preferHevc: false, selectedQualityId: LEGACY_SD_QUALITY_ID,
    legacyLabels: { hd: "高清", sd: "标清" },
  });
  eq(plan.active?.id, LEGACY_SD_QUALITY_ID);
  eq(plan.url, "http://a/main.mp4");
});

// ── resolveQualityPlan: HLS ──────────────────────────────────────────────────
test("resolveQualityPlan: HLS master yields auto plus tier options", () => {
  const plan = resolveQualityPlan({
    mainUrl: "http://a/master.m3u8", preferHevc: false,
    hlsLevels: [
      { index: 0, width: 640, height: 360, bitrate: 400_000 },
      { index: 1, width: 1920, height: 1080, bitrate: 1_800_000 },
    ],
  });
  eq(plan.mode, "hls");
  eq(plan.options.length, 3);
  ok(plan.active?.isAuto);
  eq(plan.url, "http://a/master.m3u8");
  eq(plan.hlsLevel, -1);
});

// ── resolveQualityPlan: single / empty ───────────────────────────────────────
test("resolveQualityPlan: single stream is not switchable", () => {
  const plan = resolveQualityPlan({ mainUrl: "http://a/single.mp4", preferHevc: false });
  eq(plan.mode, "single");
  eq(plan.options.length, 1);
  eq(plan.canSwitch, false);
  eq(plan.url, "http://a/single.mp4");
});

test("resolveQualityPlan: no stream returns empty single plan", () => {
  const plan = resolveQualityPlan({ preferHevc: false });
  eq(plan.mode, "single");
  eq(plan.url, "");
  eq(plan.active, null);
  eq(plan.canSwitch, false);
});

test("resolvePreferredStreamUrl: returns active stream url", () => {
  const url = resolvePreferredStreamUrl({ mainUrl: "http://a/main.mp4", hevcUrl: "http://a/hevc.mp4", preferHevc: true });
  eq(url, "http://a/hevc.mp4");
});

// ── pickFallbackQuality ─────────────────────────────────────────────────────
test("pickFallbackQuality: legacy HD falls back to SD and disables hevc", () => {
  const plan = resolveQualityPlan({
    mainUrl: "http://a/main.mp4", hevcUrl: "http://a/hevc.mp4", preferHevc: true,
    legacyLabels: { hd: "高清", sd: "标清" },
  });
  const fallback = pickFallbackQuality(plan);
  ok(fallback);
  eq(fallback!.fallback.id, LEGACY_SD_QUALITY_ID);
  eq(fallback!.disablePreferHevc, true);
  ok(fallback!.message.length > 0);
});

test("pickFallbackQuality: never bounces upward from auto ABR", () => {
  const plan = resolveQualityPlan({ qualities: declaredQualities, preferHevc: false });
  eq(pickFallbackQuality(plan), null);
});

test("pickFallbackQuality: declared HD prefers auto ABR as fallback", () => {
  const plan = resolveQualityPlan({ qualities: declaredQualities, preferHevc: true, selectedQualityId: "hd" });
  const fallback = pickFallbackQuality(plan);
  ok(fallback);
  eq(fallback!.fallback.id, "auto");
  eq(fallback!.disablePreferHevc, false);
});

test("pickFallbackQuality: declared HD with no auto falls back to a lower tier", () => {
  const noAuto = [
    { id: "sd", label: "标清", url: "http://a/sd", height: 480 },
    { id: "hd", label: "高清", url: "http://a/hd", height: 1080 },
  ];
  const plan = resolveQualityPlan({ qualities: noAuto, preferHevc: true, selectedQualityId: "hd" });
  const fallback = pickFallbackQuality(plan);
  ok(fallback);
  eq(fallback!.fallback.id, "sd");
  eq(fallback!.disablePreferHevc, false);
});

test("pickFallbackQuality: single option has no alternative", () => {
  const plan = resolveQualityPlan({ mainUrl: "http://a/single.mp4", preferHevc: false });
  eq(pickFallbackQuality(plan), null);
});

// ── formatQualitySwitchedMessage ─────────────────────────────────────────────
test("formatQualitySwitchedMessage: legacy and declared produce non-empty labels", () => {
  const legacyHd = resolveQualityPlan({
    mainUrl: "http://a/main.mp4", hevcUrl: "http://a/hevc.mp4", preferHevc: true,
    legacyLabels: { hd: "高清", sd: "标清" },
  });
  ok(formatQualitySwitchedMessage(legacyHd.active!, "legacy").length > 0);
  const legacySd = resolveQualityPlan({
    mainUrl: "http://a/main.mp4", hevcUrl: "http://a/hevc.mp4", preferHevc: false,
    legacyLabels: { hd: "高清", sd: "标清" },
  });
  ok(formatQualitySwitchedMessage(legacySd.active!, "legacy").length > 0);
  const declared = resolveQualityPlan({ qualities: declaredQualities, preferHevc: true });
  const msg = formatQualitySwitchedMessage(declared.active!, "declared");
  ok(msg.length > 0);
  ok(declared.active!.id !== AUTO_QUALITY_ID);
});

const report = { passed: results.filter((r) => r.passed).length, failed: results.filter((r) => !r.passed).length, results };
document.querySelector("#results")!.textContent = JSON.stringify(report, null, 2);
(window as unknown as { __pureTestReport: typeof report }).__pureTestReport = report;
