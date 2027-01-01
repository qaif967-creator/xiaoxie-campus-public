import { TAB_ORDER } from './navConfig';

export type MainTabRoute = 'assistant' | 'schedule' | 'library';
export type SectionRoute = 'public' | 'study';

export const DEFAULT_SWIPE_THRESHOLD = 60;
export const SWIPE_CLAIM_THRESHOLD = 20;
const HORIZONTAL_DOMINANCE = 1.8;

/** 水平位移达到阈值且明显大于纵向位移才算横向滑动；纵向滚动与小幅抖动均返回 false。 */
export function isHorizontalSwipe(
  dx: number,
  dy: number,
  threshold: number = DEFAULT_SWIPE_THRESHOLD,
): boolean {
  return Math.abs(dx) >= threshold && Math.abs(dx) >= Math.abs(dy) * HORIZONTAL_DOMINANCE;
}

/**
 * 纯函数判定：横滑手势在捕获阶段是否应认领事件。
 * 铁律：无论是否传入 canClaim，都必须先满足横向最小位移与主导比，彻底避免手指轻点微抖吞点击。
 */
export function shouldClaimSwipe(
  enabled: boolean,
  isTextEditing: boolean,
  dx: number,
  dy: number,
  canClaim?: (dx: number, dy: number) => boolean,
  threshold: number = SWIPE_CLAIM_THRESHOLD,
): boolean {
  if (!enabled || isTextEditing) {
    return false;
  }
  if (!isHorizontalSwipe(dx, dy, threshold)) {
    return false;
  }
  return canClaim ? canClaim(dx, dy) : true;
}

/** 左滑去下一页、右滑回上一页；首尾边界返回 null。 */
export function resolveSwipeTarget(
  current: MainTabRoute,
  dx: number,
  dy: number,
  threshold: number = DEFAULT_SWIPE_THRESHOLD,
): MainTabRoute | null {
  if (!isHorizontalSwipe(dx, dy, threshold)) {
    return null;
  }
  const index = TAB_ORDER.indexOf(current);
  if (index < 0) {
    return null;
  }
  const next = dx < 0 ? index + 1 : index - 1;
  return TAB_ORDER[next] ?? null;
}

/** 资料库两分段：左滑 public → study，右滑 study → public；边界返回 null。 */
export function resolveSectionSwipe(
  current: SectionRoute,
  dx: number,
  dy: number,
  threshold: number = DEFAULT_SWIPE_THRESHOLD,
): SectionRoute | null {
  if (!isHorizontalSwipe(dx, dy, threshold)) {
    return null;
  }
  if (current === 'public') {
    return dx < 0 ? 'study' : null;
  }
  return dx > 0 ? 'public' : null;
}
