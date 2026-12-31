import { memo, useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { fmt, fmtTime } from "../../../shared/api/api";
import { cardIdentityKey, isPostCard } from "../../../shared/api/cardKind";
import type { VideoCard } from "../../../shared/api/types";
import { ICheck, IHeartF, IPlayF, IStarF } from "../../../shared/ui/icons";
import { Img } from "../../../shared/ui/ui";
import { getCachedCoverRatio, shouldContainCoverForAspect, useCoverAspect, type CoverRole } from "../../../shared/ui/coverFit";
import { Button } from "../../../shared/ui/ios/controls";
import { FilteredContent } from "../../../shared/ui/FilteredContent";
import { VirtualMediaGrid } from "../../../shared/ui/VirtualMediaGrid";
import { tr, useLocale } from "../../../shared/i18n";
import { formatDay } from "../../../shared/lib/time";

export { VirtualMediaGrid, MEDIA_GRID_VIRTUALIZE_THRESHOLD } from "../../../shared/ui/VirtualMediaGrid";

const NEW_BADGE_WINDOW_SECONDS = 72 * 3600;
const NEW_BADGE_CLOCK_SKEW_SECONDS = 600;

export type CornerBadge = { label: string; tone: "original" | "hot" | "new" | "update" };

const cornerBadgeCache = new Map<string, readonly CornerBadge[]>();

/** 卡片时长：秒数（number 或纯数字串）格式化为 h:mm:ss / m:ss；已是时钟串或其他文案原样展示；空值/0 返回 ""。 */
function formatCardDuration(raw?: number | string | null): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? fmtTime(raw) : "";
  }
  const text = String(raw).trim();
  if (!text) return "";
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const sec = Number(text);
    return Number.isFinite(sec) && sec > 0 ? fmtTime(sec) : "";
  }
  return text;
}

function isNewRelease(newAt?: number): boolean {
  if (!newAt || !Number.isFinite(newAt) || newAt <= 0) return false;
  if (newAt === 1) return true;
  const age = Math.floor(Date.now() / 1000) - newAt;
  return age >= -NEW_BADGE_CLOCK_SKEW_SECONDS && age < NEW_BADGE_WINDOW_SECONDS;
}

function videoCornerBadges(v: VideoCard, locale: string): readonly CornerBadge[] | undefined {
  const mask =
    (v.is_hot === true || Number(v.is_hot) === 1 ? 1 : 0) |
    (isNewRelease(v.new_at) ? 2 : 0) |
    (Number(v.is_original) === 1 ? 4 : 0);
  if (mask === 0) return undefined;
  const key = `${locale}:${mask}`;
  let cached = cornerBadgeCache.get(key);
  if (!cached) {
    if (cornerBadgeCache.size >= 64) cornerBadgeCache.clear();
    const badges: CornerBadge[] = [];
    if (mask & 1) badges.push({ label: tr("shared.hot"), tone: "hot" });
    if (mask & 2) badges.push({ label: tr("shared.new"), tone: "new" });
    if (mask & 4) badges.push({ label: tr("shared.original"), tone: "original" });
    cached = badges.slice(0, 2);
    cornerBadgeCache.set(key, cached);
  }
  return cached;
}

function ScoreBadge({ score }: { score: number }) {
  return Number.isFinite(score) && score > 0 ? <span className="ios-score-badge" aria-label={tr("shared.ratingWithValue", score.toFixed(1))}>
    <IStarF size={12} />{score.toFixed(1)}
  </span> : null;
}

