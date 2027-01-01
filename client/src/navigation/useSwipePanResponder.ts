import { useEffect, useMemo, useRef } from 'react';
import { PanResponder, Platform, type GestureResponderEvent, type View } from 'react-native';
import { isHorizontalSwipe, shouldClaimSwipe, SWIPE_CLAIM_THRESHOLD } from './swipeNavigation';

export interface SwipePanResponderOptions {
  /** 手势释放后收到总位移（dx/dy），由调用方决定是否切页/切分段。 */
  onSwipe: (dx: number, dy: number) => void;
  /** 关闭时完全不认领手势，保证点击、输入、纵向滚动与栈页不受影响。 */
  enabled: boolean;
  /** 可选：只允许特定方向认领，让边界方向的水平滑动冒泡给上层 Tab 手势。 */
  canClaim?: (dx: number, dy: number) => boolean;
}

interface Point {
  pageX: number | null;
  pageY: number | null;
}

function readPoint(event: GestureResponderEvent): Point {
  const nativeEvent = event.nativeEvent;
  const changed = nativeEvent.changedTouches?.[0];
  return {
    pageX: typeof changed?.pageX === 'number' ? changed.pageX : nativeEvent.pageX ?? null,
    pageY: typeof changed?.pageY === 'number' ? changed.pageY : nativeEvent.pageY ?? null,
  };
}

function isTextEditingTarget(event: GestureResponderEvent): boolean {
  const target = event.nativeEvent.target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!target || typeof target.tagName !== 'string') {
    return false;
  }
  const tag = target.tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable === true;
}

function clearWebSelection(): void {
  if (Platform.OS !== 'web') return;
  try {
    const sel = (globalThis as { getSelection?: () => { removeAllRanges?: () => void } | null })
      .getSelection?.();
    sel?.removeAllRanges?.();
  } catch {
    // 忽略浏览器选区异常
  }
}

/**
 * RN 自带 PanResponder 手势桥接：Web 端 react-native-web 会把鼠标拖拽转换为 responder 事件，
 * 因此 Playwright mouse.down/move/up 与真实触摸都走同一通道，不引入新依赖。
 */
export function useSwipePanResponder({
  onSwipe,
  enabled,
  canClaim,
}: SwipePanResponderOptions) {
  const hostRef = useRef<View>(null);
  const onSwipeRef = useRef(onSwipe);
  onSwipeRef.current = onSwipe;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const canClaimRef = useRef(canClaim);
  canClaimRef.current = canClaim;
  const swipeFinishedAtRef = useRef(0);

  // react-native-web 的 View 不透传 PanResponder 的 onClickCapture，
  // 这里在原生 DOM 捕获阶段拦掉「横滑结束后浏览器补发的 click」，避免误开详情/按钮。
  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }
    const node = hostRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') {
      return;
    }
    const onClickCapture = (event: MouseEvent) => {
      if (Date.now() - swipeFinishedAtRef.current < 400) {
        event.preventDefault();
        event.stopPropagation();
        swipeFinishedAtRef.current = 0;
      }
    };
    node.addEventListener('click', onClickCapture, true);
    return () => node.removeEventListener('click', onClickCapture, true);
  }, []);

  const panHandlers = useMemo(() => {
    const start: Point = { pageX: null, pageY: null };
    const claimSwipe = (event: GestureResponderEvent, dx: number, dy: number): boolean => {
      const ok = shouldClaimSwipe(
        enabledRef.current,
        isTextEditingTarget(event),
        dx,
        dy,
        canClaimRef.current,
        SWIPE_CLAIM_THRESHOLD,
      );
      if (ok && Platform.OS === 'web') {
        clearWebSelection();
        if (typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
      }
      return ok;
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: (event, gestureState) =>
        claimSwipe(event, gestureState.dx, gestureState.dy),
      onMoveShouldSetPanResponder: (event, gestureState) =>
        claimSwipe(event, gestureState.dx, gestureState.dy),
      onPanResponderGrant: (event) => {
        const point = readPoint(event);
        start.pageX = point.pageX;
        start.pageY = point.pageY;
      },
      onPanResponderTerminationRequest: (event) => {
        const type = (event.nativeEvent as unknown as { type?: string }).type;
        return type !== 'selectionchange' && type !== 'scroll';
      },
      onPanResponderRelease: (event, gestureState) => {
        if (!enabledRef.current || isTextEditingTarget(event)) {
          return;
        }
        const end = readPoint(event);
        const dx =
          start.pageX !== null && end.pageX !== null
            ? end.pageX - start.pageX
            : gestureState.dx;
        const dy =
          start.pageY !== null && end.pageY !== null
            ? end.pageY - start.pageY
            : gestureState.dy;
        start.pageX = null;
        start.pageY = null;
        if (isHorizontalSwipe(dx, dy)) {
          swipeFinishedAtRef.current = Date.now();
          clearWebSelection();
        }
        onSwipeRef.current(dx, dy);
      },
      onPanResponderTerminate: () => {
        start.pageX = null;
        start.pageY = null;
      },
    }).panHandlers;
  }, []);

  return { panHandlers, hostRef };
}
