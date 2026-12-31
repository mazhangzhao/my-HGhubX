import "./category-new.css";
import { Button } from "../../../shared/ui/ios/controls";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  api,
  isMobile,
} from "../../../shared/api/api";
import { isSiteAccessError } from "../../../shared/api/errorFormat";
import type { SourceCategory } from "../../../shared/api/types";
import {
  useAccountScope,
  useNavigationActions,
  useSourceState,
} from "../../../shared/model/store";
import { useContentPreferences } from "../../../shared/model/contentPreferences";
import { ErrorRecoveryActions } from "../../../shared/ui/ErrorRecoveryActions";
import { ActiveSourcePill } from "../../../shared/ui/ActiveSourcePill";
import { CoverBlurToggle } from "../../../shared/ui/CoverBlurToggle";
import { setActiveCoverAspectChannel } from "../../../shared/ui/coverFit";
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
} from "../../../shared/ui/icons";
import { tr } from "../../../shared/i18n";
import {
  resolveCatalogSortTab,
  type CatalogSortTab,
} from "../../../shared/model/videoSort";
import {
  createPreviewVerificationGate,
  DIRECTORY,
} from "../previewVerificationGate";
import { TopicsPage, TagsPage } from "../../discover/Discover";
import { AuthorsPage } from "../../authors/AuthorsPage";
import { ChannelPane, type ResolvedChannel } from "./ChannelPane";
import { isCategoryMock, mockCategoryChannels } from "./categoryMock";

const MAX_RUNTIME_CATEGORIES = 200;
/** 常驻缓存的频道面板上限，超出按 LRU 淘汰最久未用的频道。 */
const KEEPALIVE_MAX = 8;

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

/* ================= 分类总览（Tab 全量列表） ================= */
export default function CategoryNew({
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
  const { preferences } = useContentPreferences();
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
        coverAspect: ch.coverAspect,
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
    if (isCategoryMock) {
      mockCategoryChannels().forEach((m) => {
        list.push({
          id: m.id,
          label: m.label,
          kind: m.kind,
          Icon: resolveCatalogIcon("film", IFilm),
        });
      });
    }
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
  const tabStripRef = useRef<HTMLDivElement>(null);
  const underlineRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (activeTab >= tabs.length) setActiveTab(0);
  }, [tabs.length, activeTab]);

  // 手势/点击切换频道后：把选中 pill 横向滚动到条内居中可见，并让共享金色指示条平滑平移到选中项。
  useLayoutEffect(() => {
    const rail = tabStripRef.current;
    if (!rail) return;
    const pills = [...rail.querySelectorAll("button")];
    const pill = pills[activeTab];
    if (!pill) return;
    const maxLeft = Math.max(0, rail.scrollWidth - rail.clientWidth);
    const target = pill.offsetLeft - (rail.clientWidth - pill.offsetWidth) / 2;
    rail.scrollLeft = Math.max(0, Math.min(maxLeft, target));
    const underline = underlineRef.current;
    if (underline) {
      underline.style.left = `${pill.offsetLeft}px`;
      underline.style.width = `${pill.offsetWidth}px`;
    }
  }, [activeTab, tabs.length]);

  const activeChannel = tabs[Math.min(activeTab, tabs.length - 1)];
  const activeChannelId = activeChannel?.id;

  // 频道级封面框比例覆盖：当前频道声明优先，离开分类页或切回无声明频道时回退源级。
  useEffect(() => {
    setActiveCoverAspectChannel(activeChannel?.coverAspect);
    return () => setActiveCoverAspectChannel(null);
  }, [activeChannel?.coverAspect]);

  // 已访问过的频道常驻挂载、非当前项用 CSS 隐藏，各自列表/滚动/排序得以保留且不重拉；
  // 超出常驻上限时淘汰最久未用的频道。
  const [visitedIds, setVisitedIds] = useState<string[]>([]);
  useEffect(() => {
    if (!activeChannelId) return;
    setVisitedIds((prev) => {
      const rest = prev.filter((x) => x !== activeChannelId);
      const next = [...rest, activeChannelId];
      return next.length > KEEPALIVE_MAX ? next.slice(next.length - KEEPALIVE_MAX) : next;
    });
  }, [activeChannelId]);

  const renderedChannels = tabs.filter(
    (t) => t.id === activeChannelId || visitedIds.includes(t.id),
  );

  const channelScope = JSON.stringify([
    activeSource?.id ?? "",
    activeSource?.version ?? "",
    activeSource?.installedAt ?? 0,
    accountScope,
    accountGeneration(),
    lineEpoch,
  ]);

  const listSorts = useMemo<CatalogSortTab[]>(
    () =>
      (activeSource?.catalog?.sorts ?? [])
        .map((sort) => resolveCatalogSortTab(sort, tr))
        .filter((tab) => tab.key),
    [activeSource?.catalog?.sorts],
  );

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
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dy) > 18) {
      if (dy > 0) setGridExpanded(true);
      else setGridExpanded(false);
    }
  };

  const goTab = (index: number) => {
    if (index === activeTabRef.current) return;
    setActiveTab(index);
  };
  const switchTab = (index: number) => goTab(index);

  const retryBlocked = () => {
    if (!block || block.busy || gate.first() !== block || !active) return;
    if (block.target === DIRECTORY) loadRuntimeCategories();
  };

  return (
    <div className="ios-page absolute inset-0 bg-bg flex flex-col hghubx-new-pane">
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
            <>
              <CoverBlurToggle />
              <ActiveSourcePill className="ios-category-source-pill" />
            </>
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
            ref={tabStripRef}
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
                className="ios-filter-pill ios-category-channel-tab shrink-0"
              >
                {tab.label}
              </Button>
            ))}
            <span ref={underlineRef} className="channel-tab-underline" aria-hidden="true" />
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

      {activeSubEntry === "home" && activeChannel && (
        <>
          {renderedChannels.map((channel) => {
            const isActive = channel.id === activeChannelId;
            const channelIndex = tabs.findIndex((t) => t.id === channel.id);
            return (
              <div
                key={channel.id}
                className="category-pane-host-wrap"
                style={{ display: isActive ? undefined : "none" }}
              >
                <ChannelPane
                  channel={channel}
                  wide={wide}
                  active={isActive}
                  paused={paused}
                  filtering={filtering}
                  scopeKey={channelScope}
                  listSorts={listSorts}
                  layoutMode={layoutMode}
                  onOpenPost={handleOpenPost}
                  onOpenVideo={(videoIds, index, title) =>
                    push({ kind: "feed", videoIds, index, title })
                  }
                  onSwitchChannel={switchTab}
                  tabIndex={channelIndex}
                  tabCount={tabs.length}
                />
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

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
