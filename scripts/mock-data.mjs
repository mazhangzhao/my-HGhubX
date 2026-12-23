// 分类页假数据：预览用的 Tauri invoke mock 注入脚本。
// 仅在浏览器预览桩里注入，不进入正式打包。
// 注意：Playwright addInitScript 的参数会经 JSON 序列化、丢弃函数；
// 因此这里只导出纯数据 + 一段可直接注入页面端的 initScript 字符串。

const VIDEO_TITLES = [
  "星空下的约定", "海岸列车", "城市晚风", "回声长廊", "落叶时节", "云端日记",
  "破晓时分", "林间小道", "潮汐来信", "霓虹街角", "远行的人", "冬日烟火",
  "南风知意", "旧照片里", "半山云雾", "夏夜萤火", "孤帆远影", "巷口梧桐",
  "星光碎片", "雨停之后",
];

const POST_TITLES = [
  "周末漫展记录", "新作观后感", "一份观影清单", "街拍随想", "角色穿搭分享", "幕后花絮整理",
];

const VIDEO_KEYWORDS = ["奇幻", "日常", "悬疑", "恋爱", "科幻", "治愈"];
const VIDEO_STATES = ["连载", "完结", "原创", "推荐"];
const AUTHOR_NAMES = ["南风工作室", "拾光映像", "远山动画", "青柠社", "灯塔出品"];
const POST_AUTHOR_NAMES = ["小夏", "阿澈", "晚晚", "木棉", "北岛"];

// 演示封面：竖屏常规封面；下列频道使用横屏封面，便于测试横版适配。
const PORTRAIT_COVER = "https://p3-novel.byteimg.com/novel-pic/7c52d1329908eca3cc76730a380e0fe9~tplv-shrink:640:0.webp";
const LANDSCAPE_COVER = "https://img1.baidu.com/it/u=234381394,1240217046&fm=253&fmt=auto&app=120&f=JPEG?w=1423&h=800";
const LANDSCAPE_CHANNELS = ["recommend"];

