import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    select: (opts: Record<string, unknown>) => opts.android ?? opts.default,
  },
}));

import { colors, radius } from '../../src/theme/tokens';
import { BOTTOM_TABS, INITIAL_ROUTE_NAME } from '../../src/navigation/navConfig';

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
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('公文纸主题与三页导航配置', () => {
  it('公文纸色板保留朱砂红与政印气质并采用温润圆角', () => {
    expect(colors.bgPage).toBe('#F3F4F1');
    expect(colors.brandInk).toBe('#B23A2E');
    expect(colors.brandSeal).toBe('#B23A2E');
    expect(colors.borderHairline).toBe('#DCDFD9');
    expect(colors.textPrimary).toBe('#16202A');

    expect(radius.control).toBeGreaterThanOrEqual(8);
    expect(radius.control).toBeLessThanOrEqual(14);
    expect(radius.card).toBeGreaterThanOrEqual(12);
    expect(radius.card).toBeLessThanOrEqual(18);
    expect(radius.bubbleUser.borderTopLeftRadius).toBeLessThanOrEqual(18);

    expect(contrastRatio('#FFFFFF', colors.brandInk)).toBeGreaterThan(4.5);
    expect(contrastRatio(colors.textPrimary, colors.bgPage)).toBeGreaterThan(12);
  });

  it('三页 Tab 显示名为小獬/今日/资料库且默认首页为助手', () => {
    expect(BOTTOM_TABS.map((t) => t.label)).toEqual(['小獬', '今日', '资料库']);
    expect(BOTTOM_TABS.map((t) => t.name)).toEqual(['assistant', 'schedule', 'library']);
    expect(BOTTOM_TABS.map((t) => t.testID)).toEqual([
      'tab-assistant',
      'tab-schedule',
      'tab-library',
    ]);
    expect(INITIAL_ROUTE_NAME).toBe('assistant');
  });
});
