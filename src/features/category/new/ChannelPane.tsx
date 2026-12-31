import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  catalogSortDefaultKey,
  fmt,
  isMobile,
  type CatalogSort,
} from "../../../shared/api/api";
import type { Post, VideoCard } from "../../../shared/api/types";
import { IFilm, IRefresh } from "../../../shared/ui/icons";
import { Loader } from "../../../shared/ui/ios/effects";
import { Button } from "../../../shared/ui/ios/controls";
import {
  PULL_REFRESHING_HEIGHT,
  usePullToRefresh,
} from "../../../shared/lib/usePullToRefresh";
import {
  MediaCard,
  Masonry,
  VirtualMediaGrid,
} from "./cards-new";
import { FilteredContent } from "../../../shared/ui/FilteredContent";
import { Empty, PosterGridSkeleton } from "../../../shared/ui/ui";
import { ErrorRecoveryActions } from "../../../shared/ui/ErrorRecoveryActions";
import { VideoSortMenu } from "../../../shared/ui/VideoSortMenu";
import { ScrollEdgeButtons } from "../../../shared/ui/ScrollEdgeButtons";
import {
  resolveCatalogSortTab,
  type CatalogSortTab,
  type VideoSortMetric,
  type VideoSortDirection,
  sortVideosByMetric,
} from "../../../shared/model/videoSort";
import { usePaginatedList } from "../../../shared/lib/usePaginatedList";
import { isCategoryMock, mockCategoryPage } from "./categoryMock";
import { useTabSwipe } from "../../../shared/ui/hooks/useTabSwipe";
import { useContentPreferences } from "../../../shared/model/contentPreferences";
import { tr } from "../../../shared/i18n";

export type ResolvedChannel = {
  id: string;
  label: string;
  kind: "video" | "post" | "feed";
  coverAspect?: "portrait" | "landscape" | "square" | "auto";
  sorts?: readonly CatalogSort[];
  preview?: { cate?: string; moreCate?: string };
  Icon: typeof IFilm;
};

const PAGE_SIZE = 20;

type ChannelPaneProps = {
  channel: ResolvedChannel;
  wide: boolean;
  /** 当前面板是否处于可见激活态（暂停骨架/边缘按钮）。 */
  active: boolean;
  /** 验证门是否暂停了目录加载。 */
  paused: boolean;
  /** 内容过滤是否激活。 */
  filtering: boolean;
  /** 父级派生的源/账号/线路代次稳定键，用于跨代次丢弃列表。 */
  scopeKey: string;
  /** 源声明的全局列表排序（catalog.sorts），已解析为可渲染选项。 */
  listSorts: CatalogSortTab[];
  onOpenPost: (id: number) => void;
  onOpenVideo: (videoIds: number[], index: number, title: string) => void;
  onSwitchChannel: (index: number) => void;
  tabIndex: number;
  tabCount: number;
};

/**
 * 单个分类频道的列表面板。
 *
 * 每个频道作为独立实例常驻挂载（非当前频道由父级 CSS 隐藏），内部自持分页、排序、滚动位置，
 * 切回时数据与滚动位置保留，不再随频道切换重置重拉。
 */