export const MediaCard = memo(function MediaCard({ title, cover, coverFallbacks, coverSourceId, sourceTag, subtitle, badge, badgeTone = "default", cornerBadges, episode, progress, progressLabel, score, dateLabel, dateMetaRight = false, duration, priority = false, fetchPriority, itemId, itemKey, onOpen, onOpenId, onOpenKey, blockedReason, onLongPress, onLongPressId, onLongPressKey, selectionMode = false, selected = false, coverRole = "video" }: {
  title: string; cover: string; coverFallbacks?: readonly string[]; coverSourceId?: string | null; sourceTag?: string; subtitle?: string; badge?: string; badgeTone?: "default" | "update"; cornerBadges?: readonly CornerBadge[]; episode?: string; progress?: string; progressLabel?: string; score?: number; dateLabel?: string; dateMetaRight?: boolean; duration?: number | string; priority?: boolean; fetchPriority?: "high" | "low" | "auto"; itemId?: number; itemKey?: string; onOpen?: () => void; onOpenId?: (id: number) => void; onOpenKey?: (key: string) => void; blockedReason?: string | null;
  onLongPress?: () => void; onLongPressId?: (id: number) => void; onLongPressKey?: (key: string) => void; selectionMode?: boolean; selected?: boolean; coverRole?: CoverRole;
}) {
  useLocale();
  const frameAspect = useCoverAspect(true);
  const [coverRatio, setCoverRatio] = useState<number | undefined>(() =>
    cover ? getCachedCoverRatio(cover) : undefined,
  );
  const isContain =
    coverRatio !== undefined && shouldContainCoverForAspect(coverRatio, frameAspect);
  const pressTimer = useRef<number | undefined>(undefined);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const clearPress = () => {
    window.clearTimeout(pressTimer.current);
    pressTimer.current = undefined;
    pressStart.current = null;
  };
  useEffect(() => clearPress, []);
  const open = () => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    if (onOpenKey && itemKey !== undefined) onOpenKey(itemKey);
    else if (onOpenId && itemId !== undefined) onOpenId(itemId);
    else onOpen?.();
  };
  const hasLongPress = Boolean(onLongPress || (onLongPressKey && itemKey !== undefined) || (onLongPressId && itemId !== undefined));
  const triggerLongPress = () => {
    suppressClick.current = true;
    clearPress();
    if (onLongPressKey && itemKey !== undefined) onLongPressKey(itemKey);
    else if (onLongPressId && itemId !== undefined) onLongPressId(itemId);
    else onLongPress?.();
  };
  const releaseSuppressClick = () => { window.setTimeout(() => { suppressClick.current = false; }, 0); };
  const pressProps: ButtonHTMLAttributes<HTMLButtonElement> = hasLongPress ? {
    onPointerDown: event => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      suppressClick.current = false;
      clearPress();
      pressStart.current = { x: event.clientX, y: event.clientY };
      pressTimer.current = window.setTimeout(triggerLongPress, 550);
    },
    onPointerMove: event => {
      const start = pressStart.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) clearPress();
    },
    onPointerUp: () => { clearPress(); if (suppressClick.current) releaseSuppressClick(); },
    onPointerCancel: () => { clearPress(); suppressClick.current = false; },
    onContextMenu: event => {
      event.preventDefault();
      if (!suppressClick.current) { triggerLongPress(); releaseSuppressClick(); }
    },
    onDragStart: event => event.preventDefault(),
  } : {};
  const selection = selectionMode ? <span className="ios-poster-select" aria-hidden="true">{selected && <ICheck size={16} strokeWidth={2.4} />}</span> : null;
  const className = `ios-poster${hasLongPress ? " has-long-press" : ""}${selected ? " is-selected" : ""}${isContain ? " is-contain" : ""}`;
  const ariaLabel = selectionMode ? `${selected ? tr("shared.deselect") : tr("shared.select")}${title}` : title;
  if (blockedReason) return <Button onClick={open} className={className} aria-label={selectionMode ? ariaLabel : tr("shared.contentMatchedABlockedTagView")}
    aria-pressed={selectionMode ? selected : undefined} {...pressProps}>
    <span className="ios-poster-art flex flex-col items-center justify-center gap-3 px-3 text-center text-mut">
      <span className="text-[14px] font-semibold">{tr("shared.blockedByTagFilter")}</span>
      <span className="text-[12px] break-words">{blockedReason}</span>
      <span className="text-[13px] text-primary">{tr("shared.viewNotice")}</span>
      {selection}
    </span>
    <span className="ios-poster-title">{tr("shared.blockedContent")}</span>
    {sourceTag ? (
      <span className="ios-poster-meta">
        <span className="ios-poster-source" title={sourceTag}>{sourceTag}</span>
        {progress && <span className="ios-poster-subtitle">{progress}</span>}
      </span>
    ) : progress && <span className="ios-poster-subtitle">{progress}</span>}
  </Button>;
  const hasScore = !selectionMode && typeof score === "number" && Number.isFinite(score) && score > 0;
  const hasCornerBadges = Boolean(cornerBadges && cornerBadges.length > 0);
  const durText = formatCardDuration(duration);
  const hasBottomMeta = Boolean(episode || progress || durText);
  /* 网格布局：日期移到标题下方标签行最右；其余布局仍按原条件显示。 */
  const metaDate = dateMetaRight ? dateLabel : (!progress ? dateLabel : undefined);
  return <Button onClick={open} className={className} aria-label={ariaLabel} aria-pressed={selectionMode ? selected : undefined} {...pressProps}>
    <span className={`ios-poster-art${badge || hasCornerBadges ? " has-poster-badge" : ""}${hasScore ? " has-score-badge" : ""}${selectionMode ? " has-selection-badge" : ""}${isContain ? " is-contain" : ""}`}>
      <span className="ios-poster-art-box">
        <Img src={cover} fallbacks={coverFallbacks} sourceId={coverSourceId} alt="" eager={priority} fetchPriority={fetchPriority} adaptive coverRole={coverRole} onCoverRatio={setCoverRatio} />
        {hasCornerBadges ? (
          <span className={`ios-poster-badges${cornerBadges!.length === 2 ? " is-paired" : ""}`}>
            {cornerBadges!.map((item) => (
              <span key={item.tone} className={`ios-poster-flag is-${item.tone}`}>{item.label}</span>
            ))}
          </span>
        ) : badge && <span className={`ios-poster-badge${badgeTone === "update" ? " is-update" : ""}`}>{badge}</span>}
        {hasScore && <ScoreBadge score={score} />}
        {hasBottomMeta && (
          <span className={`ios-poster-progress${episode && progress ? " has-split" : ""}`}>
            {progress && (
              <span className="ios-poster-views" aria-label={progressLabel || progress}><IPlayF size={11} />{progress}</span>
            )}
            <span className="ios-poster-progress-side">
              {episode && <span className="ios-poster-ep">{episode}</span>}
              {durText && !episode && <span className="ios-poster-duration">{durText}</span>}
              {!dateMetaRight && dateLabel && <span className="ios-poster-date">{dateLabel}</span>}
            </span>
          </span>
        )}
        <span className="ios-poster-play" aria-hidden="true"><IPlayF size={23} /></span>
        {selection}
      </span>
    </span>
    <span className="ios-poster-title">{title}</span>
    {sourceTag ? (
      <span className="ios-poster-meta">
        <span className="ios-poster-source" title={sourceTag}>{sourceTag}</span>
        {subtitle && <span className="ios-poster-subtitle">{subtitle}</span>}
        {metaDate && <span className="ios-poster-date">{metaDate}</span>}
      </span>
    ) : subtitle || metaDate ? (
      <span className="ios-poster-meta">
        {subtitle && <span className="ios-poster-subtitle">{subtitle}</span>}
        {metaDate && <span className="ios-poster-date">{metaDate}</span>}
      </span>
    ) : null}
  </Button>;
});

