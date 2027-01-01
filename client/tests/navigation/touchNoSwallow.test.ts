import { describe, expect, it } from 'vitest';
import {
  resolveSectionSwipe,
  resolveSwipeTarget,
  shouldClaimSwipe,
  SWIPE_CLAIM_THRESHOLD,
} from '../../src/navigation/swipeNavigation';

describe('横滑手势不吞点击（PRD 1.7.0 / R-35）', () => {
  it('即使传入恒返回 true 的 canClaim，0–19px 任意微抖也绝不认领手势', () => {
    const alwaysTrue = () => true;
    const jitters: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [-1, 1],
      [3, -2],
      [4, 3],
      [-5, 2],
      [10, 4],
      [-12, 0],
      [19, 0],
      [-19, 5],
      [0, 15],
      [12, 25],
      [25, 20], // dx/dy = 1.25 < 1.8，斜向不认领
    ];
    for (const [dx, dy] of jitters) {
      expect(
        shouldClaimSwipe(true, false, dx, dy, alwaysTrue),
        `dx=${dx}, dy=${dy} 不应吞点击`,
      ).toBe(false);
    }
  });

  it('明显横向滑动且满足 canClaim 才认领，禁用/编辑态永不认领', () => {
    expect(SWIPE_CLAIM_THRESHOLD).toBeGreaterThanOrEqual(20);
    expect(shouldClaimSwipe(true, false, -30, 4)).toBe(true);
    expect(shouldClaimSwipe(true, false, 30, -4)).toBe(true);
    expect(shouldClaimSwipe(false, false, -60, 0)).toBe(false);
    expect(shouldClaimSwipe(true, true, -60, 0)).toBe(false);
    expect(shouldClaimSwipe(true, false, -30, 0, () => false)).toBe(false);
  });

  it('边界方向在 TabSwipeScreen 口径下不越界认领', () => {
    expect(resolveSwipeTarget('assistant', 40, 0, SWIPE_CLAIM_THRESHOLD)).toBeNull();
    expect(resolveSwipeTarget('assistant', -40, 0, SWIPE_CLAIM_THRESHOLD)).toBe('schedule');
    expect(resolveSwipeTarget('library', -40, 0, SWIPE_CLAIM_THRESHOLD)).toBeNull();
    expect(resolveSectionSwipe('public', -40, 0, SWIPE_CLAIM_THRESHOLD)).toBe('study');
    expect(resolveSectionSwipe('public', 40, 0, SWIPE_CLAIM_THRESHOLD)).toBeNull();
  });
});
