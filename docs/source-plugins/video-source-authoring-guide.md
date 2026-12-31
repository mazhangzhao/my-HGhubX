# HGhubX 视频源（v1）制作实战手册

> 面向要给 HGhubX 写一个视频源的开发者。读完这份文档，拿到一个网站（REST JSON / MacCMS / SSR HTML），按步骤即可写出可导入、可播放的源。
>
> 接口契约：`apiVersion: "1"`（`schemaVersion: 1`）。运行环境是纯净的 **QuickJS ECMAScript 沙箱**，不是 Node.js，也不是浏览器。
>
> 配套参考：类型声明 `sdk/source-plugin/v1/index.d.ts`；方法细表 `docs/source-plugins/methods.md`；包格式与限额 `docs/source-plugins/host.md`；自检清单 `docs/source-plugins/checklist.md`；教训库 `docs/source-plugins/lessons.md`。

---

## 0. 先搞清楚你交付的是什么

- **交付物是单个 v1 源包**（一个 `.json` 文件，或一个分享口令 `hghubx-src://...`），**不要修改客户端代码**。站点的抓取、解析、取流规则全部写在源脚本里。
- 源包由两部分组成：
  - `manifest.json`：源信息、能力声明、网络域名、目录分类、加密/封面配置；
  - `source.js`：普通 JavaScript，用 `module.exports = { ... }` 导出若干方法，由宿主在 QuickJS 中调用。
- 纯离线演示源可以不提供播放流；联网视频源必须实现 `detail` + `playback`，并至少声明一种真实支持的播放格式（`hls` / `mp4` / `flv`）。
- 纯图文（帖子）源只需 `search: true` + `posts: true`，不需要伪造分集和播放能力。

### 前置准备

- 本机有 Node.js（仅用于打包/预检/验收，源脚本运行在客户端 QuickJS，不依赖 Node）。
- 仓库自带脚本（在仓库根目录执行）：
  - 探站：`node scripts/probe-site.mjs <https://目标站点> [--detail <详情URL>] [--json]`
  - 预检：`node scripts/pack-source.mjs <源目录> --check`
  - 验收并打包：`node scripts/verify-source.mjs <源目录> --search "能命中的词" --pack ./out`
  - 仅打包：`node scripts/pack-source.mjs <源目录> --out-dir ./out`

---

## 1. 三分钟跑通（复制离线示例）

```sh
# 1. 复制离线示例为自己的目录（目录名自取，下面用 my-source）
cp -R examples/sources/demo-offline my-source

# 2. 离线预检（只查结构与语法，不请求上游）
node scripts/pack-source.mjs my-source --check

# 3. 验收并打包（联网源会请求上游；--search 给一个能命中的词）
node scripts/verify-source.mjs my-source --search "示例" --pack ./out

# 4. 产物：./out/<源ID>-v<版本>.json 和 .share.txt
#    把 .json 或 .share.txt 内容导入 HGhubX「设置 → 视频源与连接 → 视频源 → 导入视频源」
```

先改 `manifest.json` 里的 `id`、`name`、`author`、`version`。**源 ID 一经发布必须保持不变**，收藏、历史、点赞都靠它关联；后续更新只能在同 ID 上递增版本号。

---

## 2. 目录结构与成品包格式

开发目录（源目录）：

```
my-source/
├── manifest.json     # 清单：信息、能力、网络域名、目录、加密配置
├── source.js         # 脚本：导出 home/search/detail/playback 等方法
└── dist/             # 可选：打包产物，不进开发目录
```

成品包 `SourcePackage`（打包器把 `manifest.json` 与 `source.js` 内联后生成）：

```json
{
  "schemaVersion": 1,
  "manifest": { "schemaVersion": 1, "id": "...", "name": "...", "version": "1.0.0", "apiVersion": "1", "...": "..." },
  "code": "/* 内联后的 source.js 文本 */",
  "updateUrls": ["https://.../source.json"]
}
```

- `code` 内联脚本上限 **2 MiB**；单源 JSON / 口令各最多 2 MiB。
- `runtime.entry` 在开发目录可写 `"source.js"`；成品入口固定为 `"inline"`。
- `updateUrls`（可选，最多 8 个 HTTPS）在开发目录写在 `manifest.json` 顶层，打包时移到包顶层。

---

## 3. 开工前：摸清目标站点

动手写选择器、分页、详情、播放之前，先用探站脚本看站点形态和真实接口：

```sh
node scripts/probe-site.mjs "https://example.com" --detail "https://example.com/vod/123"
```

按响应形态分四类，选对应配方（见第 15、16 节）：

| 形态 | 特征 | 解析方式 |
| --- | --- | --- |
| **REST JSON** | 列表/详情/搜索直接返回 JSON，字段名清晰 | `host.fetchAsync` 取 JSON，映射字段 |
| **MacCMS v10** | 接口形如 `/api.php/provide/vod/`，`vod_play_from` / `vod_play_url` 用 `$$$/#/$` 切分 | 走第 15 节配方的 MacCMS 选集切分 |
| **SSR HTML** | 列表/详情是服务端渲染 HTML，卡片是 DOM | `host.htmlQuery(html, selector)` 解析 |
| **WAF / 人机验证** | 返回 `Just a moment...`、`cf-mitigated: challenge`、403/503 | **不要猜接口、不要绕过**；声明 `network.mode: "browser"`，按第 12 节处理 |

### 开工前要在站点上确认的清单

- 首页/分类列表：卡片标题、封面（优先 `srcset` 缩略图）、简介、标签、集数、热度、评分、完结态分别在哪个节点/字段。
- 搜索：搜索接口或页面路径、分页参数名、第 2 页真实路径（不要凭经验猜 `?page=`）。
- 详情：简介、标签、作者、完结态、分集列表（集号、分集标题、时长）。
- 播放：取流接口/页面、返回的是 `.m3u8` / `.mp4` / `.flv`、是否需要防盗链头（Referer / UA / Origin）、是否需要本次会话 Cookie。
- 分页：总页数、总数从哪个字段/分页器读取；越界页必须返回空结果。
- 是否需要登录：**务必探活第 2 集及以上**，不要只看第 1 集免费试看就判定无需登录。

---

## 4. `manifest.json` 全字段说明

### 4.1 顶层必填

| 字段 | 约束 |
| --- | --- |
| `schemaVersion` | 固定数字 `1` |
| `id` | 3～96 位小写字母/数字/点/横杠/下划线，首尾字母或数字，不含连续点。发布后保持不变 |
| `name` | 非空，≤80 字符，不含尖括号 |
| `version` | 三段语义化版本 `major.minor.patch`（如 `1.0.0`），不可带 `v` 前缀；允许 `-prerelease` 后缀，自动更新只比前三段数字 |
| `apiVersion` | 字符串 `"1"` |
| `description` | 一句话写清实际已接入的频道、搜索与能力；不要虚标未实现功能 |
| `author` | 署名；不要留模板占位词 |
| `runtime` | `{ "kind": "quickjs", "entry": "source.js" }` |

### 4.2 `network` 网络域名分流

| 字段 | 作用 | 约束 |
| --- | --- | --- |
| `origins` | 业务 API 固定线路 / 受限子域通配符（`https://*.example.com`），最多 64 项；首个非通配符项为默认地址 | 通配符仅用于白名单匹配，不作为固定线路；业务代码读 `host.info.baseUrl`，不要覆盖用户线路选择 |
| `mediaOrigins` | 封面、媒体、播放链所用域名/通配符，最多 64 项 | 参与清单校验、离线源判定与签名；**不会加入 `host.fetch` 白名单**；封面/CDN/分片域名都要覆盖到 |
| `publishOrigins` | 镜像发布页精确 HTTPS origin，最多 16 项，不支持通配符 | 仅 `discoverMirrors` 读取 |
| `mode` | 可选 `"http"`（默认）或 `"browser"` | 见第 12 节 WAF 处理 |

### 4.3 `capabilities` 能力声明（与导出方法严格 1:1）

只声明已实现的能力；拿不到真实数据就保持 `false`，不要用空对象假装已实现。

