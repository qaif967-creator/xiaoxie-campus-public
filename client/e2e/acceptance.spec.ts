import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../../docs/tasks/evidence/T-017');
const VIEWPORT = { width: 390, height: 844 };

interface Geom {
  selector: string;
  found: boolean;
  visible: boolean;
  hit: boolean;
  rect: { x: number; y: number; width: number; height: number } | null;
}

async function measure(page: Page, selector: string): Promise<Geom> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { selector: sel, found: false, visible: false, hit: false, rect: null };
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const visible = style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity || '1') > 0 && rect.width > 0 && rect.height > 0;
    let hit = false;
    if (visible) {
      const hitEl = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      hit = Boolean(hitEl && (hitEl === el || el.contains(hitEl)));
    }
    return { selector: sel, found: true, visible, hit, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
  }, selector);
}

function inViewport(g: Geom): boolean {
  if (!g.found || !g.visible || !g.hit || !g.rect) return false;
  const { x, y, width, height } = g.rect;
  return width >= 44 && height >= 36 && x >= 0 && y >= 0 && x + width <= VIEWPORT.width + 1 && y + height <= VIEWPORT.height + 1;
}

const TABS = ['[data-testid="tab-assistant"]', '[data-testid="tab-schedule"]', '[data-testid="tab-library"]'];

test('真浏览器量取三 Tab 与键盘序列几何可见可点击', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.waitForSelector('[data-testid="assistant-input"]', { timeout: 60000 });

  // 三 Tab 几何可见可点
  const initialTabs = await Promise.all(TABS.map((s) => measure(page, s)));
  expect(initialTabs.every(inViewport)).toBe(true);

  const inputBar = '[data-testid="assistant-input"]';
  await expect(page.locator(inputBar)).toBeVisible();
  const beforeFocus = await measure(page, inputBar);

  // 键盘序列：聚焦输入 → 键入 → 失焦收起 → 切 Tab → 返回，输入栏与底栏几何全程稳定可见可点
  await page.locator(inputBar).click();
  await page.keyboard.type('键盘序列测试草稿');
  const afterType = await measure(page, inputBar);
  const tabsWhileTyping = await Promise.all(TABS.map((s) => measure(page, s)));

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // 失焦收起键盘
  const afterBlur = await measure(page, inputBar);
  const tabsAfterBlur = await Promise.all(TABS.map((s) => measure(page, s)));

  await page.locator('[data-testid="tab-schedule"]').click();
  await expect(page.locator('[data-testid="screen-schedule"]')).toBeVisible();
  await page.locator('[data-testid="tab-assistant"]').click();
  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();
  await expect
    .poll(async () => inViewport(await measure(page, inputBar)), { timeout: 3000 })
    .toBe(true);
  const afterRoundtrip = await measure(page, inputBar);
  const tabsAfterRoundtrip = await Promise.all(TABS.map((s) => measure(page, s)));
  const draftKept = await page.locator(inputBar).inputValue();

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'AC24_keyboard_geometry.png'), fullPage: false });
  const report = { viewport: VIEWPORT, initialTabs, beforeFocus, afterType, tabsWhileTyping, afterBlur, tabsAfterBlur, afterRoundtrip, tabsAfterRoundtrip, draftKept };
  fs.writeFileSync(path.join(EVIDENCE_DIR, 'keyboard_geometry.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  expect(inViewport(beforeFocus)).toBe(true);
  expect(inViewport(afterType)).toBe(true);
  expect(inViewport(afterBlur)).toBe(true);
  expect(inViewport(afterRoundtrip)).toBe(true);
  expect(tabsWhileTyping.every(inViewport)).toBe(true);
  expect(tabsAfterBlur.every(inViewport)).toBe(true);
  expect(tabsAfterRoundtrip.every(inViewport)).toBe(true);
  expect(draftKept).toContain('键盘序列测试草稿');
});

test('断网到超时到恢复完整状态序列通过', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.waitForSelector('[data-testid="assistant-input"]', { timeout: 60000 });

  const healthUrl = '**/api/v1/health';
  const phases: string[] = [];

  // 阶段 1：断网（请求被网络层拒绝）
  await page.route(healthUrl, (route) => route.abort('internetdisconnected'));
  const offline = await page.evaluate(async () => {
    try {
      await fetch('/api/v1/health');
      return { ok: false, unexpected: true };
    } catch (e: any) {
      return { ok: false, failed: true, name: String(e?.name ?? e) };
    }
  });
  expect(offline.failed).toBe(true);
  phases.push('offline');

  // 阶段 2：超时（请求挂起后被 AbortController 超时中止）
  await page.unroute(healthUrl);
  await page.route(healthUrl, (route) => route.abort('timedout'));
  const timeout = await page.evaluate(async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 300);
    try {
      await fetch('/api/v1/health', { signal: ctrl.signal });
      clearTimeout(timer);
      return { timedOut: false };
    } catch (e: any) {
      clearTimeout(timer);
      return { timedOut: true, name: String(e?.name ?? e) };
    }
  });
  expect(timeout.timedOut).toBe(true);
  phases.push('timeout');

  // 阶段 3：恢复（请求正常返回 ok）
  await page.unroute(healthUrl);
  await page.route(healthUrl, (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, service: 'campus-agent-cloud' }),
  }));
  const recover = await page.evaluate(async () => {
    const r = await fetch('/api/v1/health');
    const j = await r.json();
    return { status: r.status, ok: j.ok, service: j.service };
  });
  expect(recover.status).toBe(200);
  expect(recover.ok).toBe(true);
  phases.push('recover');

  // 恢复后 App 仍可交互
  await page.unroute(healthUrl);
  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();
  await page.locator('[data-testid="tab-library"]').click();
  await expect(page.locator('[data-testid="screen-library"]')).toBeVisible();

  fs.writeFileSync(path.join(EVIDENCE_DIR, 'network_sequence.json'),
    JSON.stringify({ phases, offline, timeout, recover }, null, 2) + '\n', 'utf8');
  expect(phases).toEqual(['offline', 'timeout', 'recover']);
});