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
    let insertBeforeId: string | null = null;

    if (geom && containerRef.current) {
      // 用缓存几何算中线，避免每帧循环读取 DOM 触发强制同步布局。
      const containerTop = containerRef.current.getBoundingClientRect().top;
      for (const id of ids) {
        if (id === start.id) continue;
        const g = geom[id];
        if (!g) continue;
        if (containerTop + g.top + g.height / 2 >= targetY) {
          insertBeforeId = id;
          break;
        }
      }
    } else {
      const els = Array.from(containerRef.current?.querySelectorAll<HTMLElement>(".src-card") ?? []);
      for (const el of els) {
        if (el.dataset.id === start.id) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top + rect.height / 2 >= targetY) {
          insertBeforeId = el.dataset.id ?? null;
          break;
        }
      }
    }

    const next = ids.filter(x => x !== start.id);
    const idx = insertBeforeId === null ? next.length : next.indexOf(insertBeforeId);
    const finalIdx = idx === -1 ? next.length : idx;
    next.splice(finalIdx, 0, start.id);
    // 顺序未变化时不提交，避免无谓渲染与槽位过渡被重启。
    if (next.length === ids.length && next.every((id, i) => id === ids[i])) return;
    callbacksRef.current.onLiveReorder(next);
  }, []);

  const teardown = useCallback(() => {
    const start = startRef.current;
    if (!start) return;
    const wasDragging = start.started;
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    releaseCapture(start);
    clearTimer();
    detachTouchMove();
    startRef.current = null;
    window.removeEventListener("pointermove", handleMove);
    window.removeEventListener("pointerup", handleEnd);
    window.removeEventListener("pointercancel", handleEnd);
    if (wasDragging) {
      setDraggingId(null);
      callbacksRef.current.onCommit(itemsRef.current);
    }
  }, [clearTimer, releaseCapture, detachTouchMove]);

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
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
  }, [clearTimer, detachTouchMove, handleMove, handleEnd]);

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