| 开关 | 含义 | 必选导出方法 |
| --- | --- | --- |
| `home` | 首页列表 | `home({ page, size })` |
| `search` | 搜索（布尔值） | `search({ q, page, size, kind })` |
| `catalog.categories` | 频道/分类 | `category(...)`（可选 `categories()`）；需配 `catalog.channels` |
| `catalog.topics` | 专题 | `topics()`、`topic({ slug, page, size })` |
| `catalog.tags` | 标签 | `tags()`、`hotTags()`、`tagVideos({ tag, page, size, sort })` |
| `catalog.rankings` | 排行榜 + 热搜 | `rank({ kind })`、`searchHot()` |
| `catalog.authors` | 作者目录 | `popularAuthors()`、`user()`、`userStats()`、`userVideos()` |
| `detail.episodes` | 分集列表（在线视频源必选） | `detail({ id })` |
| `detail.related` | 相关推荐 | `related({ id })` |
| `detail.comments` | 评论 | `comments(...)`（有帖子再补 `postComments`） |
| `playback.hls / mp4 / flv` | 真实播放格式（与 `playback()` 实际返回一致） | `playback({ id, ep })` |
| `playback.qualities` | 动态多档画质 | `playback()` 返回 `qualities[]` |
| `posts` | 图文帖子 | `posts()`、`post({ id })`（按需补分类/标签/播放） |
| `account` | 账号体系 | `login()`、`logout()`、`me()` 及实际支持的互动/历史方法 |
| `lines` | 镜像线路 | `discoverMirrors()`、`probeLine({ baseUrl })` |

### 4.4 `catalog` 目录配置

`catalog` 下分两层配置：**顶层字段**（`shortcuts` / `channels` / `sorts`）与**频道条目字段**（`channels[]` 内每一项）。

顶层字段：
- `shortcuts`：顶部快捷入口，最多 8 项，`{ id, label, icon?, sorts? }`。
- `channels`：频道（二级分类），不限数量；每项可用字段见下方「频道条目字段」。
- `sorts`：列表排序菜单（频道/标签/作者/专题共用），最多 16 项；选中后通过 `order`（频道页）或 `sort`（标签/作者/专题）传入。

频道条目字段（`channels[]` 内每项）：
- `id` / `label`：频道稳定标识与显示名；`icon` 为内置图标名（见本节末尾）。
- `kind`：缺省视频频道，`"post"` 为图文频道。
- `sorts`：频道内排序，最多 16 项，可为字符串 key 或 `{ key, name, default? }`，每组至多一个 `default: true`。
- `preview`：频道预览入口配置（`{ limit?, cate?, moreLabel?, moreCate?, moreName?, moreKind? }`），可选。
- `coverAspect`：取值同 `media.coverAspect`（`"portrait"` / `"landscape"` / `"square"` / `"auto"`），**频道级**封面框比例。层级回退顺序：频道级 `channels[].coverAspect` → 源级 `media.coverAspect`（见 4.5）→ 缺省 `"portrait"`；省略或 `"auto"` 即沿用上一级。仅主频道分类生效，标签/专题/作者页不按频道覆盖。

`icon` 内置 8 个：`clock`、`star`、`spark`、`award`、`flame`、`film`、`layers`、`trophy`，其余回退 `film`。

### 4.5 `media` 媒体与封面配置

| 字段 | 说明 |
| --- | --- |
| `coverAspect` | **源级**封面比例默认值：`"auto"`（默认）/`"portrait"`(3:4) /`"landscape"`(16:9) /`"square"`(1:1)。竖版短剧填 `"portrait"`，横版填 `"landscape"`。覆盖层级：频道条目 `channels[].coverAspect` > 本字段（源级）> 缺省 `"portrait"`；本字段只在频道未单独声明时生效（见 4.4） |
| `imageHosts` | 允许附 `imageHeaders` 的图片 origin/通配符，最多 64 项；省略时限定 `origins` + `mediaOrigins` |
| `imageHeaders` | 封面防盗链头白名单，仅允许 `Referer`、`User-Agent`；Cookie/Authorization/Host 等会被拒绝 |
| `imageDecrypt` | 封面解密配置：`aes-128-cbc`/`aes-128-ecb`/`aes-256-cbc`/`aes-256-ecb`/`xor`/`prefix-strip`/`magic-scan`。双层封面（AES 解密后明文本身是一层 base64，再解码才是图片字节）在 AES 算法上加 `"innerBase64": true`；该标记仅 AES 可用，XOR/前缀/扫描算法不支持 |
| `hlsUnwrap` | HLS 封装解包：`png-chunk` / `prefix-strip` / `ts-sync` |

### 4.6 最小 manifest 示例（REST JSON 视频源）

```json
{
  "schemaVersion": 1,
  "id": "com.example.mysite",
  "name": "示例站点",
  "version": "1.0.0",
  "apiVersion": "1",
  "description": "首页推荐、关键词搜索、分类、详情与 MP4/HLS 播放。",
  "author": "你的署名",
  "runtime": { "kind": "quickjs", "entry": "source.js" },
  "network": {
    "origins": ["https://api.example.com"],
    "mediaOrigins": ["https://*.cdn.example.com"],
    "publishOrigins": []
  },
  "capabilities": {
    "home": true,
    "search": true,
    "catalog": { "categories": true, "topics": false, "tags": false, "rankings": false, "authors": false },
    "detail": { "episodes": true, "related": false, "comments": false },
    "playback": { "hls": true, "mp4": false, "subtitles": false },
    "posts": false,
    "account": false,
    "lines": false
  },
  "catalog": {
    "channels": [
      { "id": "1", "label": "推荐" },
      { "id": "2", "label": "横版合集", "coverAspect": "landscape" }
    ]
  },
  "media": { "coverAspect": "portrait" }
}
```

---

## 5. `source.js` 编写规则与 QuickJS 沙箱

### 5.1 基本约定

- 单文件自包含，末尾 `module.exports = { ... }`；方法可同步返回，也可返回 `Promise`（`async` 函数）。
- 宿主以 `fn.call(source, input, host)` 调用：第一个参数是入参对象，第二个参数即全局 `host`。
- 返回值必须可 JSON 序列化，不能返回函数、循环引用；未返回值会被转成 `null`。
- **不要依赖 JS 全局变量跨调用存状态**：每次调用加载独立 QuickJS 上下文。需要持久化映射用 `host.storage`（见第 13 节）。
- 初始化 `init({})` 可选；导入/更新时执行，不要在初始化里清空旧数据。

### 5.2 QuickJS 禁用 API 与替代速查

| 禁止写法 | 运行结果 | 正确替代 |
| --- | --- | --- |
| `fetch(...)` / `XMLHttpRequest` | `ReferenceError` | `host.fetchAsync(req)` / `host.fetch(req)` / `host.browserFetch(req)` |
| `new URL(...)` / `URLSearchParams(...)` | `ReferenceError` | 字符串拼接 + `encodeURIComponent` / `decodeURIComponent` |
| `atob` / `btoa` | `ReferenceError` | `host.crypto.base64Decode` / `base64Encode` |
| `Buffer` / `TextEncoder` / `TextDecoder` | `ReferenceError` | `host.crypto.utf8ToBytes` / `bytesToUtf8` / `base64DecodeBytes` / `hexEncodeBytes` |
| `console.log` / `.warn` / `.error` | `ReferenceError` | 删除调试输出 |
| `setTimeout` / `setInterval` / `AbortController` | `ReferenceError` | 用 `host.fetchAsync` 的 `timeoutMs` 参数 |
| `require` / `import` / `export default` | `ReferenceError` / 语法错误 | 单文件，末尾 `module.exports` |
| `DOMParser` / `document` / `window` | `ReferenceError` | `host.htmlQuery(html, selector)` |
| `crypto.subtle` / `crypto.createHash` | `ReferenceError` | `host.crypto.*` |
| `host.storage.remove(k)` / `.delete(k)` / `.clear()` | `TypeError` | `host.storage.set(k, null)` |
| `eval(...)` / `new Function(...)` | 高危，易被上游语法击穿 | 正则或纯状态机解析 |

### 5.3 运行限额

- 内存 32 MiB，栈 512 KiB；常规脚本时限 12 秒（初始化 6 秒、线路探测常规 6 秒/首探 3 秒）。
- `host.fetch` / `fetchAsync` 默认超时 10 秒（夹紧 2～20 秒），最多跟随 5 次重定向；请求体 ≤256 KiB，响应体 ≤2 MiB。
- 存储：一源最多 64 键，键长 ≤128 字节，单值 ≤32 KiB。

---

## 6. `host` 宿主接口速查

`host` 既是全局对象，也是方法第二参数。

