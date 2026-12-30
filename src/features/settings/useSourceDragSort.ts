import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";

const LONG_PRESS_MS = 400;
const MOVE_CANCEL_PX = 10;

type SlotGeom = { top: number; height: number };

type Options = {
  /** Current visible source ids in render order. */
  items: readonly string[];
  enabled: boolean;
  /** Lazily cached per-slot geometry (top/height relative to the list container). */
  getGeometry?: () => Readonly<Record<string, SlotGeom>>;
  /** Fired while dragging to reorder the visible list optimistically. */
  onLiveReorder: (nextIds: readonly string[]) => void;
  /** Fired on release to persist the final order. */
  onCommit: (nextIds: readonly string[]) => void;
};

type Start = {
  pointerId: number;
  id: string;
  x: number;
  y: number;
  started: boolean;
  el: HTMLElement | null;
};

/**
 * Long-press to drag-sort a list of cards. The visual layout is positional
 * (cards sit in absolute slots whose `top` comes from their index), so slot
 * changes glide via a CSS transition — this hook only handles the gesture,
 * insertion-point detection, optimistic reorder and commit. It does not touch
 * any inline transform or layout style.
 *
 * Move / up / cancel are listened on `window` rather than the captured card:
 * the captured element can lose pointer capture mid-drag, and a card-bound
 * handler would then stop receiving events.
 *
 * A short tap still lets the card's own click handler run; once the long-press
 * threshold fires, the trailing click is suppressed via `consumeSuppressClick`.
 */