function episodeTotal(v: VideoCard): number {
  return Number(v.total_episodes) > 0 ? Number(v.total_episodes) : Number(v.episode_count);
}

function episodeStatusLabel(v: VideoCard): string {
  const total = episodeTotal(v);
  if (!("is_finished" in v)) return total > 0 ? tr("account.allEps", total) : "";
  if (total <= 0) return "";
  if (v.is_finished) return total === 1 ? "" : tr("account.allEpsFinished", total);
  const ongoing = Number(v.episode_count) > 0 ? Number(v.episode_count) : total;
  return ongoing > 0 ? tr("account.updatedToEp", ongoing) : "";
}

/** 播放量为 0 / 无效值时返回空串，封面不渲染播放量角标。 */
function hotViews(v: VideoCard): { text: string; label: string } {
  if (Number(v.hot) > 0) {
    const text = fmt(v.hot);
    return { text, label: tr("shared.plays", text) };
  }
  return { text: "", label: "" };
}

export const WaterfallCard = memo(function WaterfallCard({ v, onOpen, onOpenVideo, priority = false }: {
  v: VideoCard; onOpen?: () => void; onOpenVideo?: (v: VideoCard) => void; priority?: boolean;
}) {
  const locale = useLocale();
  const handleOpen = useCallback(() => {
    if (onOpenVideo) onOpenVideo(v);
    else onOpen?.();
  }, [onOpenVideo, onOpen, v]);
  if (isPostCard(v)) {
    return <MediaCard title={v.title} cover={v.cover} coverFallbacks={v.cover_fallbacks} coverRole="post" onOpen={handleOpen} priority={priority}
      badge={tr("common.posts")}
      subtitle={v.tags?.slice(0, 2).join(" · ") || (Number(v.hot) > 0 ? tr("common.views", fmt(v.hot)) : undefined)}
      dateLabel={formatDay(v.created_at)} dateMetaRight />;
  }
  const hot = hotViews(v);
  return <MediaCard title={v.title} cover={v.cover} coverFallbacks={v.cover_fallbacks} onOpen={handleOpen} priority={priority} score={v.score}
    cornerBadges={videoCornerBadges(v, locale)}
    episode={episodeStatusLabel(v)}
    subtitle={v.tags?.slice(0, 2).join(" · ") || v.author?.name || ""}
    dateLabel={formatDay(v.last_ep_at ?? v.new_at)} dateMetaRight
    duration={v.duration}
    progress={hot.text}
    progressLabel={hot.label} />;
});