| 接口 | 说明 |
| --- | --- |
| `host.info` | 只读：`sourceId`、`name`、`version`、`baseUrl`、`origins`、`mediaOrigins`、`publishOrigins`、`networkMode`、`limits` |
| `host.auth.token` | 当前调用受授权时的令牌，否则 `null`；不要持久化、不要写进返回/错误 |
| `host.fetch(req)` | 同步请求；`{ url, method?, headers?, cookies?, body?, bodyB64?, timeoutMs?, redirect?, responseType?, browserReadyHtml? }`；返回 `{ ok, status, url, headers, cookies, cookieHeader, text, bodyBase64? }`；非 2xx 仍返回响应，网络/策略错误抛异常 |
| `host.fetchAsync(req)` | 异步并发，返回真实 `Promise<HostFetchResponse>`；规则与 `fetch` 一致。单次最多 8 路在途、最多 32 个未决；配合 `Promise.all` / `Promise.allSettled` / `Promise.race` 并行拉取 |
| `host.browserFetch(req)` | 隔离 WebView 取页（GET）；`{ url, headers?, cookies?, timeoutMs?, waitForSelector?, waitMs?, render?, interactive? }`；响应体上限 2 MiB；需 DOM 渲染时传 `render: true` 或 `waitForSelector`/`waitMs` |
| `host.htmlQuery(html, selector)` | 解析 HTML，返回 `{ text, html, attrs }[]`；HTML 上限 2 MiB，选择器 ≤256 字节，最多 5000 项 |
| `host.crypto` | 摘要/HMAC/AES(128/192/256，CBC/ECB/CTR/GCM)/PBKDF2/HKDF/压缩解压/随机数/编解码，详见类型声明 |
| `host.storage.get(key)` | 返回字符串或 `null` |
| `host.storage.set(key, value)` | 存 UTF-8 字符串；传 `null` 删除 |

### 请求与 Cookie 要点

- 对授权 `origins` 的请求，宿主自动注入该源持久化的站点 Cookie 与学习到的 UA；本次显式传参优先。
- Cookie 通过单次请求的 `cookies`（对象或 `"k=v; ..."` 串）传入，由响应的 `res.cookies` / `res.cookieHeader` 返回。
- Cookie 只在授权业务域同源收发；`publishOrigins`、一键检测、跨 origin 重定向目标不发送也不采集。
- 需要站点 Cookie 或人工过检时，抛出标准错误信号（见第 13 节），不要自己在 `host.storage` 里存 Cookie。

---

## 7. 核心方法详解

### 7.1 分页结构 `Page<T>`

```js
{
  items: [ /* T[] */ ],
  pagination: { page: 1, pages: 1, size: 20, total: 30 }
}
```

- `page` 从 1 开始，与上游实际页匹配；`pages` 总页数，`total` 总条目数；不要把本页条目数当总数。
- 所有分页字段为正整数。确定无结果：`{ items: [], pagination: { page: 1, pages: 0, size: 20, total: 0 } }`。
- 越界请求返回该页空结果 + 实际页数，不要重复返回第一页。

### 7.2 `home({ page, size })` — 首页列表

- 启用 `home` 时实现；客户端「检测」默认调它，第 1 页必须返回 ≥1 条（空数组判未通过）。
- 返回 `Page<VideoCard>`。

### 7.3 `search({ q, page, size, kind })` — 搜索

- `q` 是搜索文字；`kind: "video"` / `null` 为视频，`kind: "post"` 为图文。
- **无论是否命中，都要回传 `keyword: q`**；空词或 0 命中严格返回空数组与 `pages: 0, total: 0`。
- 结果限定在搜索结果主容器，排除页脚「猜你喜欢/热榜」；过滤文本覆盖标题、简介、标签，不要只按标题子串误杀。
- 纯图文源默认接收 `kind: "post"`；混合站在视频结果混排帖子时，条目加 `kind: "post"` 并开启 `posts: true`。

### 7.4 `detail({ id })` — 详情与分集

- `id` 为源内稳定正安全整数；找不到必须 `throw`，**禁止回退到列表第一条**。
- 返回 `SourceVideoDetail`；`episodes[]` 条目 `{ ep_num, title, duration, status }`，集号为从 1 开始的唯一正整数，按实际选集顺序返回；不要为填齐缺号伪造不存在的集。
- 时长单位秒；未知填 0。
- 可选 `series_id`（系列组号字符串）、`season`（从 1 起正整数）、`seasons: VideoCard[]`（同源各季）。

### 7.5 `playback({ id, ep })` — 取播放流

- `ep` 是**实际集号**，不是数组下标；按真实集号定位，越界集号必须 `throw`，禁止静默夹紧到首/末集。
- 返回 `SourcePlayback`：`video_url`（上游 HTTPS 直链）、可选 `video_url_hevc`、`streams.main/hevc/preview`、`qualities[]`、内联 `playlist` / `playlistHevc` / `inlinePlaylists`、`playlistBaseUrl`、`decrypt`、`headers`。
- 播放地址直接返回上游原始 HTTPS 地址，**不要拼本地 `/hls`、`/seg`、`/img` 前缀**。
- 若取流需要本次请求建立会话，在同一次 `playback()` 内等待原生请求成功后再返回 URL；不要把 Cookie 写进返回值或 URL。
- `headers` 白名单仅 `Referer`、`User-Agent`、`Origin`。

### 7.6 核心对象最小返回示例

**VideoCard（首页/分类/搜索/相关/作者作品/专题条目）**

```json
{
  "id": 10001,
  "kind": "video",
  "title": "影片标题",
  "cover": "https://img.example.com/cover.jpg",
  "description": "一句话简介",
  "tags": ["剧情", "2026"],
  "score": 8.6,
  "episode_count": 12,
  "total_episodes": 24,
  "hot": 12800,
  "like_count": 0,
  "collect_count": 0,
  "comment_count": 0,
  "is_finished": false,
  "is_original": 0,
  "last_ep_at": 1766000000,
  "duration": 1530
}
```

**Detail（`detail({ id })`）**

```json
{
  "id": 10001,
  "title": "影片标题",
  "description": "完整简介",
  "cover": "https://img.example.com/cover.jpg",
  "tags": ["剧情", "2026"],
  "score": 8.6,
  "episode_count": 2,
  "total_episodes": 2,
  "episodes": [
    { "ep_num": 1, "title": "启程", "duration": 2700, "status": 1 },
    { "ep_num": 2, "title": "归途", "duration": 2680, "status": 1 }
  ],
  "counts": { "collect": 0, "comment": 0, "hot": 12800, "like": 0 },
  "author": { "id": 1, "name": "来源名", "avatar": "" },
  "duration": 2700,
  "is_finished": true,
  "is_original": 0
}
```

**PlayInfo（`playback({ id, ep })`）**

```json
{
  "id": 10001,
  "ep": 1,
  "title": "影片标题 第 1 集",
  "duration": 2700,
  "video_url": "https://cdn.example.com/10001/1/index.m3u8",
  "streams": { "main": "https://cdn.example.com/10001/1/index.m3u8" },
  "headers": { "Referer": "https://api.example.com/" }
}
```

---

## 8. 扩展能力方法一览

| 能力 | 导出方法 | 输入 → 成功响应要点 |
| --- | --- | --- |
| 分类 | `category` | `{ cate, page, size, sort, order?, jsonOnly }` → `Page<VideoCard>`；`cate` 为频道键 |
| 运行时分类 | `categories` | `{}` → `{ items: { id, name }[] }`；`id` 作为 `category` 的 `cate` |
| 原创入口 | `originalVideos` | 同 `category`，站点无独立入口可省略 |
| 专题 | `topics` / `topic` | `topics()` → `{ items: TopicCard[] }`；`topic({ slug, page, size, sort? })` → `{ topic, videos, related? }` |
| 标签 | `tags` / `hotTags` / `tagVideos` | `tags()` → `{ categories: TagGroup[] }`；`tagVideos` 收到的 `tag` 是 **`TagItem.name`（显示名）**，不是 slug/id |
| 榜单/热搜 | `rank` / `searchHot` | `rank({ kind })` 按 `kind`（`hot`/`recommend`/`potential`）映射真实榜单；条目影片字段是 `video_id`；`searchHot()` → `{ items: { video_id, title, plays }[] }` |
| 相关 | `related` | `{ id }` → `{ items: VideoCard[] }`，去重排除失效条目 |
| 评论 | `comments` / `postComments` | `comments({ id, ep, page, size })` → `{ ep, items, pagination }`；时间字段 `time`，头像 `avatar` |
| 帖子 | `posts` / `post` / `postPlayback` | `posts({ page, size, sort? })` → `Page<Post>`；`post({ id })` → `Post`；`postPlayback({ id })` → `{ mode?, videos?: { index, url }[] }` |
| 作者 | `popularAuthors` / `user` / `userStats` / `userVideos` | 作者目录分页提供 `pagination`；ID 为稳定正整数 |
| 账号 | `login`/`register`/`me`/`logout`/`accountHistory`/`like`/`collect`/`follow` 等 | 见第 11 节 |
| 线路 | `discoverMirrors` / `probeLine` | 见第 12 节 |

### 扩展对象最小示例

**RankItem**（`rank({ kind })` 条目；`video_id` 必须可直接传给 `detail`）

```json
{
  "rank": 1,
  "video_id": 10001,
  "title": "影片标题",
  "cover": "https://img.example.com/cover.jpg",
  "tags": ["剧情"],
  "score": 8.6,
  "cate_name": "剧集",
  "episode_count": 12,
  "is_finished": false,
  "metric_label": "热度",
  "metric_value": 12800,
  "metrics": { "collect": 320, "comment": 45, "like": 890, "play": 12800 }
}
```

