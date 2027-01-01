import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-030');
const VIEWPORT = { width: 390, height: 844 };
const TAB_SELECTORS = [
  '[data-testid="tab-assistant"]',
  '[data-testid="tab-schedule"]',
  '[data-testid="tab-library"]',
] as const;

interface Geometry {
  selector: string;
  found: boolean;
  visible: boolean;
  hit: boolean;
  ariaSelected: string | null;
  rect: { x: number; y: number; width: number; height: number } | null;
}

async function measure(page: Page, selector: string): Promise<Geometry> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) {
      return { selector: sel, found: false, visible: false, hit: false, ariaSelected: null, rect: null };
    }
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const visible =
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      parseFloat(style.opacity || '1') > 0 &&
      rect.width > 0 &&
      rect.height > 0;
    let hit = false;
    if (visible) {
      const hitEl = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      hit = Boolean(hitEl && (hitEl === el || el.contains(hitEl)));
    }
    return {
      selector: sel,
      found: true,
      visible,
      hit,
      ariaSelected: el.getAttribute('aria-selected'),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    };
  }, selector);
}

function assertInViewport(g: Geometry, minWidth = 44): boolean {
  if (!g.found || !g.visible || !g.hit || !g.rect) return false;
  const { x, y, width, height } = g.rect;
  return (
    width >= minWidth &&
    height >= 36 &&
    x >= 0 &&
    y >= 0 &&
    x + width <= VIEWPORT.width + 1 &&
    y + height <= VIEWPORT.height + 1
  );
}

async function assertTabsInViewport(page: Page, activeTab: string) {
  const tabs = await Promise.all(TAB_SELECTORS.map((s) => measure(page, s)));
  expect(tabs.every(assertInViewport), JSON.stringify(tabs)).toBe(true);
  expect(tabs.find((t) => t.selector === `[data-testid="tab-${activeTab}"]`)?.ariaSelected).toBe('true');
  return tabs;
}

test('纯点击切换主三页与资料库分段且横向拖拽不再误切吞点击（v1.8.0）', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.waitForSelector('[data-testid="assistant-input"]', { timeout: 60000 });

  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();
  await assertTabsInViewport(page, 'assistant');

  // 点击切换三栏：小獬 → 今日 → 资料库 → 小獬
  await page.locator('[data-testid="tab-schedule"]').click();
  await page.waitForTimeout(260);
  await expect(page.locator('[data-testid="screen-schedule"]')).toBeVisible();
  await assertTabsInViewport(page, 'schedule');

  await page.locator('[data-testid="tab-library"]').click();
  await page.waitForTimeout(260);
  await expect(page.locator('[data-testid="screen-library"]')).toBeVisible();
  await assertTabsInViewport(page, 'library');

  // 资料库单视图：校园服务可见，搜索栏与学习资料分段已移除
  const searchGeom = await measure(page, '[data-testid="kb-group-services"]');
  expect(assertInViewport(searchGeom)).toBe(true);
  await expect(page.locator('[data-testid="library-search-input"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="library-section-study"]')).toHaveCount(0);

  // 任意页面内横向或纵向滚动拖拽都不会误切 Tab
  await page.mouse.move(320, 400);
  await page.mouse.down();
  await page.mouse.move(70, 400, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  expect(await page.locator('[data-testid="screen-library"]').isVisible()).toBe(true);

  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(120);
  await assertTabsInViewport(page, 'library');

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-swipe.png'), fullPage: false });
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'web-swipe-geometry.json'),
    `${JSON.stringify({ viewport: VIEWPORT, tabsFinal: await Promise.all(TAB_SELECTORS.map((s) => measure(page, s))), searchGeom }, null, 2)}\n`,
    'utf8',
  );
});

test('键盘聚焦上浮与失焦回落：输入栏与发送钮几何稳定可见', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.waitForSelector('[data-testid="assistant-input"]', { timeout: 60000 });

  const composer = '[data-testid="assistant-composer"]';
  const send = '[data-testid="assistant-send"]';
  const input = '[data-testid="assistant-input"]';

  const before = await measure(page, composer);
  expect(assertInViewport(before)).toBe(true);

  await page.locator(input).click();
  await page.keyboard.type('滑动与键盘联动');
  const focused = await measure(page, composer);
  const sendGeom = await measure(page, send);
  expect(assertInViewport(focused)).toBe(true);
  expect(assertInViewport(sendGeom, 32)).toBe(true);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const blurred = await measure(page, composer);
  expect(assertInViewport(blurred)).toBe(true);
  expect(Math.abs(blurred.rect!.y - before.rect!.y)).toBeLessThanOrEqual(1);

  await page.locator('[data-testid="tab-schedule"]').click();
  await expect(page.locator('[data-testid="screen-schedule"]')).toBeVisible();
  await page.locator('[data-testid="tab-assistant"]').click();
  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();
  await page.waitForTimeout(280);
  const afterRoundtrip = await measure(page, composer);
  expect(assertInViewport(afterRoundtrip)).toBe(true);
  expect(Math.abs(afterRoundtrip.rect!.y - before.rect!.y)).toBeLessThanOrEqual(1);
  expect(await page.locator(input).inputValue()).toContain('滑动与键盘联动');
});
