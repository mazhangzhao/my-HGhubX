import type { Detail } from "../shared/api/types";
import type { TvContent } from "./model";
import type { TvPart } from "./player/content";

/**
 * 跨页面实例的短时详情缓存（仅内存，不落盘）。
 * 详情在详情页已拉取过一次，透传到播放器后无需再次 api.video；
 * 直接进入播放器（换机推送 / 收藏直达）时也先命中这里，避免重复拉详情。
 * 作用域带 sourceKey + 内容 id + 偏好 revision，TTL 到期自动淘汰。
 */
export type CachedDetail = {
  at: number;
  detail: Detail;
  content: TvContent;
  parts: TvPart[];
};

const TTL_MS = 300_000;
const cache = new Map<string, CachedDetail>();

export function readCachedDetail(scope: string): CachedDetail | null {
  const entry = cache.get(scope);
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) {
    cache.delete(scope);
    return null;
  }
  return entry;
}

export function writeCachedDetail(scope: string, entry: Omit<CachedDetail, "at">): void {
  cache.set(scope, { ...entry, at: Date.now() });
}

export function clearCachedDetail(scope?: string): void {
  if (scope) cache.delete(scope);
  else cache.clear();
}