**TagGroup**（`tags()` 分组；`tagVideos` 入参为 `name`）

```json
{
  "id": 1,
  "name": "题材",
  "sort": 1,
  "tags": [
    { "id": 101, "name": "剧情", "slug": "drama", "video_count": 128 }
  ]
}
```

**TopicDetail**（`topic({ slug, page, size })`）

```json
{
  "topic": { "id": 501, "slug": "annual-picks", "title": "年度精选", "cover": "https://img.example.com/topic.jpg", "intro": "专题简介", "video_count": 20 },
  "videos": { "items": [], "pagination": { "page": 1, "pages": 1, "size": 20, "total": 0 } }
}
```

**CommentPage**（`comments({ id, ep, page, size })`）

```json
{
  "ep": 1,
  "items": [
    {
      "id": 80001, "user_id": 1001, "nickname": "观众A",
      "avatar": "https://img.example.com/avatar.jpg", "avatar_color": "#4f46e5",
      "text": "这一集节奏很好", "time": "2026-12-09 12:00",
      "like_count": 12, "liked": false, "reply_count": 0, "reply_id": 0, "reply_list": []
    }
  ],
  "pagination": { "page": 1, "pages": 1, "size": 20, "total": 1 }
}
```

**Post**（`posts()` / `post({ id })`）

```json
{
  "id": 20001,
  "title": "图文标题",
  "desc": "摘要",
  "content": "正文内容",
  "cover": "https://img.example.com/post.jpg",
  "tags": ["幕后"],
  "hot": 520,
  "author": { "id": 1, "name": "官方", "avatar": "" },
  "counts": { "like": 20, "comment": 3, "collect": 8, "hot": 520 },
  "created_at": "2026-12-09"
}
```

---

## 9. 数据对象字段全表

### 9.1 `SourceVideoCard`（列表卡片）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | number | 源内稳定正安全整数（必填） |
| `series_id` | string? | 系列组号；大整数须保留为字符串 |
| `season` | number? | 从 1 起的季号 |
| `kind` | `"video"` / `"post"`? | 缺省 `"video"`；标 `"post"` 须开 `posts: true` 并实现 `post({ id })` |
| `title` | string | 标题（必填） |
| `cover` | string | 封面 HTTPS（必填） |
| `cover_fallbacks` | string[]? | 主封面失败时按序回退 |
| `description` | string? | 简介 |
| `tags` | string[] | 标签；无标签返回 `[]` |
| `score` | number | 评分 |
| `episode_count` | number | 已更新集数 |
| `total_episodes` | number | 总集数 |
| `update_label` | string? | 非数字最新集完整显示名（不含「更新至」「集」） |
| `duration` | number / string? | 封面右下角时长。**推荐传秒数**（number），前端格式化为 `h:mm:ss` / `m:ss`；也可直接给现成时钟串或文案，前端原样展示。0、留空或省略则不显示该角标。注意与分集/播放里以秒为单位的数字 `duration`（见 9.3、9.4）区分 |
| `hot` / `like_count` / `collect_count` / `comment_count` | number | 热度/点赞/收藏/评论数 |
| `is_finished` | boolean | 是否完结 |
| `is_original` | number | 是否原创 |
| `is_hot` | number / boolean? | 是否热门 |
| `created_at` | string? | 创建日期（文案） |
| `last_ep_at` / `new_at` | number? | 最新集/上新时间戳（秒），卡片时间优先取这两个 |
| `author` | `SourceAuthor`? | 作者 |

### 9.1.1 卡片时长角标（`duration`）

- **展示位置**：视频封面右下角，与集数/日期同行的最右侧，半透明黑底圆角小标签。
- **取值（推荐秒数）**：传**总秒数**（number），前端统一格式化成时钟格式——不足 1 小时显示 `m:ss`（如 `25:30`），满 1 小时显示 `h:mm:ss`（如 `1:23:45`）。源脚本只需把站点现成的 `mm:ss` / `hh:mm:ss` 解析成秒数回填即可（参考示例源 `parseDur`：`h*3600 + m*60 + s`）。
- **兼容文案**：若上游只给现成文本（如 `"12 分钟"`），也可直接给字符串，前端原样展示；已是 `h:mm:ss` / `m:ss` 时钟串同样原样保留。
- **隐去规则**：字段缺省、`null`、`0`、空串或纯空白时，前端不渲染该角标；帖子（`kind: "post"`）卡片不展示时长。
- **示例**：
  ```js
  { id: 10001, title: "…", cover: "…", duration: 1530 }        // 25 分 30 秒 → 显示 25:30
  { id: 10002, title: "…", cover: "…", duration: 5025 }        // 1 时 23 分 45 秒 → 显示 1:23:45
  { id: 10003, title: "…", cover: "…", duration: "12 分钟" }  // 现成文案 → 原样显示 12 分钟
  { id: 10004, title: "…", cover: "…" }                          // 无时长：不显示角标
  ```
- **不要混淆**：分集 `SourceEpisode.duration`（9.3）与播放 `SourcePlayback.duration`（9.4）同样是**秒数**数字，用于播放器进度；卡片这个 `duration` 是封面角标，二者用途不同、可分别赋值。

### 9.2 `SourceVideoDetail`（详情）

在卡片字段基础上另含：`description`、`tag_links`、`episodes[]`、`counts { collect, comment, hot, like }`、`author`（含 `is_following`/`following`/`like_count`）、`interaction { collected, liked, liked_ep? }`、`video_url` / `video_url_hevc`、`video_type`、`duration`、`updated_at`、`tracking_episodes`。

### 9.3 `SourceEpisode`

`{ ep_num: number, title: string, duration: number, status: number }`。

### 9.4 `SourcePlayback`（播放）

| 字段 | 说明 |
| --- | --- |
| `id` | 影片 ID |
| `ep` / `ep_num` | 集号 |
| `title` | 分集标题 |
| `duration` | 时长（秒），未知/直播填 0 |
| `isLive` | 可选，直播流标记 |
| `video_url` / `video_url_hevc` | 主/HEVC 上游 HTTPS 直链 |
| `streams` | `{ main?, hevc?, preview? }` |
| `qualities` | 动态多档画质，最多 16 项（见 10.2） |
| `playlist` / `playlistHevc` | 内联 `#EXTM3U` 清单文本（上限 1 MiB） |
| `inlinePlaylists` | 多轨/分片内联子清单映射，最多 16 项 |
| `playlistBaseUrl` | 解析内联清单相对 URI 的基址 |
| `decrypt` | 流级声明式解密管线（见 10.3） |
| `hlsKey` | 兼容简写，等价 `decrypt: { kind: "hls-key", ... }` |
| `headers` | `Referer` / `User-Agent` / `Origin` |

### 9.5 `SourceAuthor`

`{ id: number, name: string, avatar?: string, followers?: number }`。

---

## 10. 播放解析进阶

### 10.1 多档画质 `qualities`

最多 16 项；未显式提供 `video_url` 时，宿主按 `default` → `isAuto` → 首项回填主地址，按最高非自动档回填 HEVC。

```json
"qualities": [
  { "id": "auto", "label": "自动", "isAuto": true, "default": true },
  { "id": "1080", "label": "1080P", "height": 1080, "bandwidth": 4000000, "url": "https://cdn.example.com/1080/index.m3u8" },
  { "id": "720", "label": "720P", "height": 720, "bandwidth": 2000000, "url": "https://cdn.example.com/720/index.m3u8" }
]
```

每项：`id`（1～48 位 `[A-Za-z0-9._-]`）、`label`（1～32 字符，不含 `<>`）、可选 `badge`（1～16 字符）、`isAuto`/`default`/`width`/`height`/`bandwidth`，以及上游 `url` 或内联 `playlist` + 可选 `playlistBaseUrl`。

### 10.2 内联清单与子清单

- `playlist` / `playlistHevc`：插件自行解密/拼装好的内联 `#EXTM3U` 文本（上限 1 MiB），宿主驻留内存经 `/hls` 路由改写分发，不落盘、不写日志。
- `inlinePlaylists`：多轨/分片子清单映射（最多 16 项；键 1～64 位 `[A-Za-z0-9._-]`，值以 `#EXTM3U` 开头，单份 ≤512 KiB、总计 ≤2 MiB）。主清单/`qualities[].playlist` 中独立行或 `URI="..."` 精确引用键时自动改写为同作用域内联子清单。

### 10.3 声明式解密 `decrypt`

单条对象或最多 8 条有序数组，宿主在返回前端前剥离字段并在内存绑定流作用域。支持：