function seedOf(text) {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

function pick(seed, arr) {
  return arr[seed % arr.length];
}

function mockDate(seed) {
  const d = new Date(Date.now() - (seed % 30) * 86400000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function mockVideos(key, size) {
  const useLandscape = LANDSCAPE_CHANNELS.includes(key);
  const out = [];
  for (let i = 0; i < size; i++) {
    const seed = seedOf(`${key}#${i}`);
    const title = pick(seed, VIDEO_TITLES);
    const tags = [pick(seed, VIDEO_KEYWORDS), pick(seed + 1, VIDEO_STATES)];
    out.push({
      id: seed % 1000000 + 1,
      title,
      cover: useLandscape ? LANDSCAPE_COVER : PORTRAIT_COVER,
      cover_fallbacks: [],
      description: `「${title}」演示占位描述，用于分类页预览。`,
      tags,
      score: 8.0 + (seed % 19) / 10,
      episode_count: 1 + (seed % 24),
      total_episodes: 12 + (seed % 30),
      duration: `${12 + (seed % 20)}:${(seed % 59).toString().padStart(2, "0")}`,
      hot: (seed % 90) * 1000 + 500,
      like_count: (seed % 40) * 100,
      collect_count: (seed % 20) * 80,
      comment_count: (seed % 12) * 40,
      is_finished: seed % 3 === 0,
      is_original: seed % 2,
      created_at: mockDate(seed),
      author: { id: seed % 500 + 1, name: pick(seed + 2, AUTHOR_NAMES) },
    });
  }
  return out;
}

function mockPosts(size) {
  const out = [];
  for (let i = 0; i < size; i++) {
    const seed = seedOf(`post#${i}`);
    out.push({
      id: seed % 1000000 + 1,
      title: pick(seed, POST_TITLES),
      desc: "图文帖子占位正文，用于分类页预览。",
      cover: `https://picsum.photos/seed/post-${i}/400/300`,
      cover_fallbacks: [],
      tags: [pick(seed, ["日常", "分享", "推荐", "穿搭"])],
      hot: (seed % 60) * 200 + 100,
      author: { id: seed % 500 + 1, name: pick(seed + 1, POST_AUTHOR_NAMES) },
      counts: { like: (seed % 30) * 60, comment: (seed % 10) * 20, collect: (seed % 15) * 50 },
    });
  }
  return out;
}

function mockTopics() {
  return [
    { id: 101, title: "本周新番合集", slug: "weekly-new", cover: "https://picsum.photos/seed/topic-1/400/240", video_count: 18 },
    { id: 102, title: "高分完结回顾", slug: "finished-top", cover: "https://picsum.photos/seed/topic-2/400/240", video_count: 32 },
    { id: 103, title: "治愈系专题", slug: "healing", cover: "https://picsum.photos/seed/topic-3/400/240", video_count: 24 },
  ];
}

function mockTagGroups() {
  return [
    {
      id: 1, name: "题材", sort: 1,
      tags: [
        { id: 11, name: "奇幻", slug: "fantasy", hot_score: 92, video_count: 128 },
        { id: 12, name: "日常", slug: "daily", hot_score: 86, video_count: 96 },
        { id: 13, name: "悬疑", slug: "mystery", hot_score: 74, video_count: 64 },
        { id: 14, name: "恋爱", slug: "romance", hot_score: 71, video_count: 58 },
      ],
    },
    {
      id: 2, name: "状态", sort: 2,
      tags: [
        { id: 21, name: "连载中", slug: "ongoing", hot_score: 88, video_count: 72 },
        { id: 22, name: "已完结", slug: "finished", hot_score: 80, video_count: 110 },
      ],
    },
  ];
}

function mockAuthors() {
  return [
    { id: 1, nickname: "南风工作室", username: "nanfeng", avatar: "https://picsum.photos/seed/avatar-南风/120/120", followers: 12800, sign: "专注原创动画" },
    { id: 2, nickname: "拾光映像", username: "shiguang", avatar: "https://picsum.photos/seed/avatar-拾光/120/120", followers: 8600, sign: "记录每一束光" },
    { id: 3, nickname: "远山动画", username: "yuanshan", avatar: "https://picsum.photos/seed/avatar-远山/120/120", followers: 5400, sign: "山地题材爱好者" },
  ];
}

const MOCK_SOURCE_STATE = {
  activeSourceId: "com.hghubx.huangguo",
  allowUntrusted: true,
  sources: [
    {
      id: "com.hghubx.huangguo",
      name: "黄果短剧",
      version: "1.0.13",
      description: "黄果短剧官方接口视频源，内置预置源。",
      author: "zxsos",
      apiVersion: "1",
      runtimeKind: "quickjs",
      origins: ["https://huangguoai.com"],
      networkMode: "http",
      coverAspect: "portrait",
      active: true,
      updateUrls: [],
      signature: { status: "self_signed", keyId: "builtin", fingerprint: "builtin" },
      installedAt: Date.now(),
      capabilities: {
        home: true,
        search: true,
        catalog: { categories: true, topics: true, tags: true, rankings: true, authors: true },
        detail: { episodes: true, related: true, comments: true },
        playback: { hls: true, mp4: true, subtitles: false },
        posts: true,
        account: true,
        lines: true,
      },
      catalog: {
        shortcuts: [
          { id: "newest", label: "最近上新", icon: "clock" },
          { id: "recommend", label: "热门推荐", icon: "star" },
        ],
        channels: [
          { id: "ch-drama", label: "热门连载", kind: "video", icon: "film" },
          { id: "ch-finish", label: "完结精选", kind: "video", icon: "star" },
          { id: "ch-post", label: "图文帖子", kind: "post", icon: "flame" },
        ],
      },
    },
  ],
};

const MOCK_PURE_DATA = {
  app_boot: { user: null, logged_in: false, base: "https://example.com", strict_security: false },
  source_state: MOCK_SOURCE_STATE,
  topics: mockTopics(),
  tagGroups: mockTagGroups(),
  authors: mockAuthors(),
  seeds: {
    videoTitles: VIDEO_TITLES,
    postTitles: POST_TITLES,
    keywords: VIDEO_KEYWORDS,
    states: VIDEO_STATES,
    authors: AUTHOR_NAMES,
    postAuthors: POST_AUTHOR_NAMES,
    portraitCover: PORTRAIT_COVER,
    landscapeCover: LANDSCAPE_COVER,
    landscapeChannels: LANDSCAPE_CHANNELS,
  },
};

/**
 * 浏览器预览用的本地片库假数据（收藏/历史）。
 * 以真实 localStorage 键写入，覆盖 guest 与演示源两个分桶，
 * 让“我的”页直接呈现占位收藏与观看记录。
 */
export function buildMockLocalLibraryInitScript() {
  const now = Date.now();
  const videos = MOCK_PURE_DATA.topics.map(() => null);
  const rows = [
    { id: 896458, ep: 1, t: 312, dur: 600 },
    { id: 555148, ep: 1, t: 188, dur: 600 },
    { id: 233017, ep: 2, t: 401, dur: 600 },
  ].map((r, i) => ({ ...r, at: now - i * 600000 }));
  const favIds = [896458, 233017];
  const app = {
    likes: [],
    favs: favIds,
    postLikes: [],
    postFavs: [],
    history: rows,
    follows: [],
    favEpCounts: { 896458: 7, 233017: 12 },
  };
  const bucket = {
    likes: [],
    favs: favIds,
    postLikes: [],
    postFavs: [],
    history: rows,
    follows: [],
    localHistory: rows.map((r) => r.id),
    dirtyHistory: {},
    postLikes: [],
    postFavs: [],
    favEpCounts: { 896458: 7, 233017: 12 },
  };
  const payload = JSON.stringify({
    app,
    sourceLibrary: { version: 1, buckets: { "mock-source": bucket } },
    accounts: { version: 1, accounts: { "guest:mock-source": bucket } },
  });
  return `
  try {
    const __lib = ${payload};
    const __app = __lib.app;
    if (localStorage.getItem("hghubx_app_v1") == null) localStorage.setItem("hghubx_app_v1", JSON.stringify(__app));
    if (localStorage.getItem("hghubx_source_library_v1") == null) localStorage.setItem("hghubx_source_library_v1", JSON.stringify(__lib.sourceLibrary));
    if (localStorage.getItem("hghubx_accounts_v1") == null) localStorage.setItem("hghubx_accounts_v1", JSON.stringify(__lib.accounts));
  } catch {}
  `;
}

/**
 * 生成注入页面端的完整 initScript 字符串：内部重建纯数据与分发函数。
 * 调用方把结果直接传给 addInitScript(string)，不经过参数序列化。
 */
export function buildMockInitScript() {
  const data = JSON.stringify(MOCK_PURE_DATA);
  return `
  const __MOCK_DATA__ = ${data};
  function __seedOf(text) {
    let h = 0;
    for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h;
  }
  function __pick(seed, arr) { return arr[seed % arr.length]; }
  function __mockVideos(key, size) {
    const s = __MOCK_DATA__.seeds;
    const useLandscape = s.landscapeChannels.indexOf(key) !== -1;
    const out = [];
    for (let i = 0; i < size; i++) {
      const seed = __seedOf(key + "#" + i);
      const title = __pick(seed, s.videoTitles);
      const tags = [__pick(seed, s.keywords), __pick(seed + 1, s.states)];
      const d = new Date(Date.now() - (seed % 30) * 86400000);
      const p2 = (n) => String(n).padStart(2, "0");
      const created_at = d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
      out.push({
        id: seed % 1000000 + 1, title,
        cover: useLandscape ? s.landscapeCover : s.portraitCover,
        cover_fallbacks: [],
        description: "「" + title + "」演示占位描述，用于分类页预览。",
        tags,
        score: 8.0 + (seed % 19) / 10,
        episode_count: 1 + (seed % 24),
        total_episodes: 12 + (seed % 30),
        duration: "12:" + (seed % 59).toString().padStart(2, "0"),
        hot: (seed % 90) * 1000 + 500,
        like_count: (seed % 40) * 100,
        collect_count: (seed % 20) * 80,
        comment_count: (seed % 12) * 40,
        is_finished: seed % 3 === 0,
        is_original: seed % 2,
        created_at,
        author: { id: seed % 500 + 1, name: __pick(seed + 2, s.authors) },
      });
    }
    return out;
  }
  function __mockPosts(size) {
    const s = __MOCK_DATA__.seeds;
    const out = [];
    for (let i = 0; i < size; i++) {
      const seed = __seedOf("post#" + i);
      out.push({
        id: seed % 1000000 + 1,
        title: __pick(seed, s.postTitles),
        desc: "图文帖子占位正文，用于分类页预览。",
        cover: "https://picsum.photos/seed/post-" + i + "/400/300",
        cover_fallbacks: [],
        tags: [__pick(seed, ["日常", "分享", "推荐", "穿搭"])],
        hot: (seed % 60) * 200 + 100,
        author: { id: seed % 500 + 1, name: __pick(seed + 1, s.postAuthors) },
        counts: { like: (seed % 30) * 60, comment: (seed % 10) * 20, collect: (seed % 15) * 50 },
      });
    }
    return out;
  }
  function __paged(items, page, size, extra) {
    return {
      items: items.slice((page - 1) * size, page * size),
      pagination: { page, pages: Math.max(1, Math.ceil(items.length / size)), size, total: items.length },
      ...(extra || {}),
    };
  }
  window.__hgMockInvoke = function __hgMockInvoke(cmd, args) {
    const a = args || {};
    switch (cmd) {
      case "app_boot": return __MOCK_DATA__.app_boot;
      case "source_state": return __MOCK_DATA__.source_state;
      case "source_import": return __MOCK_DATA__.source_state.sources[0];
      case "source_import_subscription": return { installed: [], activated: null };
      case "api_feed": return __paged(__mockVideos("feed", a.size ?? 20), a.page, a.size ?? 20);
      case "api_category": return __paged(__mockVideos(a.cate, a.size ?? 20), a.page, a.size ?? 20);
      case "api_categories": return { supported: true, items: [
        { id: "cat-fantasy", name: "奇幻冒险" },
        { id: "cat-daily", name: "日常治愈" },
        { id: "cat-mystery", name: "悬疑推理" },
        { id: "cat-romance", name: "恋爱都市" },
      ] };
      case "api_original_videos": return __paged(__mockVideos("original-" + a.cate, a.size ?? 20), a.page, a.size ?? 20);
      case "api_posts": return __paged(__mockPosts(a.size ?? 20), a.page, a.size ?? 20);
      case "api_post_category": return __paged(__mockPosts(a.size ?? 20), a.page, a.size ?? 20);
      case "api_post_categories": return { items: [
        { id: 1, name: "漫展记录", route: "post-1", sort: 1 },
        { id: 2, name: "观后感", route: "post-2", sort: 2 },
      ] };
      case "api_topics": return { items: __MOCK_DATA__.topics };
      case "api_tags": return { categories: __MOCK_DATA__.tagGroups };
      case "api_hot_tags": return { items: __MOCK_DATA__.tagGroups.flatMap((g) => g.tags.map((t) => ({ name: t.name, slug: t.slug }))) };
      case "api_search_hot": return { items: __mockVideos("search-hot", 6).map((v, i) => ({ video_id: v.id, title: v.title, plays: ((i + 3) * 12) + "万" })) };
      case "api_search": {
        const kind = a.kind === "post" ? "post" : "video";
        const items = kind === "post" ? __mockPosts(a.size ?? 20) : __mockVideos("search", a.size ?? 20);
        return __paged(items, a.page, a.size ?? 20, { keyword: a.q || "" });
      }
      case "api_rank": return {
        type: a.kind,
        items: __mockVideos("rank-" + a.kind, 8).map((v, i) => ({
          rank: i + 1, video_id: v.id, title: v.title, cover: v.cover, tags: v.tags,
          score: v.score, cate_name: v.tags[0] || "综合", episode_count: v.episode_count,
          is_finished: v.is_finished, metric_label: "热度", metric_value: v.hot,
          metrics: { collect: v.collect_count, comment: v.comment_count, like: v.like_count, play: v.hot },
        })),
      };
      case "api_video": {
        const v = __mockVideos("detail", 1)[0];
        const epCount = Math.max(1, Math.round(v.episode_count));
        return {
          id: v.id, title: v.title, description: v.description, cover: v.cover,
          cover_fallbacks: [], tags: v.tags, tag_links: [], score: v.score,
          episode_count: epCount, total_episodes: v.total_episodes,
          episodes: Array.from({ length: epCount }, (_, i) => ({ ep_num: i + 1, title: "第" + (i + 1) + "集", duration: 600, status: 0 })),
          counts: { collect: v.collect_count, comment: v.comment_count, hot: v.hot, like: v.like_count },
          comment_count: v.comment_count,
          author: { id: v.author.id, name: v.author.name, nickname: v.author.name, followers: 8000, sign: "演示作者" },
          interaction: { collected: false, liked: false, liked_ep: 0 },
          video_url: "", video_url_hevc: "",
          is_finished: v.is_finished, is_original: v.is_original,
        };
      }
      case "api_play": return {
        id: a.id, ep: a.ep, ep_num: a.ep, duration: 600, title: "演示播放",
        video_url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
        video_url_hevc: "",
        streams: { main: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" },
        qualities: [{ id: "auto", label: "自动", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8", isAuto: true, default: true, badge: "HLS" }],
        headers: {},
      };
      case "api_post": {
        const p = __mockPosts(1)[0];
        return { ...p, content: p.desc, video_url: "", video_url_hevc: "" };
      }
      case "api_post_playback": return { mode: 1, videos: [] };
      case "api_comments": return {
        items: [
          { id: 1, user_id: 101, nickname: "路人甲", avatar: "https://picsum.photos/seed/c1/120/120", avatar_color: "#888", text: "占位评论，用于预览。", time: "刚刚", like_count: 12, liked: false, reply_count: 0 },
          { id: 2, user_id: 102, nickname: "观众乙", avatar: "https://picsum.photos/seed/c2/120/120", avatar_color: "#666", text: "看起来还不错。", time: "1小时前", like_count: 5, liked: false, reply_count: 0 },
        ],
        pagination: { page: 1, pages: 1, size: 20, total: 2 },
      };
      case "api_popular_authors": return {
        supported: true,
        items: __MOCK_DATA__.authors,
        pagination: { page: a.page ?? 1, pages: 1, size: a.size ?? 100, total: __MOCK_DATA__.authors.length },
      };
      default: return null;
    }
  };
  `;
}