const getVideoCardKey = (v: VideoCard) => cardIdentityKey(v);

const MasonryGrid = memo(function MasonryGrid({ visible, onOpen, wide, scopeKey }: {
  visible: VideoCard[]; onOpen: (v: VideoCard, visible: VideoCard[]) => void; wide: boolean; scopeKey?: string | number;
}) {
  const latestRef = useRef({ visible, onOpen });
  latestRef.current = { visible, onOpen };
  const handleOpenVideo = useCallback((v: VideoCard) => {
    latestRef.current.onOpen(v, latestRef.current.visible);
  }, []);
  const renderCard = useCallback((v: VideoCard, index: number) => (
    <WaterfallCard v={v} priority={index < 2} onOpenVideo={handleOpenVideo} />
  ), [handleOpenVideo]);
  return (
    <VirtualMediaGrid
      items={visible}
      wide={wide}
      scopeKey={scopeKey}
      dataUi="media-grid"
      getKey={getVideoCardKey}
      renderItem={renderCard}
    />
  );
});

export function Masonry({ videos, onOpen, wide = false, scopeKey }: {
  videos: VideoCard[]; onOpen: (v: VideoCard, visible: VideoCard[]) => void; wide?: boolean; gap?: string; scopeKey?: string | number;
}) {
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const stableOnOpen = useCallback((v: VideoCard, visible: VideoCard[]) => {
    onOpenRef.current(v, visible);
  }, []);
  const renderGrid = useCallback((visible: VideoCard[]) => (
    <MasonryGrid visible={visible} onOpen={stableOnOpen} wide={wide} scopeKey={scopeKey} />
  ), [stableOnOpen, wide, scopeKey]);
  return <FilteredContent items={videos} scopeKey={scopeKey} hideBanner>{renderGrid}</FilteredContent>;
}