- `kind: "hls-key"`：`{ key, encoding?, iv?, uri? }` 或 `{ entries: [...] }`（最多 8 项），AES-128 HLS 密钥注入/覆写。
- `kind: "mp4-cenc"`：CENC 解密，`scheme` 默认 `"auto"` 自动识别 `cenc`/`cens`/`cbc1`/`cbcs`；支持单密钥（`key` + 可选 `kid`）与多 KID 映射 `keys`（最多 32 项）。
- `kind: "bytes"`：`{ target?: "segment"|"playlist"|"all", steps: [...] }`，步骤 1～8 步：`strip-prefix`、`magic-scan`、`png-chunk`、`decompress`（gzip/zlib/deflate-raw）、`xor`、`rc4`、`aes`（cbc/ctr/ecb，128/192/256）。全流 `xor` 或 `aes CTR` 支持原生 HTTP Range 随机访问窗口解密，可与 `mp4-cenc` 串联（先字节变换再解 CENC）。

### 10.4 防盗链与会话 Cookie

- 需防盗链时在 `playback()` 返回 `headers: { Referer, "User-Agent", Origin }`；Cookie、Authorization 等头会被剥离。
- 播放地址需要本次会话下发的 Cookie：在同一次 `playback()` 内用 `host.fetch` / `fetchAsync` 发起原生请求并等待成功，再返回 URL；宿主从允许的响应读取 `Set-Cookie` 供主清单、子清单、分片与 Range 使用。不要把 Cookie 放进返回值、URL 或 `host.storage`。
- 主清单/子清单/分片仍 403 时，分别核对三层请求的签发源、路径、过期时间与逐跳重定向；不要记录 Cookie 或完整 URL。

### 10.5 加密封面与 HLS 封装

静态规则写在 `manifest.media`（宿主代理自动处理）：

```json
"media": {
  "coverAspect": "auto",
  "imageHosts": ["https://*.img.example.com"],
  "imageHeaders": { "Referer": "https://api.example.com/" },
  "imageDecrypt": { "algorithm": "aes-128-cbc", "key": "16bytesecretkey!", "iv": "16bytesecretiv!!" },
  "hlsUnwrap": { "kind": "png-chunk", "chunk": "hlSd", "encoding": "flag-zlib" }
}
```

若封面是双层加密（外层 AES 解密后，明文本身是一层 base64，再解 base64 才得到 JPEG/WebP 字节），在 AES `imageDecrypt` 上加 `"innerBase64": true`；该标记只对 AES 算法生效，`xor`/`prefix-strip`/`magic-scan` 不支持。

每集密钥不同或需在脚本内解出清单文本时，在 `playback()` 返回值里用内联 `playlist` + `decrypt`：

```js
return {
  id: id, ep: ep, title: "第 " + ep + " 集", duration: 0,
  video_url: "https://cdn.example.com/" + id + "/index.m3u8",
  playlist: "#EXTM3U\n#EXT-X-VERSION:3\n...",
  playlistBaseUrl: "https://cdn.example.com/" + id + "/",
  headers: { "Referer": "https://api.example.com/", "Origin": "https://api.example.com" },
  decrypt: [
    { kind: "bytes", target: "segment", steps: [{ op: "strip-prefix", bytes: 64 }] },
    { kind: "hls-key", key: "00112233445566778899aabbccddeeff", encoding: "hex" }
  ]
};
```

---

## 11. 账号与登录（可选）

仅在上游已有账号体系时声明 `account: true`。**务必探活第 2 集及以上、高清、评论、收藏/历史是否需要登录**，不要因第 1 集免费就误判无需登录。

### 11.1 凭据托管

- 登录态交由宿主 `SessionStore`：`login()` 返回 `token`；后续受鉴权请求从 `host.auth.token` 取回，通过 `host.fetch({ ..., cookies })` 显式附带。**不要把凭据写进 `host.storage` 或日志**。
- 普通表单 Cookie 会话：可在 `login`/`register` 中从 `res.cookies` 或 `res.cookieHeader` 读取会话值作为 `token` 返回。
- 站点依赖 OAuth / 浏览器登录 / 站点级 Cookie 而无法表单直登时，直接抛 `SRC_COOKIE_REQUIRED`（见第 13 节），不要在报错里指引菜单路径。

### 11.2 账号方法与能力

| 方法 | 要点 |
| --- | --- |
| `login` / `register` | 入参 `{ username, password, fields?, challenges?, ... }`；返回 `{ token, user, interactions? }`；`user.id` 必须为正整数 |
| `authSendCode` | 发邮箱/短信验证码；返回 `{ ok?, cooldownSecs?, message? }`，冷却 10～600 秒 |
| `authCaptcha` | 图形验证码；`image` 必须是 `data:image/(png|jpeg|jpg|webp|gif);base64,...`，≤256 KiB |
| `me` | `{ user, interactions? }`，无须返回 token |
| `accountHistory` / `accountHistoryRecord` / `accountHistoryDelete` | 历史读写删；声明 `features.history: true`（默认）必须成套导出 |
| `like` / `collect` / `follow` / `postLike` / `postCollect` | 把状态设为 `on`，失败抛错 |

`manifest.account.features`：`favorites` / `history` / `following` / `profile`，默认全 `true`；站点不支持的项显式设 `false`，客户端自动隐藏入口。

### 11.3 登录表单声明（`manifest.account`）

HGhubX 内置默认注册表单仅输入一次密码；若上游注册需要确认密码（两次）、邮箱/短信验证码、图形验证码，须在 `register.fields` 如实声明：

```json
"account": {
  "login": {
    "fields": [
      { "name": "email", "type": "email", "label": "邮箱", "required": true, "autoComplete": "email" },
      { "name": "password", "type": "password", "label": "密码", "required": true, "autoComplete": "current-password" }
    ]
  },
  "register": {
    "enabled": true,
    "fields": [
      { "name": "email", "type": "email", "label": "邮箱", "required": true, "autoComplete": "email" },
      { "name": "emailCode", "type": "code", "label": "邮箱验证码", "required": true, "targetField": "email", "purpose": "register", "cooldownSecs": 60 },
      { "name": "password", "type": "password", "label": "密码", "required": true, "minLength": 8, "maxLength": 64, "autoComplete": "new-password" },
      { "name": "confirmPassword", "type": "password", "label": "确认密码", "required": true, "minLength": 8, "maxLength": 64, "confirmOf": "password", "autoComplete": "new-password" }
    ]
  },
  "features": { "favorites": true, "history": true, "following": false, "profile": true }
}
```

不开放注册设 `"register": { "enabled": false }`。

---

## 12. 镜像线路与 WAF 站点（可选）

### 12.1 镜像发现 `discoverMirrors` / `probeLine`

- `discoverMirrors()`：返回业务镜像 HTTPS origin（最多 20 条，宿主去重并入可信镜像集合，最多 256 条）；**不要返回媒体 CDN 或用户自定义地址**。
- `probeLine({ baseUrl })`：探测候选线路业务服务可达；返回 `{ ok: true }` 或有效 `Page<VideoCard>`。常规探测 6 秒（首探 3 秒），本次调用宿主会设置候选 `host.info.baseUrl`，不传账号凭据。
- 未实现 `probeLine` 时，宿主用候选线路调 `home({ page: 1, size: 1 })`；仅凭首页能打开不能证明视频接口可用。

### 12.2 Cloudflare / 人机验证（`network.mode: "browser"`）

探站报告 `WAF_BLOCKED`（`Just a moment...` / `cf-mitigated: challenge` / 403/503）时：

1. **立刻停手，严禁猜接口、绕过或编造**。
2. 请用户在自己浏览器完成验证后，保存首页/列表页 HTML 与 1 个详情页 HTML，离线分析真实结构（`probe-site.mjs --home-html ./home.html --detail-html ./detail.html`）。
3. 在 `manifest.network` 声明浏览器模式：

```json
"network": {
  "mode": "browser",
  "origins": ["https://example.com"],
  "mediaOrigins": ["https://*.cdn.example.com"]
}
```

4. 脚本仍正常调用 `host.fetchAsync(...)`；客户端命中验证页时自动弹出隔离 WebView 由用户过检，同源 Cookie 与真实 UA 增量合并持久化。缺少有效 Cookie 或需人工过检时，抛标准错误信号（见第 13 节）。

---

## 13. 稳定 ID、存储、分页与错误约定

### 13.1 稳定正整数 ID

- 同一影片在首页、搜索、排行、历史、收藏中必须是同一正安全整数；不要用临时下标、标题或随机值。
- 重启、升级、切线后，旧 ID 仍可解析；详情与播放不要求用户先刷到列表重建映射。
- ID 选型：