export function useSourceDragSort({ items, enabled, getGeometry, onLiveReorder, onCommit }: Options) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<Start | null>(null);
  const suppressRef = useRef(false);
  const touchMoveRef = useRef<((event: TouchEvent) => void) | null>(null);
  const frameRef = useRef<number | null>(null);
  const autoRafRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const getGeometryRef = useRef(getGeometry);
  getGeometryRef.current = getGeometry;
  const callbacksRef = useRef({ onLiveReorder, onCommit });
  callbacksRef.current = { onLiveReorder, onCommit };

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseCapture = useCallback((start: Start | null) => {
    const el = start?.el;
    if (el && start && el.hasPointerCapture?.(start.pointerId)) {
      try { el.releasePointerCapture(start.pointerId); } catch { /* ignore */ }
    }
  }, []);

  const detachTouchMove = useCallback(() => {
    if (touchMoveRef.current) {
      window.removeEventListener("touchmove", touchMoveRef.current);
      touchMoveRef.current = null;
    }
  }, []);

  const reorderTo = useCallback((start: Start, targetY: number) => {
    const ids = itemsRef.current;
    const geom = getGeometryRef.current?.();
    // 方向无关的间隙判定：找到最后一个中线在指针上方（含中线）的卡，把被拖卡插到它后面；
    // 指针在所有卡之上则插到最前。这样向下拖能落到目标卡后方，向上拖能落到目标卡前方。
    let insertAfterId: string | null = null;

    if (geom && containerRef.current) {
      // 用缓存几何算中线，避免每帧循环读取 DOM 触发强制同步布局。
      const containerTop = containerRef.current.getBoundingClientRect().top;
      for (const id of ids) {
        if (id === start.id) continue;
        const g = geom[id];
        if (!g) continue;
        const mid = containerTop + g.top + g.height / 2;
        if (targetY >= mid) insertAfterId = id;
        else break;
      }
    } else {
      const els = Array.from(containerRef.current?.querySelectorAll<HTMLElement>(".src-card") ?? []);
      for (const el of els) {
        if (el.dataset.id === start.id) continue;
        const rect = el.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (targetY >= mid) insertAfterId = el.dataset.id ?? null;
        else break;
      }
    }

    const next = ids.filter(x => x !== start.id);
    let idx = insertAfterId === null ? 0 : next.indexOf(insertAfterId) + 1;
    if (idx < 0 || idx > next.length) idx = next.length;
    next.splice(idx, 0, start.id);
    // 顺序未变化时不提交，避免无谓渲染与槽位过渡被重启；但仍返回最终顺序，供松手 flush 落库。
    const changed = next.length !== ids.length || next.some((id, i) => id !== ids[i]);
    if (changed) callbacksRef.current.onLiveReorder(next);
    return next;
  }, []);

  const getScroller = useCallback((): HTMLElement | null => {
    const el = containerRef.current;
    return el?.closest<HTMLElement>(".scroll-y") ?? el;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (autoRafRef.current !== null) {
      cancelAnimationFrame(autoRafRef.current);
      autoRafRef.current = null;
    }
  }, []);

  // 拖拽中指针停在滚动容器上下边缘带时自动滚动，越靠边速度越快；
  // 滚动一帧后按最新指针位置重算插入点，拖到底部/顶部以外的卡片也能到达。
  const startAutoScroll = useCallback(() => {
    if (autoRafRef.current !== null) return;
    const EDGE = 28;
    const tick = () => {
      autoRafRef.current = null;
      const s = startRef.current;
      const scroller = getScroller();
      if (!s || !scroller) return;
      const y = lastPointerRef.current.y;
      const rect = scroller.getBoundingClientRect();
      let delta = 0;
      if (y > rect.bottom - EDGE) {
        const depth = Math.max(0, Math.min(1, (rect.bottom - y) / EDGE));
        delta = 2 + (1 - depth) * 14;
      } else if (y < rect.top + EDGE) {
        const depth = Math.max(0, Math.min(1, (y - rect.top) / EDGE));
        delta = -(2 + (1 - depth) * 14);
      }
      if (delta !== 0) {
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        const prev = scroller.scrollTop;
        scroller.scrollTop = Math.max(0, Math.min(maxScroll, prev + delta));
        if (scroller.scrollTop !== prev) reorderTo(s, y);
      }
      autoRafRef.current = requestAnimationFrame(tick);
    };
    autoRafRef.current = requestAnimationFrame(tick);
  }, [getScroller, reorderTo]);

  const teardown = useCallback(() => {
    const start = startRef.current;
    if (!start) return;
    const wasDragging = start.started;
    // 高频触摸下最后一次 pointermove 可能还挂在 rAF 帧里；松手取消帧会丢掉最后定位，
    // 导致被拖卡停在上一个插入位置（偏上）。先按最后指针位置同步 flush 一次，
    // 并用 flush 算出的最终顺序落库，不依赖尚未刷新的 itemsRef。
    let finalOrder: readonly string[] | null = null;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      if (wasDragging) finalOrder = reorderTo(start, lastPointerRef.current.y);
    }
    stopAutoScroll();
    releaseCapture(start);
    clearTimer();
    detachTouchMove();
    startRef.current = null;
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleEnd);
    window.removeEventListener("pointercancel", handleEnd);
    if (wasDragging) {
      setDraggingId(null);
      callbacksRef.current.onCommit(finalOrder ?? itemsRef.current);
    }
  }, [clearTimer, releaseCapture, detachTouchMove, stopAutoScroll, reorderTo]);

  const handleMove = useCallback((e: PointerEvent) => {
    const start = startRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    if (!start.started) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_CANCEL_PX) {
        teardown();
      }
      return;
    }
    e.preventDefault();
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    // Coalesce high-frequency pointermove events to one reorder per frame.
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        const s = startRef.current;
        if (s) reorderTo(s, lastPointerRef.current.y);
      });
    }
  }, [reorderTo, teardown]);

  const handleEnd = useCallback((e: PointerEvent) => {
    const start = startRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    teardown();
  }, [teardown]);

  // Detach any window listeners / timer on unmount.
  useEffect(() => {
    return () => {
      clearTimer();
      detachTouchMove();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      stopAutoScroll();
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
  }, [clearTimer, detachTouchMove, handleMove, handleEnd, stopAutoScroll]);

  const onPointerDown = (id: string) => (event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || !event.isPrimary) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    suppressRef.current = false;
    clearTimer();
    const start: Start = { pointerId: event.pointerId, id, x: event.clientX, y: event.clientY, started: false, el: event.currentTarget };
    startRef.current = start;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture unsupported */
    }
    window.addEventListener("pointermove", handleMove, { passive: false });
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
    if (event.pointerType === "touch") {
      // 触摸序列单独挂非 passive touchmove：进入拖拽态后 preventDefault 中断浏览器纵向滚动抢占。
      const onTouchMove = (touchEvent: TouchEvent) => {
        const s = startRef.current;
        if (!s) return;
        const touch = touchEvent.touches[0];
        if (!touch) return;
        if (!s.started) {
          if (Math.hypot(touch.clientX - s.x, touch.clientY - s.y) > MOVE_CANCEL_PX) {
            teardown();
          }
          return;
        }
        if (touchEvent.cancelable) touchEvent.preventDefault();
      };
      window.addEventListener("touchmove", onTouchMove, { passive: false });
      touchMoveRef.current = onTouchMove;
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const s = startRef.current;
      if (!s) return;
      s.started = true;
      if (s.el) s.el.style.touchAction = "none";
      setDraggingId(id);
      suppressRef.current = true;
      startAutoScroll();
    }, LONG_PRESS_MS);
  };

  const consumeSuppressClick = () => {
    const suppressed = suppressRef.current;
    suppressRef.current = false;
    return suppressed;
  };

  return {
    containerRef,
    draggingId,
    bindCard: (id: string) => ({
      onPointerDown: onPointerDown(id),
      onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
        event.preventDefault();
      },
    }),
    consumeSuppressClick,
  };
}