export function ChannelPane({
  channel,
  wide,
  active,
  paused,
  filtering,
  scopeKey,
  listSorts,
  onOpenPost,
  onOpenVideo,
  onSwitchChannel,
  tabIndex,
  tabCount,
}: ChannelPaneProps) {
  const { blockReason } = useContentPreferences();
  const serverSorts = useMemo<CatalogSortTab[]>(
    () =>
      (channel.sorts ?? [])
        .map((sort) => resolveCatalogSortTab(sort, tr))
        .filter((tab) => tab.key),
    [channel.sorts],
  );
  const hasServerSorts =
    !channel || channel.kind === "feed" ? false : serverSorts.length > 0;
  const hasListSorts =
    !channel || channel.kind === "feed" ? false : listSorts.length > 0;

  const [serverSort, setServerSort] = useState("");
  const [orderSort, setOrderSort] = useState("");
  const [metricSort, setMetricSort] = useState<VideoSortMetric>("default");
  const [metricDirection, setMetricDirection] =
    useState<VideoSortDirection>("desc");

  useEffect(() => {
    setServerSort(
      serverSorts.find((t) => t.isDefault)?.key ?? serverSorts[0]?.key ?? "",
    );
    setOrderSort(hasListSorts ? catalogSortDefaultKey(listSorts) : "");
    setMetricSort("default");
    setMetricDirection("desc");
  }, [channel.id, serverSorts, hasListSorts, listSorts]);

  const fetchPage = useCallback(
    (targetPage: number, sortValue: string, orderValue: string) => {
      if (!channel)
        return Promise.resolve({
          items: [],
          pagination: { page: targetPage, pages: 1, size: PAGE_SIZE, total: 0 },
        });
      if (isCategoryMock) {
        return Promise.resolve(
          mockCategoryPage(channel.kind, channel.label, targetPage, PAGE_SIZE),
        );
      }
      if (channel.kind === "post") {
        const route = channel.id === "__posts__" ? "" : channel.id;
        return api.postCategory(route, targetPage, PAGE_SIZE, "latest");
      }
      if (channel.kind === "feed" || channel.id === "__feed__") {
        return api.feed(targetPage, PAGE_SIZE);
      }
      return api.category(
        channel.preview?.cate?.trim() || channel.id,
        targetPage,
        PAGE_SIZE,
        hasServerSorts && sortValue ? sortValue : undefined,
        false,
        hasListSorts && orderValue ? orderValue : undefined,
      );
    },
    [channel, hasServerSorts, hasListSorts],
  );

  const resetKey = `${scopeKey}:${channel.id}:${serverSort}:${orderSort}:${metricSort}:${metricDirection}`;
  const {
    items,
    page,
    pages,
    loading,
    err,
    reliable,
    loadMore,
    goToPage,
    scroller,
    sentinel,
  } = usePaginatedList<VideoCard | Post>({
    enabled: Boolean(channel) && !paused,
    filtering,
    isVisible: (item) =>
      !blockReason((item as VideoCard).tags ?? (item as Post).tags ?? undefined),
    resetKey,
    rootMargin: "750px",
    getId: (item) => item.id,
    request: (next) => fetchPage(next, serverSort, orderSort),
  });

  const sortedItems = useMemo(() => {
    if (channel?.kind === "post") return items as Post[];
    return sortVideosByMetric(
      items as VideoCard[],
      metricSort,
      metricDirection,
    );
  }, [items, channel?.kind, metricSort, metricDirection]);

  const reload = useCallback(() => loadMore(true), [loadMore]);

  const { pullContentRef, pullIndicatorRef, pullStage } = usePullToRefresh({
    scrollRef: scroller,
    active,
    disabled: page > 1,
    refreshing: loading,
    onRefresh: reload,
  });

  const [pageEditing, setPageEditing] = useState(false);
  const [pageDraft, setPageDraft] = useState("");
  const pageEditingRef = useRef(false);
  pageEditingRef.current = pageEditing;

  // 滑动/滚动列表时收起分页输入框，不保持聚焦
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const release = () => {
      if (pageEditingRef.current) setPageEditing(false);
    };
    el.addEventListener("touchstart", release, { passive: true });
    el.addEventListener("scroll", release);
    return () => {
      el.removeEventListener("touchstart", release);
      el.removeEventListener("scroll", release);
    };
  }, [scroller]);

  const jumpToPage = useCallback(
    (target: number) => {
      if (scroller.current) scroller.current.scrollTop = 0;
      void goToPage(target);
    },
    [goToPage],
  );

  const startPageEdit = () => {
    setPageDraft(String(page));
    setPageEditing(true);
  };

  const submitPageDraft = () => {
    const n = parseInt(pageDraft, 10);
    setPageEditing(false);
    if (Number.isFinite(n) && n >= 1) jumpToPage(n);
  };

  const changeMetricSort = (
    value: VideoSortMetric,
    direction: VideoSortDirection = "desc",
  ) => {
    if (value === metricSort && direction === metricDirection) return;
    if (scroller.current) scroller.current.scrollTop = 0;
    setMetricSort(value);
    setMetricDirection(direction);
  };

  const paneHostRef = useRef<HTMLDivElement>(null);
  const channelTabSwipe = useTabSwipe<HTMLDivElement>({
    rootRef: paneHostRef,
    tabIndex: Math.max(0, tabIndex),
    tabCount,
    onTabChange: onSwitchChannel,
  });

  const isPostChannel = channel?.kind === "post";

  let emptyState = null;
  if (channel && !err && !loading && sortedItems.length === 0) {
    emptyState = (
      <Empty
        icon={<channel.Icon size={26} />}
        title={tr("category.noContent")}
        action={tr("common.refresh")}
        onAction={reload}
      />
    );
  } else if (err && sortedItems.length === 0) {
    emptyState = (
      <Empty
        icon={channel ? <channel.Icon size={26} /> : <IFilm size={26} />}
        title={tr("common.loadFailed")}
        sub={err}
        action={tr("common.retry")}
        onAction={reload}
      >
        <ErrorRecoveryActions
          variant="surface"
          error={err}
          disabled={loading}
          onRetry={reload}
          recoveryKey={resetKey}
          className="mt-3"
        />
      </Empty>
    );
  }

  return (
    <div ref={paneHostRef} className="category-pane-host">
      <div className={`category-pane${!isCategoryMock && sortedItems.length > 0 ? " category-pane-enter" : ""}`}>
        {(hasServerSorts || hasListSorts) && (
          <div className="shrink-0 px-4 pb-2 flex items-center gap-2">
            {hasServerSorts && (
              <div className="flex-1 min-w-0 flex items-center gap-1.5 scroll-x">
                {serverSorts.map((tab) => (
                  <Button
                    key={tab.key}
                    aria-pressed={serverSort === tab.key}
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
        <div
          ref={scroller}
          {...channelTabSwipe}
          style={{
            touchAction: "pan-y",
            paddingTop: 0,
            paddingLeft: "15px",
            paddingRight: "15px",
          }}
          className="category-cover-surface relative flex-1 scroll-y pt-3.5 pb-8"
          aria-busy={loading}
        >
          {isMobile && (
            <div
              ref={pullIndicatorRef}
              role={loading || pullStage !== "idle" ? "status" : undefined}
              aria-hidden={!(loading || pullStage !== "idle") || undefined}
              className="pointer-events-none absolute inset-x-0 opacity-0 flex items-center justify-center gap-2 text-[12px] text-mut overflow-hidden"
              style={{ height: PULL_REFRESHING_HEIGHT, top: -PULL_REFRESHING_HEIGHT }}
            >
              {loading ? (
                <Loader className="w-4 h-4" />
              ) : (
                <IRefresh size={14} className={pullStage === "ready" ? "text-primary rotate-180 transition-transform duration-150" : "transition-transform duration-150"} />
              )}
              <span>
                {loading
                  ? tr("account.refreshing")
                  : pullStage === "ready"
                    ? tr("account.releaseToRefresh")
                    : tr("account.pullDownToRefresh")}
              </span>
            </div>
          )}
          <div ref={pullContentRef}>
          {emptyState}

          {sortedItems.length > 0 &&
            (isPostChannel ? (
              <FilteredContent
                items={sortedItems as Post[]}
                scopeKey={`post:${channel.id}`}
                hideBanner
              >
                {(visible) => (
                  <VirtualMediaGrid
                    items={visible}
                    scopeKey={`post:${channel.id}`}
                    getKey={(p) => p.id}
                    renderItem={(p) => (
                      <MediaCard
                        itemId={p.id}
                        title={p.title}
                        cover={p.cover}
                        coverFallbacks={p.cover_fallbacks}
                        coverRole="post"
                        subtitle={tr("common.views", fmt(p.hot))}
                        onOpenId={onOpenPost}
                      />
                    )}
                  />
                )}
              </FilteredContent>
            ) : (
              <Masonry
                videos={sortedItems as VideoCard[]}
                wide={wide}
                scopeKey={channel.id}
                onOpen={(v, visible) =>
                  onOpenVideo(
                    visible.map((x) => x.id),
                    visible.findIndex((x) => x.id === v.id),
                    channel.label,
                  )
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
            channel &&
            (metricSort === "default" ? page >= pages : false) &&
            sortedItems.length > 0 && (
              <div className="text-center text-[12px] text-dim py-3">
                {tr("category.youveReachedTheEnd")}
              </div>
            )}
          </div>
        </div>

        {sortedItems.length > 0 && pages > 1 && reliable !== false && !err && (
          <div className="category-pager">
            {pageEditing ? (
              <input
                autoFocus
                className="category-pager-input"
                type="number"
                min={1}
                max={pages}
                value={pageDraft}
                onChange={(e) => setPageDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitPageDraft();
                  if (e.key === "Escape") setPageEditing(false);
                }}
                onBlur={submitPageDraft}
                aria-label={tr("category.jumpPage")}
              />
            ) : (
              <button
                type="button"
                className="category-pager-label"
                onClick={startPageEdit}
                title={tr("category.jumpPage")}
              >
                {tr("category.pageOf", page, pages)}
              </button>
            )}
          </div>
        )}
      </div>
      <ScrollEdgeButtons target={scroller} inset="tab" active={active} />
    </div>
  );
}
