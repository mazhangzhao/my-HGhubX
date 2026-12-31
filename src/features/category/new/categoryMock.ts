import type { Post, Paged, VideoCard } from "../../../shared/api/types";

/**
 * DEV 浏览器预览专用：纯 Web 宿主（无 Tauri 桥接）下没有真实源，分类列表拿不到数据。
 * 这里注入一组本地示例频道与分页数据，仅用于在浏览器里复验分类 UI、分页条与跳页交互。
 *
 * 注意：`import.meta.env.DEV` 在正式 `vite build` 时为 false，本模块的数据不会进生产包；
 * Tauri 原生 WebView 下 isWebHost 为 false，也不会触发 mock，真实链路不受影响。
 */
import { isWebHost } from "../../../shared/api/api";

export const isCategoryMock = import.meta.env.DEV && isWebHost;

/** mock 分页的总页数（便于复验上下页 / 输入页码跳转）。 */
export const MOCK_TOTAL_PAGES = 5;

type MockChannelSeed = {
  id: string;
  label: string;
  kind: "video" | "post" | "feed";
};

/** 注入到分类条上的示例频道（feed/posts 仍由壳侧现有频道承担，这里补几条视频分类）。 */
export function mockCategoryChannels(): MockChannelSeed[] {
  return [
    { id: "mock:latest", label: "最新更新", kind: "video" },
    { id: "mock:hot", label: "热门榜单", kind: "video" },
    { id: "mock:finished", label: "已完结", kind: "video" },
  ];
}

const PALETTE: Array<[string, string]> = [
  ["#5b8def", "#7f6ce0"],
  ["#e0669a", "#e8915f"],
  ["#2fbf9b", "#3f96c8"],
  ["#8d7bf0", "#c068c8"],
  ["#e8855f", "#d94f6b"],
  ["#3aa1c4", "#43c797"],
];

function mockCover(seed: number, title: string): string {
  const [c1, c2] = PALETTE[seed % PALETTE.length];
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='300' height='420'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='${c1}'/><stop offset='1' stop-color='${c2}'/>` +
    `</linearGradient></defs>` +
    `<rect width='100%' height='100%' fill='url(#g)'/>` +
    `<text x='50%' y='48%' fill='rgba(255,255,255,.92)' font-size='22' font-family='sans-serif' text-anchor='middle'>${title}</text>` +
    `<text x='50%' y='60%' fill='rgba(255,255,255,.6)' font-size='14' font-family='sans-serif' text-anchor='middle'>示例封面</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function mockVideo(channelLabel: string, page: number, index: number, size: number): VideoCard {
  const id = (page - 1) * size + index + 1;
  const title = `${channelLabel} · 示例影片 ${id}`;
  return {
    id,
    title,
    cover: mockCover(id, title),
    cover_fallbacks: [],
    tags: ["示例", channelLabel],
    score: 7 + (id % 30) / 10,
    episode_count: (id % 24) + 1,
    total_episodes: 24 + (id % 40),
    hot: (id % 50) * 1000,
    like_count: (id % 30) * 213,
    collect_count: (id % 20) * 97,
    comment_count: (id % 12) * 31,
    is_original: id % 2,
    is_finished: id % 3 === 0,
    duration: 1200 + (id % 40) * 60 + (id * 13) % 60,
    author: { id: id, name: `示例作者 ${id % 8 + 1}` },
  };
}

function mockPost(channelLabel: string, page: number, index: number, size: number): Post {
  const id = (page - 1) * size + index + 1;
  const title = `${channelLabel} · 示例帖子 ${id}`;
  return {
    id,
    title,
    desc: "这是浏览器预览用的本地示例帖子，正式构建不会注入。",
    cover: mockCover(id, title),
    cover_fallbacks: [],
    tags: ["示例", channelLabel],
    hot: (id % 40) * 130,
  };
}

/** 生成指定频道、页码的 mock 分页数据。 */
export function mockCategoryPage(
  channelKind: "video" | "post" | "feed",
  channelLabel: string,
  page: number,
  size: number,
): Paged<VideoCard | Post> {
  const safePage = Math.max(1, Math.min(page, MOCK_TOTAL_PAGES));
  const items = Array.from({ length: size }, (_, i) =>
    channelKind === "post"
      ? mockPost(channelLabel, safePage, i, size)
      : mockVideo(channelLabel, safePage, i, size),
  );
  return {
    items,
    pagination: { page: safePage, pages: MOCK_TOTAL_PAGES, size, total: MOCK_TOTAL_PAGES * size },
  };
}