| 上游标识 | 方案 |
| --- | --- |
| 纯正整数（≤15 位） | 直接转 `Number`，零存储 |
| 多源聚合「源代号 + 正整数」 | 固定双射编码：`sourceCode * 1e9 + vodId`，取模/整除还原 |
| 仅字符串 slug / UUID | 确定性 52-bit 哈希 + 分桶持久化映射（≤4 桶 × 250 条，不爆 64 键配额） |

### 13.2 存储

- 不要给每部影片单独占一个键；分类索引、榜单缓存同样占键数。
- 优先用可直接从 ID 定位的上游标识；必须存映射时明确分桶、容量、迁移与重建规则，保证历史/收藏旧 ID 可访问。
- 缓存缺失不等于「上游无此影片」；两类失败分开报告。

### 13.3 错误与站点访问信号

- 只有成功查询且确实无条目才返回空数组；超时、鉴权失效、限流、服务器故障、格式错误、映射写入失败应**报错**，不要在通用 `catch` 里一律返回空列表。
- 上游需要站点 Cookie 或人工过检时抛：
  - `new Error("SRC_COOKIE_REQUIRED: <简短原因>")`
  - `new Error("SRC_SITE_VERIFY: <简短原因>")`
- 切勿在错误文案硬编码客户端菜单路径。宿主剥离前缀展示原因，高亮原地「站点验证与 Cookie」（TV 端高亮局域网同步），Cookie 保存后自动注入并重试。
- 业务错误（密码错误、验证码失效、冷却提示）想原样展示：抛 `err.code = "APP_ERROR"`（或 `err.userFacing = true`），宿主单行清洗截断后返回。
- 不要使用以 `__` 开头的宿主内部错误标记。

### 13.4 分页要点

- 分页参数名以实测分页器真实 `href` 为准，不要猜 `?page=` 或 `/page/`。
- 列表/搜索返回 0 条时，`pages` 与 `total` 必须严格为 0；不要把 `pages = page + 1`。
- 若上游搜索确实不支持分页，显式返回 `pages = items.length ? 1 : 0`，`page > 1` 返空。

---

## 14. 打包、签名、更新与分发

### 14.1 命令

```sh
# 离线预检（结构 + 语法，不执行脚本、不请求上游）
node scripts/pack-source.mjs my-source --check

# 验收（联网请求上游），100% 通过后打包 JSON + 分享口令并回读自检
node scripts/verify-source.mjs my-source --search "能命中的词" --pack ./out

# 仅打包（已确认源是自己编写或已审阅）
node scripts/pack-source.mjs my-source --out-dir ./out

# 对成品 JSON 做静态校验
node scripts/pack-source.mjs --check-package ./out/com.example.mysite-v1.0.0.json
```

### 14.2 签名（可选，Ed25519）

```sh
node scripts/pack-source.mjs my-source --key-file /path/to/source-private.pem --key-id my-source --out-dir ./out
```

- 公钥为无填充 Base64URL 32 字节，签名为同样编码 64 字节；当前客户端无内置受信任公钥，签名匹配只代表自签完整性，不代表官方认证。
- 私钥只留在签发环境，不随包分发、不进仓库。

### 14.3 更新与兼容

- 覆盖导入同 ID 新版本：远端包必须同 ID，版本三段数字严格高于已安装版本（忽略 `-prerelease` 后缀）。
- `updateUrls` 指向稳定 HTTPS 路径；镜像同步更新，避免旧响应挡住新版本。
- 二次覆盖不能依赖清源状态；同 ID 安装/更新保留旧状态。**不要把移除重装当迁移步骤**。
- 三个版本不要混淆：客户端版本（界面功能）、源包版本（`manifest.version`）、接口版本（固定 `"1"`）。

### 14.4 分发说明（交付给使用者）

交付已核对的单源 JSON，不发开发目录、私钥、个人二维码或带登录态链接。可附：

```text
源名 / ID / 源版本：
适用客户端和已测平台：
已测：搜索词、详情直开、播放集号、切季、旧版覆盖
使用限制：登录、网络、线路、地区或内容限制
本次变更与未测项：
```

### 14.5 导入方式

客户端「设置 → 视频源与连接 → 视频源 → 导入视频源」：接收 JSON、分享口令（`hghubx-src://` / `hghubx-bundle://`）或 HTTPS 链接；支持选本地 `.json` / `.hgsrc`，或 `hghubx://import?url=<HTTPS链接>` 深链。TV 可通过局域网互联推源。

---

## 15. 完整模板 A：REST JSON 视频源（照着改）

> 假定上游返回安全整数 ID、真实作者、分集与播放信息；路径、分页、字段、错误信封按真实响应调整。

### 15.1 `manifest.json`

```json
{
  "schemaVersion": 1,
  "id": "com.example.mysite",
  "name": "示例站点",
  "version": "1.0.0",
  "apiVersion": "1",
  "description": "首页推荐、关键词搜索、分类、详情与 HLS 播放。",
  "author": "你的署名",
  "runtime": { "kind": "quickjs", "entry": "source.js" },
  "network": {
    "origins": ["https://api.example.com"],
    "mediaOrigins": ["https://*.cdn.example.com"],
    "publishOrigins": []
  },
  "capabilities": {
    "home": true,
    "search": true,
    "catalog": { "categories": true, "topics": false, "tags": false, "rankings": false, "authors": false },
    "detail": { "episodes": true, "related": false, "comments": false },
    "playback": { "hls": true, "mp4": false, "subtitles": false },
    "posts": false,
    "account": false,
    "lines": false
  },
  "catalog": {
    "channels": [
      { "id": "1", "label": "推荐" },
      { "id": "2", "label": "横版合集", "coverAspect": "landscape" }
    ]
  },
  "media": { "coverAspect": "portrait" }
}
```

### 15.2 `source.js`