export const RowCard = memo(function RowCard({ v, onOpen, onOpenVideo, priority = false, fetchPriority, layout = "rail" }: {
  v: VideoCard; onOpen?: () => void; onOpenVideo?: (v: VideoCard) => void; priority?: boolean; fetchPriority?: "high" | "low" | "auto"; layout?: "rail" | "row";
}) {
  const locale = useLocale();
  const handleOpen = useCallback(() => {
    if (onOpenVideo) onOpenVideo(v);
    else onOpen?.();
  }, [onOpenVideo, onOpen, v]);
  if (isPostCard(v)) {
    return <div className="ios-row-card"><MediaCard title={v.title} cover={v.cover} coverFallbacks={v.cover_fallbacks} coverRole="post" priority={priority} fetchPriority={fetchPriority} onOpen={handleOpen}
      badge={tr("common.posts")}
      subtitle={v.tags?.slice(0, 2).join(" · ") || (Number(v.hot) > 0 ? tr("common.views", fmt(v.hot)) : undefined)} />
    </div>;
  }
  const hot = hotViews(v);
  const views = hot.text;
  const badges = videoCornerBadges(v, locale);
  if (layout === "row") {
    const epLabel = episodeStatusLabel(v);
    const dayLabel = formatDay(v.last_ep_at ?? v.new_at);
    const durText = formatCardDuration(v.duration);
    return <div className="ios-row-card-row" onClick={handleOpen} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleOpen(); } }}>
      <Button onClick={handleOpen} className="ios-poster ios-row-card-row-cover" aria-label={hot.label}>
        <span className="ios-poster-art">
          <Img src={v.cover} fallbacks={v.cover_fallbacks} eager={priority} adaptive />
          <span className="ios-row-card-row-meta">
            {views && (
              <span className="ios-poster-views">
                <IPlayF size={11} />{views}
              </span>
            )}
            {durText && !epLabel && <span className="ios-poster-duration">{durText}</span>}
          </span>
        </span>
      </Button>
      <div className="ios-row-card-row-info">
        <strong className="ios-row-card-row-title">{v.title}</strong>
        <div className="ios-row-card-row-tags">
          {typeof v.score === "number" && v.score > 0 && <span className="ios-row-card-row-tag is-score">{v.score.toFixed(1)}分</span>}
          {badges?.map((b) => <span key={b.tone} className={`ios-row-card-row-tag is-${b.tone}`}>{b.label}</span>)}
          {v.tags?.slice(0, 2).map((t) => <span key={t} className="ios-row-card-row-tag">{t}</span>)}
        </div>
        {(epLabel || dayLabel) && (
          <span className="ios-row-card-row-update">
            {epLabel && <span>{epLabel}</span>}
            {dayLabel && <span className="ios-row-card-row-date">{dayLabel}</span>}
          </span>
        )}
        {v.description && <span className="ios-row-card-row-intro">{v.description}</span>}
      </div>
    </div>;
  }
  return <div className="ios-row-card"><MediaCard title={v.title} cover={v.cover} coverFallbacks={v.cover_fallbacks} score={v.score} priority={priority} fetchPriority={fetchPriority} onOpen={handleOpen}
    cornerBadges={videoCornerBadges(v, locale)}
    episode={episodeStatusLabel(v)}
    progress={views}
    progressLabel={hot.label}
    duration={v.duration}
    subtitle={v.tags?.slice(0, 2).join(" · ") || v.author?.name || ""}
    dateLabel={formatDay(v.last_ep_at ?? v.new_at)} />
  </div>;
});

export type RankRowItem = {
  rank: number; video_id: number; title: string; cover: string; cover_fallbacks?: readonly string[];
  tags: string[]; score: number; metric_value: number; metric_label: string;
};

export const RankRow = memo(function RankRow({ item, onOpen, onOpenRank, metricMax, priority = false }: {
  item: RankRowItem;
  onOpen?: () => void; onOpenRank?: (item: RankRowItem) => void; metricMax: number; priority?: boolean;
}) {
  useLocale();
  const handleOpen = useCallback(() => {
    if (onOpenRank) onOpenRank(item);
    else onOpen?.();
  }, [onOpenRank, onOpen, item]);
  return <Button className="ios-rank-row" onClick={handleOpen}>
    <span className={`ios-rank-number ${item.rank < 4 ? "is-top" : ""}`}>{String(item.rank).padStart(2, "0")}</span>
    <span className="ios-rank-cover"><Img src={item.cover} fallbacks={item.cover_fallbacks} eager={priority} adaptive />{typeof item.score === "number" && <ScoreBadge score={item.score} />}</span>
    <span className="ios-rank-copy"><strong>{item.title}</strong><span>{item.tags?.slice(0, 2).join(" · ")}</span>
      <span className="ios-rank-meter" aria-hidden="true"><span style={{ width: `${Math.max(6, item.metric_value / Math.max(1, metricMax) * 100)}%` }} /></span>
    </span>
    <span className="ios-rank-metric"><IHeartF size={13} />{fmt(item.metric_value)}</span>
  </Button>;
});
