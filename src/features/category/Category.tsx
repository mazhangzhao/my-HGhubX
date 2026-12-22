import { Button } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  api,
  catalogSortDefaultKey,
  fmt,
  isMobile,
  type CatalogPreview,
  type CatalogSort,
} from "../../shared/api/api";
import { isSiteAccessError } from "../../shared/api/errorFormat";
import type { Post, SourceCategory, VideoCard } from "../../shared/api/types";
import {
  useAccountScope,
  useNavigationActions,
  useSourceState,
} from "../../shared/model/store";
import {
  MediaCard,
  Masonry,
  RowCard,
  VirtualMediaGrid,
} from "../../shared/ui/cards";
import { FilteredContent } from "../../shared/ui/FilteredContent";
import { useContentPreferences } from "../../shared/model/contentPreferences";
import { Empty, PosterGridSkeleton } from "../../shared/ui/ui";
import { ErrorRecoveryActions } from "../../shared/ui/ErrorRecoveryActions";
import { ActiveSourcePill } from "../../shared/ui/ActiveSourcePill";
import {
  IAward,
  IClock,
  IFilm,
  IFlame,
  IGrid,
  IList,
  ILayers,
  ISpark,
  IStar,
  ITag,
  ITrophy,
  IUser,
} from "../../shared/ui/icons";
import { tr } from "../../shared/i18n";
import { VideoSortMenu } from "../../shared/ui/VideoSortMenu";
import { ScrollEdgeButtons } from "../../shared/ui/ScrollEdgeButtons";
import {
  resolveCatalogSortTab,
  type CatalogSortTab,
  type VideoSortMetric,
  type VideoSortDirection,
  sortVideosByMetric,
} from "../../shared/model/videoSort";
import { usePaginatedList } from "../../shared/lib/usePaginatedList";
import { useTabSwipe } from "../../shared/ui/hooks/useTabSwipe";
import {
  createPreviewVerificationGate,
  DIRECTORY,
} from "./previewVerificationGate";
import { TopicsPage, TagsPage } from "../discover/Discover";
import { AuthorsPage } from "../authors/AuthorsPage";

export const CHANNELS: readonly {
  cate: string;
  name: string;
  Icon: typeof IFilm;
}[] = [];

/** Standalone channel preview used by the legacy channel-swipe test harness. */
export function ChannelPage({
  cate,
  name,
  onBack,
  wide,
}: {
  cate: string;
  name: string;
  onBack?: () => void;
  wide: boolean;
}) {
  void cate;
  void name;
  void onBack;
  return <Category wide={wide} active />;
}

function resolveCatalogIcon(
  icon?: string,
  fallback: typeof IFilm = IFilm,
): typeof IFilm {
  switch (icon?.trim().toLowerCase()) {
    case "clock":
      return IClock;
    case "star":
      return IStar;
    case "spark":
      return ISpark;
    case "award":
      return IAward;
    case "flame":
      return IFlame;
    case "film":
      return IFilm;
    case "layers":
      return ILayers;
    case "trophy":
      return ITrophy;
    default:
      return fallback;
  }
}

type ResolvedChannel = {
  id: string;
  label: string;
  kind: "video" | "post" | "feed";
  sorts?: readonly CatalogSort[];
  preview?: CatalogPreview;
  Icon: typeof IFilm;
};

const MAX_RUNTIME_CATEGORIES = 200;
const PAGE_SIZE = 20;

/** Drop malformed, reserved, or duplicate runtime categories; the overview keeps manifest channels. */
function sanitizeRuntimeCategories(items: unknown): SourceCategory[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: SourceCategory[] = [];
  for (const item of items) {
    if (out.length >= MAX_RUNTIME_CATEGORIES) break;
    const id = (item as { id?: unknown } | null)?.id;
    const name = (item as { name?: unknown } | null)?.name;
    if (typeof id !== "string" || typeof name !== "string") continue;
    const trimmedId = id.trim();
    const trimmedName = name.trim();
    if (
      !trimmedId ||
      trimmedId === "__feed__" ||
      !trimmedName ||
      seen.has(trimmedId)
    )
      continue;
    seen.add(trimmedId);
    out.push({ id: trimmedId, name: trimmedName });
  }
  return out;
}