```js
"use strict";

var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

function getBaseUrl() {
  var fb = (host.info && Array.isArray(host.info.origins) && host.info.origins[0]) || "https://api.example.com";
  return String((host.info && host.info.baseUrl) || fb).replace(/\/+$/, "");
}
function absHttpsUrl(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  if (s.indexOf("//") === 0) return "https:" + s;
  return s.charAt(0) === "/" ? getBaseUrl() + s : s.replace(/^http:\/\//i, "https://");
}
function toInt(v, d) { var n = parseInt(v, 10); return isNaN(n) ? (d || 0) : n; }
function makeUserError(msg) { var e = new Error(String(msg)); e.code = "APP_ERROR"; return e; }

function fetchJson(path) {
  return host.fetchAsync({
    url: getBaseUrl() + path,
    method: "GET",
    timeoutMs: 10000,
    headers: { "User-Agent": UA, "Accept": "application/json", "Referer": getBaseUrl() + "/" }
  }).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    var j;
    try { j = JSON.parse(String(res.text || "{}")); } catch (e) { throw new Error("上游返回非有效 JSON"); }
    if (j && j.status === 0) throw makeUserError(j.msg || "上游业务失败");
    return j;
  });
}

function readAuthor(row) {
  var id = Number(row.author_id || (row.author && row.author.id));
  var name = typeof row.author === "string" ? row.author : (row.author && row.author.name);
  if (!Number.isSafeInteger(id) || id <= 0 || typeof name !== "string" || !name.trim()) return null;
  return { id: id, name: name.trim() };
}

function mapCard(r) {
  var id = Number(r && (r.id || r.vod_id));
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  var eps = Math.max(1, toInt(r.episode_count, 1));
  var item = {
    id: id,
    title: String(r.title || r.name || "").trim() || String(id),
    cover: absHttpsUrl(r.cover || r.cover_full || r.pic),
    description: String(r.description || "").trim(),
    tags: Array.isArray(r.tags) ? r.tags.map(String).filter(Boolean).slice(0, 6) : [],
    score: Number(r.score) || 0,
    episode_count: eps,
    total_episodes: Math.max(eps, toInt(r.total_episodes, eps)),
    hot: toInt(r.hot),
    like_count: toInt(r.like_count),
    collect_count: toInt(r.collect_count),
    comment_count: toInt(r.comment_count),
    is_finished: Boolean(r.is_finished),
    is_original: toInt(r.is_original)
  };
  var author = readAuthor(r);
  if (author) item.author = author;
  return item;
}

function buildPage(res, page, size) {
  var d = res.data || res;
  var raw = Array.isArray(d.items) ? d.items : (Array.isArray(d.list) ? d.list : []);
  var items = raw.map(mapCard).filter(Boolean);
  var pg = d.pagination || d;
  var total = Math.max(toInt(pg.total), items.length);
  var pages = toInt(pg.pages || pg.pagecount) || (total > 0 ? Math.ceil(total / size) : 0);
  if (pages > 0 && page > pages) items = [];
  return { items: items, pagination: { page: page, pages: pages, size: size, total: total } };
}

module.exports = {
  init: function () { return { ok: true }; },

  home: function (input) {
    var page = Math.max(1, toInt(input && input.page, 1));
    var size = Math.min(40, Math.max(1, toInt(input && input.size, 20)));
    return fetchJson("/api/videos?page=" + page + "&size=" + size).then(function (r) { return buildPage(r, page, size); });
  },

  search: function (input) {
    var q = String((input && input.q) || "").trim();
    var page = Math.max(1, toInt(input && input.page, 1));
    var size = Math.min(40, Math.max(1, toInt(input && input.size, 20)));
    if (!q) return { keyword: "", items: [], pagination: { page: 1, pages: 0, size: size, total: 0 } };
    return fetchJson("/api/search?q=" + encodeURIComponent(q) + "&page=" + page + "&size=" + size).then(function (r) {
      var p = buildPage(r, page, size);
      return { keyword: q, items: p.items, pagination: p.pagination };
    });
  },

  category: function (input) {
    var cate = String((input && input.cate) || "1").trim();
    var page = Math.max(1, toInt(input && input.page, 1));
    var size = Math.min(40, Math.max(1, toInt(input && input.size, 20)));
    return fetchJson("/api/videos?cate=" + encodeURIComponent(cate) + "&page=" + page + "&size=" + size)
      .then(function (r) { return buildPage(r, page, size); });
  },

  detail: function (input) {
    var id = Number(input && input.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw makeUserError("无效影片编号");
    return fetchJson("/api/videos/" + id).then(function (res) {
      var d = res.data || res;
      if (!d || Array.isArray(d) || Number(d.id || d.vod_id) !== id) throw makeUserError("未找到该影片");
      var seen = new Set();
      var eps = (Array.isArray(d.episodes) ? d.episodes : []).map(function (e) {
        var n = Number(e.ep_num);
        if (!Number.isSafeInteger(n) || n <= 0 || seen.has(n)) throw makeUserError("分集编号无效或重复");
        seen.add(n);
        return { ep_num: n, title: String(e.title || "").trim(), duration: Math.max(0, toInt(e.duration)), status: 1 };
      });
      if (!eps.length) throw makeUserError("未取得有效集表");
      var author = readAuthor(d);
      if (!author) throw makeUserError("请核对详情作者字段映射");
      var counts = d.counts || {};
      return {
        id: id,
        title: String(d.title || "").trim() || String(id),
        description: String(d.description || "").trim(),
        cover: absHttpsUrl(d.cover || d.cover_full || d.pic),
        tags: Array.isArray(d.tags) ? d.tags.map(String).filter(Boolean).slice(0, 6) : [],
        score: Number(d.score) || 0,
        episode_count: eps.length,
        total_episodes: Math.max(eps.length, toInt(d.total_episodes, eps.length)),
        episodes: eps,
        counts: { like: toInt(counts.like), collect: toInt(counts.collect), comment: toInt(counts.comment), hot: toInt(counts.hot) },
        author: author,
        duration: Math.max(0, toInt(d.duration, eps[0] ? eps[0].duration : 0)),
        is_finished: Boolean(d.is_finished),
        is_original: toInt(d.is_original)
      };
    });
  },

  playback: function (input) {
    var id = Number(input && input.id);
    var ep = Number(input && input.ep);
    if (!Number.isSafeInteger(id) || id <= 0) throw makeUserError("无效影片编号");
    if (!Number.isSafeInteger(ep) || ep <= 0) throw makeUserError("无效集号");
    return fetchJson("/api/videos/" + id + "/play?ep=" + ep).then(function (res) {
      var d = res.data || res;
      var url = absHttpsUrl(d && (d.video_url || d.url || d.play_url));
      if (d && d.ep != null && Number(d.ep) !== ep) throw makeUserError("返回集号与请求不符");
      if (!/^https:\/\//i.test(url)) throw makeUserError("未找到可用的播放地址");
      var out = {
        id: id, ep: ep,
        title: String((d && d.title) || ("第 " + ep + " 集")),
        duration: Math.max(0, toInt(d && d.duration)),
        video_url: url, streams: { main: url }
      };
      var hevc = absHttpsUrl(d && d.video_url_hevc);
      if (/^https:\/\//i.test(hevc)) { out.video_url_hevc = hevc; out.streams.hevc = hevc; }
      return out;
    });
  }
};
```

### 15.3 MacCMS v10 选集切分（若上游是 `/api.php/provide/vod/`）

```js
var MACCMS_API = "/api.php/provide/vod/";

function parseMacCmsEpisodes(vod) {
  var froms = String((vod && vod.vod_play_from) || "").split("$$$");
  var groups = String((vod && vod.vod_play_url) || "").split("$$$");
  var best = [], bestScore = -1;
  for (var g = 0; g < groups.length; g++) {
    var segs = groups[g].split("#").filter(Boolean);
    var parsed = [];
    for (var i = 0; i < segs.length; i++) {
      var parts = segs[i].split("$");
      var url = absHttpsUrl(parts.length > 1 ? parts[parts.length - 1] : parts[0]);
      if (!/^https:\/\//i.test(url)) continue;
      parsed.push({ ep_num: parsed.length + 1, title: String(parts.length > 1 ? parts[0] : ("第 " + (parsed.length + 1) + " 集")).trim(), url: url });
    }
    if (!parsed.length) continue;
    var hasM3u8 = /m3u8/i.test(froms[g] || "") || /\.m3u8(\?|$)/i.test(parsed[0].url);
    var score = (hasM3u8 ? 10000 : 0) + parsed.length;
    if (score > bestScore) { bestScore = score; best = parsed; }
  }
  return best;
}
```

`detail` 与 `playback` 请求 `MACCMS_API + "?ac=detail&ids=" + id`；`playback` 按 `ep_num === ep` 定位对应项 `url` 返回。

---

## 16. 完整模板 B：SSR HTML 源（照着改）

> 列表/详情是服务端渲染 HTML，卡片用 `host.htmlQuery` 解析；详情/播放若另有 JSON 接口可混用。

```js
"use strict";

var UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

function getBaseUrl() {
  var fb = (host.info && Array.isArray(host.info.origins) && host.info.origins[0]) || "https://example.com";
  return String((host.info && host.info.baseUrl) || fb).replace(/\/+$/, "");
}
function absUrl(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  if (s.indexOf("http://") === 0) return "https://" + s.substring(7);
  if (s.indexOf("//") === 0) return "https:" + s;
  return s.charAt(0) === "/" ? getBaseUrl() + s : s;
}
function toInt(v, d) { var n = parseInt(v, 10); return isNaN(n) ? (d || 0) : n; }
function makeUserError(msg) { var e = new Error(String(msg)); e.code = "APP_ERROR"; return e; }
function stripTags(s) {
  return String(s == null ? "" : s).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function fetchHtml(path) {
  return host.fetchAsync({
    url: absUrl(path), method: "GET", timeoutMs: 10000,
    headers: { "User-Agent": UA, "Accept": "text/html,*/*", "Referer": getBaseUrl() + "/" }
  }).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return String(res.text || "");
  });
}

function parseCards(html) {
  var cards = host.htmlQuery(html, ".video-card");
  var out = [], seen = {};
  for (var i = 0; i < cards.length; i++) {
    var frag = String(cards[i].html || "");
    var link = host.htmlQuery(frag, "a[href]")[0];
    if (!link) continue;
    var m = String(link.attrs.href || "").match(/(?:\/(?:voddetail|video|detail|watch)\/|[?&]id=)(\d+)/);
    var id = m ? Number(m[1]) : 0;
    if (!Number.isSafeInteger(id) || id <= 0 || seen[id]) continue;
    seen[id] = 1;
    var img = host.htmlQuery(frag, "img")[0];
    var cover = img ? (img.attrs["data-original"] || img.attrs["data-src"] || img.attrs.src || "") : "";
    var titleNode = host.htmlQuery(frag, ".title, h3")[0];
    out.push({
      id: id,
      title: stripTags((titleNode && titleNode.text) || link.attrs.title || link.text || id),
      cover: absUrl(cover),
      description: "", tags: [], score: 0, episode_count: 1, total_episodes: 1,
      hot: 0, like_count: 0, collect_count: 0, comment_count: 0, is_finished: true, is_original: 0
    });
  }
  return out;
}

function extractStreamFromHtml(html) {
  var unescaped = String(html || "").replace(/\\\//g, "/").replace(/\\u0026/gi, "&");
  var m = unescaped.match(/https?:\/\/[^"'\\\s<>]+\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]*)?/i);
  return m ? absUrl(m[0]) : "";
}

module.exports = {
  home: function (input) {
    var page = Math.max(1, toInt(input && input.page, 1));
    var size = Math.min(40, Math.max(1, toInt(input && input.size, 20)));
    return fetchHtml(page > 1 ? "/vodtype/1-" + page + ".html" : "/").then(function (html) {
      var items = parseCards(html);
      return { items: items, pagination: { page: page, pages: items.length ? 1 : 0, size: size, total: items.length } };
    });
  },

  search: function (input) {
    var q = String((input && input.q) || "").trim();
    var page = Math.max(1, toInt(input && input.page, 1));
    var size = Math.min(40, Math.max(1, toInt(input && input.size, 20)));
    if (!q) return { keyword: "", items: [], pagination: { page: 1, pages: 0, size: size, total: 0 } };
    return fetchHtml("/search?wd=" + encodeURIComponent(q) + "&pg=" + page).then(function (html) {
      var emptyMark = /没有匹配视频|未找到相关|暂无视频/i.test(html);
      var items = emptyMark ? [] : parseCards(html);
      return { keyword: q, items: items, pagination: { page: page, pages: items.length ? 1 : 0, size: size, total: items.length } };
    });
  },

  detail: function (input) {
    var id = Number(input && input.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw makeUserError("无效影片编号");
    return fetchHtml("/vod/" + id + "/").then(function (html) {
      // 按真实详情页结构提取简介、标签、分集；示例仅给出骨架
      var titleNode = host.htmlQuery(html, "h1, .detail-title")[0];
      var episodes = [{ ep_num: 1, title: "第 1 集", duration: 0, status: 1 }];
      return {
        id: id,
        title: stripTags(titleNode ? titleNode.text : String(id)),
        description: "", cover: "", tags: [], score: 0,
        episode_count: 1, total_episodes: 1, episodes: episodes,
        counts: { like: 0, collect: 0, comment: 0, hot: 0 },
        author: { id: 1, name: "官方", avatar: "" },
        duration: 0, is_finished: true, is_original: 0
      };
    });
  },

  playback: function (input) {
    var id = Number(input && input.id);
    var ep = toInt(input && input.ep, 1);
    if (!Number.isSafeInteger(id) || id <= 0) throw makeUserError("无效影片编号");
    if (ep < 1) throw makeUserError("不存在的分集");
    return fetchHtml("/vod/" + id + "/play-" + ep + "/").then(function (html) {
      var url = extractStreamFromHtml(html);
      if (!/^https:\/\//i.test(url)) throw makeUserError("未找到可用的播放地址");
      return { id: id, ep: ep, title: "第 " + ep + " 集", duration: 0, video_url: url, streams: { main: url } };
    });
  }
};
```

