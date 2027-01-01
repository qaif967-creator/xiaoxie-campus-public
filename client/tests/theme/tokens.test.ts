import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    select: (opts: Record<string, unknown>) => opts.android ?? opts.default,
  },
}));

import { colors, radius, replyLayout, tabPill } from '../../src/theme/tokens';
import { BOTTOM_TABS } from '../../src/navigation/navConfig';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

describe('theme tokens & tab labels', () => {
  it('公文纸基础色板与温润圆角符合 1.7.0 规范', () => {
    expect(colors.bgPage).toBe('#F3F4F1');
    expect(colors.brandInk).toBe('#B23A2E');
    expect(colors.brandSeal).toBe('#B23A2E');
    expect(colors.tabActive).toBe('#B23A2E');
    expect(colors.accent).toBe('#B23A2E');
    expect(radius.control).toBeGreaterThanOrEqual(8);
    expect(radius.control).toBeLessThanOrEqual(14);
    expect(radius.card).toBeGreaterThanOrEqual(12);
    expect(radius.card).toBeLessThanOrEqual(18);
  });

  it('公文纸色板朱砂红为主色且关键对比度达标', () => {
    expect(colors.bgPage).toBe('#F3F4F1');
    expect(colors.brandInk).toBe('#B23A2E');
    expect(colors.brandSeal).toBe('#B23A2E');
    expect(colors.tabActive).toBe('#B23A2E');
    expect(colors.accent).toBe('#B23A2E');
    expect(colors.brandInkDeep).toBe('#8F2D22');
    expect(replyLayout.userBubbleColor).toBe('#B23A2E');
    expect(tabPill.activeColor).toBe('#B23A2E');
    expect(tabPill.indicatorColor).toBe('#B23A2E');
    expect(contrastRatio('#FFFFFF', colors.brandInk)).toBeGreaterThan(4.5);
  });

  it('底部 Tab 显示名为小獬、今日、资料库', () => {
    expect(BOTTOM_TABS.map((t) => t.label)).toEqual(['小獬', '今日', '资料库']);
  });
});