/* ================= 分类总览（Tab 全量列表） ================= */
export default function Category({
  wide,
  active,
}: {
  wide: boolean;
  active: boolean;
}) {
  const { push } = useNavigationActions();
  const handleOpenPost = useCallback(
    (id: number) => push({ kind: "post", id }),
    [push],
  );
  const { lineEpoch, activeSource, capabilities } = useSourceState();
  const { accountScope, accountGeneration } = useAccountScope();
  const { preferences, blockReason } = useContentPreferences();
  const filtering =
    !preferences.paused &&
    (preferences.blockedTags.length > 0 || preferences.hideUntagged);

  const declaredShortcuts = useMemo(
    () =>
      capabilities.catalog.categories
        ? (activeSource?.catalog?.shortcuts ?? [])
        : [],
    [activeSource?.catalog?.shortcuts, capabilities.catalog.categories],
  );
  const declaredChannels = activeSource?.catalog?.channels;
  const channels = useMemo<ResolvedChannel[]>(() => {
    const activeDeclared = declaredChannels?.filter((ch) =>
      ch.kind === "post" ? capabilities.posts : capabilities.catalog.categories,
    );
    if (activeDeclared?.length) {
      return activeDeclared.map((ch, idx) => ({
        id: ch.id,
        label: ch.label,
        kind: ch.kind === "post" ? "post" : "video",
        sorts: ch.sorts,
        preview: ch.preview,
        Icon: resolveCatalogIcon(
          ch.icon,
          ch.kind === "post"
            ? IFlame
            : idx === 0
              ? IFilm
              : idx === 1
                ? ISpark
                : IAward,
        ),
      }));
    }
    const list: ResolvedChannel[] = [];
    if (capabilities.home) {
      list.push({
        id: "__feed__",
        label: tr("category.discover"),
        kind: "feed",
        Icon: IFilm,
      });
    }
    return list;
  }, [
    declaredChannels,
    capabilities.posts,
    capabilities.catalog.categories,
    capabilities.home,
  ]);
  const showDefaultPosts =
    capabilities.posts && !channels.some((c) => c.kind === "post");

  /* 标题后的子入口：分类 / 专题 / 标签 / 作者，点击在当前页切换对应面板。 */
  type SubEntry = {
    id: "home" | "topics" | "tags" | "authors";
    label: string;
    Icon: typeof IFilm;
  };
  const subEntries = useMemo<SubEntry[]>(() => {
    const list: SubEntry[] = [
      { id: "home", label: tr("nav.categories"), Icon: IFilm },
    ];
    if (capabilities.catalog.topics)
      list.push({
        id: "topics",
        label: tr("common.collections"),
        Icon: ILayers,
      });
    if (capabilities.catalog.tags)
      list.push({ id: "tags", label: tr("common.tags"), Icon: ITag });
    if (capabilities.catalog.authors)
      list.push({ id: "authors", label: tr("authors.authors"), Icon: IUser });
    return list;
  }, [
    capabilities.catalog.topics,
    capabilities.catalog.tags,
    capabilities.catalog.authors,
  ]);
  const [subEntry, setSubEntry] = useState<SubEntry["id"]>("home");
  const activeSubEntry = subEntries.some((e) => e.id === subEntry)
    ? subEntry
    : "home";
  useEffect(() => {
    if (!subEntries.some((e) => e.id === subEntry)) setSubEntry("home");
  }, [subEntries, subEntry]);
  useEffect(() => {
    setGridExpanded(false);
  }, [activeSubEntry, activeSource?.id]);

  const runtimeCategoriesScope = JSON.stringify([
    activeSource?.id,
    activeSource?.version,
    activeSource?.installedAt,
    accountScope,
    accountGeneration(),
    lineEpoch,
  ]);
  const [runtimeCategoriesState, setRuntimeCategoriesState] = useState<{
    scope: string;
    items: SourceCategory[];
  } | null>(null);
  const runtimeCategoriesLoadedScope = useRef("");
  const runtimeCategoriesPendingScope = useRef("");
  const runtimeCategories =
    capabilities.catalog.categories &&
    runtimeCategoriesState?.scope === runtimeCategoriesScope
      ? runtimeCategoriesState.items
      : null;
  const [runtimeSiteAccess, setRuntimeSiteAccess] = useState<{
    scope: string;
    error: string;
  } | null>(null);
  const categoriesVerification =
    runtimeSiteAccess?.scope === runtimeCategoriesScope
      ? runtimeSiteAccess.error
      : null;

  const gate = useMemo(createPreviewVerificationGate, [runtimeCategoriesScope]);
  const block = useSyncExternalStore(gate.subscribe, gate.first, gate.first);
  const paused = block !== null;

  const loadRuntimeCategories = useCallback(() => {
    const waiting = gate.first();
    if (
      !active ||
      !capabilities.catalog.categories ||
      (waiting && waiting.target !== DIRECTORY)
    )
      return;
    const scope = runtimeCategoriesScope;
    if (
      runtimeCategoriesLoadedScope.current === scope ||
      runtimeCategoriesPendingScope.current === scope
    )
      return;
    runtimeCategoriesPendingScope.current = scope;
    gate.retrying(DIRECTORY);
    setRuntimeSiteAccess(null);
    void api
      .categories()
      .then((result) => {
        gate.succeeded(DIRECTORY);
        runtimeCategoriesLoadedScope.current = scope;
        setRuntimeCategoriesState({
          scope,
          items:
            result?.supported === false
              ? []
              : sanitizeRuntimeCategories(result?.items),
        });
      })
      .catch((error) => {
        const message = (error as Error).message || tr("common.loadFailed");
        if (isSiteAccessError(error))
          setRuntimeSiteAccess({ scope, error: message });
      })
      .finally(() => {
        if (runtimeCategoriesPendingScope.current === scope)
          runtimeCategoriesPendingScope.current = "";
      });
  }, [runtimeCategoriesScope, capabilities.catalog.categories, active, gate]);

  useEffect(() => {
    if (active && !paused && !categoriesVerification) loadRuntimeCategories();
  }, [active, paused, categoriesVerification, loadRuntimeCategories]);

  /* 全部可切换 Tab：快捷入口 + manifest 频道 + 运行时分类 + 默认帖子频道。 */
  const tabs = useMemo(() => {
    const list: ResolvedChannel[] = [];
    declaredShortcuts.forEach((sc, idx) => {
      const ShortcutIcon = resolveCatalogIcon(
        sc.icon,
        idx === 0 ? IClock : IStar,
      );
      list.push({
        id: `shortcut:${sc.id}`,
        label: sc.label,
        kind: "video",
        Icon: ShortcutIcon,
        preview: { cate: sc.id, moreCate: sc.id },
      });
    });
    list.push(...channels);
    for (const rc of runtimeCategories ?? []) {
      list.push({
        id: rc.id,
        label: rc.name,
        kind: "video",
        Icon: resolveCatalogIcon("layers", ILayers),
      });
    }
    if (showDefaultPosts) {
      list.push({
        id: "__posts__",
        label: tr("category.posts"),
        kind: "post",
        Icon: IFlame,
      });
    }
    return list;
  }, [declaredShortcuts, channels, runtimeCategories, showDefaultPosts]);

  const [activeTab, setActiveTab] = useState(0);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  useEffect(() => {
    if (activeTab >= tabs.length) setActiveTab(0);
  }, [tabs.length, activeTab]);

  const activeChannel = tabs[Math.min(activeTab, tabs.length - 1)];

  const channelScope = JSON.stringify([
    activeSource?.id ?? "",
    activeSource?.version ?? "",
    activeSource?.installedAt ?? 0,
    accountScope,
    accountGeneration(),
    lineEpoch,
  ]);

  const serverSorts = useMemo<CatalogSortTab[]>(
    () =>
      (activeChannel?.sorts ?? [])
        .map((sort) => resolveCatalogSortTab(sort, tr))
        .filter((tab) => tab.key),
    [activeChannel?.sorts],
  );
  const hasServerSorts =
    !activeChannel || activeChannel.kind === "feed"
      ? false
      : serverSorts.length > 0;
  const listSorts = useMemo<CatalogSortTab[]>(
    () =>
      (activeSource?.catalog?.sorts ?? [])
        .map((sort) => resolveCatalogSortTab(sort, tr))
        .filter((tab) => tab.key),
    [activeSource?.catalog?.sorts],
  );
  const hasListSorts =
    !activeChannel || activeChannel.kind === "feed"
      ? false
      : listSorts.length > 0;

  const [serverSort, setServerSort] = useState("");
  const [orderSort, setOrderSort] = useState("");
  const [metricSort, setMetricSort] = useState<VideoSortMetric>("default");
  const [metricDirection, setMetricDirection] =
    useState<VideoSortDirection>("desc");

  /* 第二行 tab 区下滑展开分类网格；一行三个，再滑上收起。 */
  const [gridExpanded, setGridExpanded] = useState(false);
  /* 布局切换：grid=双列网格（瀑布流），list=单列列表。参考 index.html layout-btn。 */
  const [layoutMode, setLayoutMode] = useState<"grid" | "list">("grid");
  const tabTouchStart = useRef<{ x: number; y: number } | null>(null);
  const onTabTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    tabTouchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onTabTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = tabTouchStart.current;
    tabTouchStart.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dy = t.clientY - start.y;
    const dx = t.clientX - start.x;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 18) {
      if (dy > 0) setGridExpanded(true);
      else setGridExpanded(false);
    }
  };
  /* 桌面/无头预览兜底：鼠标在 tab 区按下并向下拖动同样可展开。 */
  const onTabMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    tabTouchStart.current = { x: e.clientX, y: e.clientY };
  };
  const onTabMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    const start = tabTouchStart.current;
    tabTouchStart.current = null;
    if (!start) return;
    const dy = e.clientY - start.y;
    const dx = e.clientX - start.x;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 18) {
      if (dy > 0) setGridExpanded(true);
      else setGridExpanded(false);
    }
  };

  useEffect(() => {
    setServerSort(
      serverSorts.find((t) => t.isDefault)?.key ?? serverSorts[0]?.key ?? "",
    );
    setOrderSort(
      hasListSorts ? catalogSortDefaultKey(activeSource?.catalog?.sorts) : "",
    );
    setMetricSort("default");
    setMetricDirection("desc");
  }, [
    activeChannel?.id,
    serverSorts,
    hasListSorts,
    activeSource?.catalog?.sorts,
  ]);

  const fetchPage = useCallback(
    (targetPage: number, sortValue: string, orderValue: string) => {
      if (!activeChannel)
        return Promise.resolve({
          items: [],
          pagination: { page: targetPage, pages: 1, size: PAGE_SIZE, total: 0 },
        });
      if (activeChannel.kind === "post") {
        const route = activeChannel.id === "__posts__" ? "" : activeChannel.id;
        return api.postCategory(route, targetPage, PAGE_SIZE, "latest");
      }
      if (activeChannel.kind === "feed" || activeChannel.id === "__feed__") {
        return api.feed(targetPage, PAGE_SIZE);
      }
      return api.category(
        activeChannel.preview?.cate?.trim() || activeChannel.id,
        targetPage,
        PAGE_SIZE,
        hasServerSorts && sortValue ? sortValue : undefined,
        false,
        hasListSorts && orderValue ? orderValue : undefined,
      );
    },
    [activeChannel, hasServerSorts, hasListSorts],
  );
  const resetKey = `${channelScope}:${activeChannel?.id}:${serverSort}:${orderSort}:${metricSort}:${metricDirection}`;
  const {
    items,
    page,
    pages,
    loading,
    err,
    autoLoadPaused,
    loadMore,
    scroller,
    sentinel,
  } = usePaginatedList<VideoCard | Post>({
    enabled: Boolean(activeChannel) && !paused,
    filtering,
    isVisible: (item) =>
      !blockReason((item as VideoCard).tags ?? (item as Post).tags ?? []),
    resetKey,
    rootMargin: "300px",
    getId: (item) => item.id,
    request: (next) => fetchPage(next, serverSort, orderSort),
  });

  const sortedItems = useMemo(() => {
    if (activeChannel?.kind === "post") return items as Post[];
    return sortVideosByMetric(
      items as VideoCard[],
      metricSort,
      metricDirection,
    );
  }, [items, activeChannel?.kind, metricSort, metricDirection]);

  /* 首屏内容是否就位：骨架空态不播放进场位移动画，避免骨架→卡片的布局跳变与位移叠加 */
  const hasContent = sortedItems.length > 0;

  const tabRailRef = useRef<HTMLDivElement>(null);
  /* 手势监听根节点：挂在不随分类重挂载的稳定容器上，避免内容层重建后原生 touchstart 监听器丢失 */
  const paneHostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rail = tabRailRef.current;
    if (!rail) return;
    const active = rail.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (active) {
      active.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }, [activeTab, tabs.length]);

  const goTab = (index: number) => {
    if (index === activeTabRef.current) return;
    setActiveTab(index);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  const channelTabSwipe = useTabSwipe<HTMLDivElement>({
    rootRef: paneHostRef,
    tabIndex: Math.max(0, activeTab),
    tabCount: tabs.length,
    onTabChange: (index) => goTab(index),
  });

  const changeMetricSort = (
    value: VideoSortMetric,
    direction: VideoSortDirection = "desc",
  ) => {
    if (value === metricSort && direction === metricDirection) return;
    if (scroller.current) scroller.current.scrollTop = 0;
    setMetricSort(value);
    setMetricDirection(direction);
  };

  const switchTab = (index: number) => goTab(index);

  const retryBlocked = () => {
    if (!block || block.busy || gate.first() !== block || !active) return;
    if (block.target === DIRECTORY) loadRuntimeCategories();
  };

  const isPostChannel = activeChannel?.kind === "post";

  return (
    <div className="ios-page absolute inset-0 bg-bg flex flex-col">
      <div
        className="ios-page-heading shrink-0"
        style={{ paddingBottom: 0, minHeight: 0 }}
      >
        <div
          className="ios-category-heading-row"
          style={{ flexWrap: "nowrap", gap: 3 }}
        >
          <div
            className="ios-category-heading-title"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              flex: 1,
              minWidth: 0,
              overflowX: "auto",
              flexWrap: "nowrap",
            }}
          >
            {subEntries.map((entry) => (
              <Button
                key={entry.id}
                aria-pressed={activeSubEntry === entry.id}
                onClick={() => setSubEntry(entry.id)}
                className="ios-top-tab shrink-0 whitespace-nowrap"
              >
                {entry.label}
              </Button>
            ))}
          </div>
          {isMobile && (
            <ActiveSourcePill className="ios-category-source-pill" />
          )}
        </div>
      </div>

      {block && (
        <div className="shrink-0 px-4 pb-2 space-y-2">
          <p role="status" className="text-[13px] text-mut">
            {block.verification
              ? tr("category.previewsPausedForVerification")
              : block.message}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {block.verification && (
              <ErrorRecoveryActions
                siteAccessOnly
                compact
                needsSiteAccess
                disabled={block.busy}
                onRetry={retryBlocked}
                recoveryKey={JSON.stringify([
                  runtimeCategoriesScope,
                  block.target === DIRECTORY ? null : block.target,
                ])}
              />
            )}
            <Button
              disabled={block.busy}
              onClick={retryBlocked}
              className="text-primary pressable"
            >
              {tr("common.retry")}
            </Button>
          </div>
        </div>
      )}

      {activeSubEntry === "home" && tabs.length > 0 && (
        <div
          className="shrink-0 px-4 pb-1 relative flex items-center"
          style={{ height: "auto" }}
        >
          <div
            ref={tabRailRef}
            className="ios-channel-tab-strip flex items-center scroll-x custom-tab"
            style={{ gap: 10, flex: 1, minWidth: 0 }}
            onTouchStart={onTabTouchStart}
            onTouchEnd={onTabTouchEnd}
            onMouseDown={onTabMouseDown}
            onMouseUp={onTabMouseUp}
          >
            {tabs.map((tab, idx) => (
              <Button
                aria-pressed={activeTab === idx}
                key={tab.id}
                onClick={() => switchTab(idx)}
                style={{ padding: 0 }}
                className="ios-filter-pill ios-category-channel-tab shrink-0"
              >
                {tab.label}
              </Button>
            ))}
          </div>
          <Button
            className="ios-layout-toggle"
            aria-label={
              layoutMode === "grid"
                ? tr("category.layoutList")
                : tr("category.layoutGrid")
            }
            title={
              layoutMode === "grid"
                ? tr("category.layoutList")
                : tr("category.layoutGrid")
            }
            onClick={() =>
              setLayoutMode((m) => (m === "grid" ? "list" : "grid"))
            }
          >
            {layoutMode === "grid" ? <IGrid size={18} /> : <IList size={18} />}
          </Button>
          {gridExpanded && (
            <>
              <div
                className="category-expand-mask"
                onClick={() => setGridExpanded(false)}
              />
              <div className="category-expand-grid grid grid-cols-3 gap-3">
                {tabs.map((tab, idx) => (
                  <Button
                    key={tab.id}
                    aria-pressed={activeTab === idx}
                    onClick={() => {
                      switchTab(idx);
                      setGridExpanded(false);
                    }}
                    className="ios-filter-pill category-expand-cell"
                  >
                    {tab.label}
                  </Button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {activeSubEntry === "topics" && (
        <div className="flex-1 min-h-0 relative">
          <TopicsPage embedded wide={wide} onBack={() => setSubEntry("home")} />
        </div>
      )}
      {activeSubEntry === "tags" && (
        <div className="flex-1 min-h-0 relative">
          <TagsPage embedded wide={wide} onBack={() => setSubEntry("home")} />
        </div>
      )}
      {activeSubEntry === "authors" && (
        <div className="flex-1 min-h-0 relative">
          <AuthorsPage
            embedded
            wide={wide}
            onBack={() => setSubEntry("home")}
          />
        </div>
      )}

      <div
        ref={paneHostRef}
        className={`category-pane-host${activeSubEntry === "home" ? "" : " is-hidden"}`}
      >
      {activeSubEntry === "home" && (
        <div
          className={`category-pane${hasContent ? " category-pane-enter" : ""}`}
        >
        <div
          ref={scroller}
          {...channelTabSwipe}
          style={{
            touchAction: "pan-y",
            paddingTop: 0,
            paddingLeft: "15px",
            paddingRight: "15px",
          }}
          className="category-cover-surface flex-1 scroll-y pt-3.5 pb-8"
          aria-busy={loading}
        >
          {!paused && categoriesVerification && (
            <ErrorRecoveryActions
              siteAccessOnly
              compact
              error={categoriesVerification}
              onRetry={loadRuntimeCategories}
              recoveryKey={runtimeCategoriesScope}
              className="mb-3 justify-start"
            />
          )}

          {activeChannel && !err && !loading && sortedItems.length === 0 ? (
            <Empty
              icon={<activeChannel.Icon size={26} />}
              title={tr("category.noContent")}
              action={tr("common.refresh")}
              onAction={() => void loadMore(true)}
            />
          ) : null}

          {err && sortedItems.length === 0 ? (
            <Empty
              icon={
                activeChannel ? (
                  <activeChannel.Icon size={26} />
                ) : (
                  <IFilm size={26} />
                )
              }
              title={tr("common.loadFailed")}
              sub={err}
              action={tr("common.retry")}
              onAction={() => void loadMore(true)}
            >
              <ErrorRecoveryActions
                variant="surface"
                error={err}
                disabled={loading}
                onRetry={() => void loadMore(true)}
                recoveryKey={resetKey}
                className="mt-3"
              />
            </Empty>
          ) : null}

          {sortedItems.length > 0 &&
            (isPostChannel ? (
              <FilteredContent
                items={sortedItems as Post[]}
                scopeKey={`post:${activeChannel.id}`}
              >
                {(visible) => (
                  <VirtualMediaGrid
                    items={visible}
                    scopeKey={`post:${activeChannel.id}`}
                    getKey={(p) => p.id}
                    renderItem={(p) => (
                      <MediaCard
                        itemId={p.id}
                        title={p.title}
                        cover={p.cover}
                        coverFallbacks={p.cover_fallbacks}
                        coverRole="post"
                        subtitle={tr("common.views", fmt(p.hot))}
                        onOpenId={handleOpenPost}
                      />
                    )}
                  />
                )}
              </FilteredContent>
            ) : layoutMode === "list" ? (
              <div className="ios-category-list">
                {(sortedItems as VideoCard[]).map((v, index) => (
                  <RowCard
                    key={v.id}
                    v={v}
                    layout="row"
                    priority={index < 2}
                    onOpenVideo={(target) =>
                      push({
                        kind: "feed",
                        videoIds: (sortedItems as VideoCard[]).map((x) => x.id),
                        index: (sortedItems as VideoCard[]).findIndex(
                          (x) => x.id === target.id,
                        ),
                        title: activeChannel.label,
                      })
                    }
                  />
                ))}
              </div>
            ) : (
              <Masonry
                videos={sortedItems as VideoCard[]}
                wide={wide}
                scopeKey={activeChannel.id}
                onOpen={(v, visible) =>
                  push({
                    kind: "feed",
                    videoIds: visible.map((x) => x.id),
                    index: visible.findIndex((x) => x.id === v.id),
                    title: activeChannel.label,
                  })
                }
              />
            ))}

          {loading && sortedItems.length === 0 && (
            <PosterGridSkeleton count={wide ? 10 : 6} wide={wide} />
          )}

          <div ref={sentinel} className="h-10" aria-hidden="true" />
          {loading && sortedItems.length > 0 && (
            <div className="flex justify-center py-3">
              <Loader className="w-6 h-6" />
            </div>
          )}
          {!loading &&
            !err &&
            activeChannel &&
            (metricSort === "default" ? page >= pages : false) &&
            sortedItems.length > 0 && (
              <div className="text-center text-[12px] text-dim py-3">
                {tr("category.youveReachedTheEnd")}
              </div>
            )}
        </div>
        </div>
      )}
      </div>

      {activeSubEntry === "home" && (hasServerSorts || hasListSorts) && (
        <div className="shrink-0 px-4 pb-2 flex items-center gap-2">
          {hasServerSorts && (
            <div className="flex-1 min-w-0 flex items-center gap-1.5 scroll-x">
              {serverSorts.map((tab) => (
                <Button
                  aria-pressed={serverSort === tab.key}
                  key={tab.key}
                  onClick={() => setServerSort(tab.key)}
                  className="ios-filter-pill shrink-0"
                >
                  {tab.name}
                </Button>
              ))}
            </div>
          )}
          <VideoSortMenu
            value={metricSort}
            direction={metricDirection}
            onChange={changeMetricSort}
            serverOptions={hasListSorts ? listSorts : undefined}
            serverValue={orderSort}
            onServerChange={hasListSorts ? setOrderSort : undefined}
          />
        </div>
      )}
      {activeSubEntry === "home" && (
        <ScrollEdgeButtons target={scroller} inset="tab" active={active} />
      )}
    </div>
  );
}