---

## 17. 交付前自检清单

逐项标明已通过 / 未通过 / 未测 / 不适用，写明成品路径、源 ID、版本、测试平台与限制。

- [ ] **静态与净度**：manifest 符合 v1 Schema（三段版本号、真实署名、`description` 与实际能力一致、未实现能力为 `false`、`mediaOrigins` 覆盖封面与播放全链路、`coverAspect` 匹配海报比例）；`source.js` 禁用 API 为 0。
- [ ] **首页**：锁定主列表与单卡容器（无轮播隐藏占位、白图假标题、误取头像）；卡片元数据完整；第 1 页 ≥1 条，第 1/2 页无重复，越界返空。
- [ ] **搜索**：真实分页参数、回传 `keyword: q`；命中有结果且第 2 页无重复；乱码/空结果严格返空且不误杀标签/演员命中；`posts` 已处理 `kind: "post"`。
- [ ] **分类与标签**：站点有导航分类/频道/分类接口时已接全；多频道与排序返回差异化真实数据；标签三件套（`tags`/`hotTags`/`tagVideos`）正确处理 `TagItem.name` 入参与分页。
- [ ] **详情与播放**：冷沙箱直调 `detail({ id })` 返回准确元数据与有序 `episodes`；未知 ID、越界 `ep` 均抛错；封面为有效明文图或经 `imageDecrypt` 解出真实魔数；`playback()` 返回上游 HTTPS 真实 HLS/MP4（与能力开关一致）且分片可达；多集源实测首集与后续一集。
- [ ] **账号（如启用）**：按真实表单声明 `manifest.account`；测试账号跑通「注册/登录 → `me` → 受限集播放 → 退出后 401」闭环；清理测试互动；凭据未写入 `host.storage` 或日志。
- [ ] **换季**：若有独立季，核对两季冷启动直开、换季后进度、缺季/同名不误跳；分集标题来自 `episodes[].title`。
- [ ] **成品闭环**：`verify-source.mjs --search "<词>" --pack ./out` 退出码 0；生成的 JSON 回读脚本 SHA-256 一致，文件 ≤2 MiB。
- [ ] **教训沉淀**：遇到教训库未覆盖的通用坑，脱敏追加到 `docs/source-plugins/lessons.md`。

---

## 18. 高频坑与排障表

| 现象 / 报错 | 常见根因 | 修法 |
| --- | --- | --- |
| `is not defined` / 检测到禁用 API | 残留 `fetch`、`URL`、`atob`、`Buffer`、`console`、`setTimeout` 等 | 按 5.2 表逐行替换，重跑 `verify-source.mjs` |
| 封面非明文图且未声明 `imageDecrypt` | 封面 AES/XOR/前缀伪装，或缺防盗链 Referer | 把探站生成的 `imageDecrypt` / `imageHeaders` 贴进 `manifest.media` |
| 封面解密后非有效图片 | `algorithm`/`key`/`iv`/`keyEncoding` 与上游不一致 | 对照探站内存试解结果核对密钥与编码 |
| 封面/播放域名未在 `mediaOrigins` | 封面、子清单、密钥、分片跳到未登记 CDN | 把报错域名（或 `https://*.主域`）加入 `mediaOrigins` |
| 播放探活失败（403/404/非 `#EXTM3U`） | 拿到 HTML 播放页、坏线路或缺防盗链头 | 返回真实 `.m3u8`/`.mp4`；需防盗链时在 `playback()` 返 `headers` |
| 取址成功但主清单/分片仍 403 | 播放地址需本次会话 Cookie，或中途跨域 | 同一次 `playback()` 内等待原生会话请求完成，核对签发源/路径/有效期/逐跳重定向 |
| 冷沙箱 `detail()` 失败或未知 ID 未抛错 | 依赖内存缓存建立映射，或未检查错误信封/空列表 | 改用稳定数字 ID / 持久化分桶映射；空列表/`status===0` 抛 `makeUserError` |
| 第 2 页与第 1 页重复 / 翻页死循环 | 分页参数名写错，或越界页未拦截 | 实测真实分页参数；`page > pages` 返空 |
| 乱码词搜索返回大量结果 | 上游无命中兜底返热榜/最新 | 限定结果容器并做相关性过滤，无匹配返空 |
| 分类页看不到频道 | 开了 `categories` 但未配 `catalog.channels` | 补 `channels: [{ id, label }]` |
| 封面单图 >512 KiB | 直接取原图未用 `srcset` 缩略图 | 优先解析 `360w/720w` 缩略图作 `cover`，原图入 `cover_fallbacks` |
| 第 1 集能播，第 2 集起需登录 / 401/402 | 只测了第 1 集试看；登录限制未适配 | 探活 `ep >= 2`；可解锁的站点接入 `account: true` 并透传凭据；纯付费墙先探活再抛清晰付费提示 |
| 命中 CF/WAF 人机验证 | 站点开启人机验证，或依赖浏览器/OAuth Cookie | 不绕过；声明 `network.mode: "browser"`，必要时抛 `SRC_COOKIE_REQUIRED` / `SRC_SITE_VERIFY` |
| 榜单/热搜本地假排序 | `rank()`/`searchHot()` 复用首页列表本地排序且漏 `type` | 直查服务端排序，按 `kind` 映射并返回 `type` |
| 分集下标错位 | 用数组下标 `ep - 1` 未匹配真实集号 | 按上游真实集号字段精确匹配 |
| 账号源报 `accountHistoryRecord` 未实现 | 声明 `history: true` 却漏导出历史写入方法 | 成套导出 `accountHistory`/`accountHistoryRecord`/`accountHistoryDelete` |

---

## 19. 参考资料索引

- 类型声明（全部字段与签名）：`sdk/source-plugin/v1/index.d.ts`
- 方法细表：`docs/source-plugins/methods.md`
- 包格式、宿主接口、限额与签名：`docs/source-plugins/host.md`
- 开发流程与自检清单：`docs/source-plugins/checklist.md`
- 多季与分集标题：`docs/source-plugins/series.md`
- 制源教训库：`docs/source-plugins/lessons.md`
- 离线示例：`examples/sources/demo-offline/`
- 真实样本：`examples/sources/dj51-web/`（SSR HTML + JSON 详情/播放 + 镜像发现）、`examples/sources/xigua-video/`（SSR HTML + 内联加密封面）、`examples/sources/hanime166-web/`（多档/多线路 + 榜单排序）
- 设计背景：`docs/rfc/0001-source-contract.md`
