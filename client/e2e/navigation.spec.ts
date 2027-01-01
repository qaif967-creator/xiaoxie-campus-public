import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../../docs/tasks/evidence/T-005');
const VIEWPORT = { width: 390, height: 844 };
const DRAFT_TEXT = '法学概论第三章重点';

interface ElementGeometry {
  selector: string;
  found: boolean;
  visible: boolean;
  text: string;
  ariaSelected: string | null;
  rect: { x: number; y: number; width: number; height: number } | null;
  hit: boolean;
  hitTag: string | null;
}

async function measureAndHitTest(page: Page, selector: string): Promise<ElementGeometry> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) {
      return {
        selector: sel,
        found: false,
        visible: false,
        text: '',
        ariaSelected: null,
        rect: null,
        hit: false,
        hitTag: null,
      };
    }

    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const visible =
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      parseFloat(style.opacity || '1') > 0 &&
      rect.width > 0 &&
      rect.height > 0;

    const text = (el.textContent || '').trim();
    const ariaSelected = el.getAttribute('aria-selected');

    if (!visible) {
      return {
        selector: sel,
        found: true,
        visible: false,
        text,
        ariaSelected,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        hit: false,
        hitTag: null,
      };
    }

    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const hitEl = document.elementFromPoint(cx, cy);
    const hit = Boolean(hitEl && (hitEl === el || el.contains(hitEl)));

    return {
      selector: sel,
      found: true,
      visible: true,
      text,
      ariaSelected,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      hit,
      hitTag: hitEl ? hitEl.tagName : null,
    };
  }, selector);
}

function assertTabGeometryInViewport(geom: ElementGeometry): boolean {
  if (!geom.found || !geom.visible || !geom.rect || !geom.hit) {
    return false;
  }
  const { x, y, width, height } = geom.rect;
  return (
    width >= 48 &&
    height >= 40 &&
    x >= 0 &&
    y >= 0 &&
    x + width <= VIEWPORT.width + 1 &&
    y + height <= VIEWPORT.height + 1
  );
}

test('真浏览器首屏助手与三标签几何可见可点', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  // 1. 首屏加载与助手空态元素检查
  await page.goto('/');
  await page.waitForSelector('[data-testid="assistant-input"]', { timeout: 60000 });

  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();
  await expect(page.getByText('小獬').first()).toBeVisible();
  await expect(page.locator('[data-testid="btn-trial-activate"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="btn-jwxt-login"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="assistant-input"]')).toBeVisible();
  await expect(page.locator('[data-testid="sync-capsule"]')).toBeVisible();

  await page.screenshot({
    path: path.join(EVIDENCE_DIR, 'AC01_01_assistant_initial.png'),
    fullPage: false,
  });

  // 2. 底部 3 Tab 几何、顺序、命中与选中态检查
  const tabSelectors = [
    '[data-testid="tab-assistant"]',
    '[data-testid="tab-schedule"]',
    '[data-testid="tab-library"]',
  ] as const;

  for (const sel of tabSelectors) {
    await expect(page.locator(sel)).toHaveCount(1);
  }

  const visibleTabCountInitial = await page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll('[data-testid^="tab-"]'));
    return candidates.filter((el) => {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    }).length;
  });

  const initialTabs = await Promise.all(tabSelectors.map((sel) => measureAndHitTest(page, sel)));
  const initialTabsValid =
    visibleTabCountInitial === 3 &&
    initialTabs.every((g) => assertTabGeometryInViewport(g)) &&
    initialTabs[0].text.includes('小獬') &&
    initialTabs[1].text.includes('今日') &&
    initialTabs[2].text.includes('资料库') &&
    (initialTabs[0].rect?.x ?? -1) < (initialTabs[1].rect?.x ?? -1) &&
    (initialTabs[1].rect?.x ?? -1) < (initialTabs[2].rect?.x ?? -1);

  const initialAssistantSelected =
    initialTabs[0].ariaSelected === 'true' &&
    (await page.locator('[data-testid="screen-assistant"]').isVisible());

  // 3. 输入草稿后失焦，确认底栏仍可见
  const input = page.locator('[data-testid="assistant-input"]');
  await input.click();
  await page.keyboard.type(DRAFT_TEXT);
  const draftBeforeSettings = await input.inputValue();
  expect(draftBeforeSettings).toContain(DRAFT_TEXT);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const afterBlurTabs = await Promise.all(tabSelectors.map((sel) => measureAndHitTest(page, sel)));
  const minHeightAfterBlur = Math.min(...afterBlurTabs.map((g) => g.rect?.height ?? 0));
  const tabsVisibleAfterBlur =
    afterBlurTabs.every((g) => assertTabGeometryInViewport(g)) && minHeightAfterBlur >= 40;

  // 4. 点胶囊进设置，校验底栏完全隐藏
  const capsuleGeom = await measureAndHitTest(page, '[data-testid="sync-capsule"]');
  expect(capsuleGeom.visible && capsuleGeom.hit).toBe(true);

  await page.locator('[data-testid="sync-capsule"]').click();
  await expect(page.locator('[data-testid="screen-settings"]')).toBeVisible();
  await expect(page.getByText('同步与设置')).toBeVisible();

  const settingsTabGeoms = await Promise.all(tabSelectors.map((sel) => measureAndHitTest(page, sel)));
  const visibleTabsOnSettings = settingsTabGeoms.filter((g) => g.visible && g.hit).length;
  const settingsHidesTabBar = visibleTabsOnSettings === 0;

  await page.screenshot({
    path: path.join(EVIDENCE_DIR, 'AC01_02_settings_hidden_tabs.png'),
    fullPage: false,
  });

  // 5. 返回助手，验证草稿 100% 保留且底栏恢复可见可点
  await page.locator('[data-testid="settings-back"]').click();
  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();

  const draftAfterBack = await page.locator('[data-testid="assistant-input"]').inputValue();
  const draftPreservedAfterBack = draftAfterBack === DRAFT_TEXT;

  const backTabs = await Promise.all(tabSelectors.map((sel) => measureAndHitTest(page, sel)));
  const tabsRestoredAfterBack = backTabs.every((g) => assertTabGeometryInViewport(g));

  await page.screenshot({
    path: path.join(EVIDENCE_DIR, 'AC01_03_back_draft_kept.png'),
    fullPage: false,
  });

  // 6. 依次点击 schedule -> library -> assistant，每步做几何与命中校验
  const scheduleTabBeforeClick = await measureAndHitTest(page, '[data-testid="tab-schedule"]');
  expect(assertTabGeometryInViewport(scheduleTabBeforeClick)).toBe(true);
  await page.locator('[data-testid="tab-schedule"]').click();
  await expect(page.locator('[data-testid="screen-schedule"]')).toBeVisible();
  await expect(page.locator('[data-testid="screen-schedule"]')).toContainText(/今天(有 \d+ 节课|没有课)/);
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, 'AC01_04_schedule.png'),
    fullPage: false,
  });

  const libraryTabBeforeClick = await measureAndHitTest(page, '[data-testid="tab-library"]');
  expect(assertTabGeometryInViewport(libraryTabBeforeClick)).toBe(true);
  await page.locator('[data-testid="tab-library"]').click();
  await expect(page.locator('[data-testid="screen-library"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-search-input"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="kb-group-services"]')).toBeVisible();
  await expect(page.locator('[data-testid="library-section-study"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="library-section-mine"]')).toHaveCount(0);
  await page.screenshot({
    path: path.join(EVIDENCE_DIR, 'AC01_05_library.png'),
    fullPage: false,
  });

  const assistantTabBeforeReturn = await measureAndHitTest(page, '[data-testid="tab-assistant"]');
  expect(assertTabGeometryInViewport(assistantTabBeforeReturn)).toBe(true);
  await page.locator('[data-testid="tab-assistant"]').click();
  await expect(page.locator('[data-testid="screen-assistant"]')).toBeVisible();

  const draftAfterTabRoundtrip = await page.locator('[data-testid="assistant-input"]').inputValue();
  const draftPreservedAfterTabs = draftAfterTabRoundtrip === DRAFT_TEXT;

  // 7. 写出真实几何量测报告并做最终断言
  const report = {
    viewport: VIEWPORT,
    visibleTabCountInitial,
    initialTabs,
    initialTabsValid,
    initialAssistantSelected,
    capsuleGeom,
    tabsVisibleAfterBlur,
    minHeightAfterBlur,
    visibleTabsOnSettings,
    settingsTabGeoms,
    settingsHidesTabBar,
    backTabs,
    tabsRestoredAfterBack,
    draftBeforeSettings,
    draftAfterBack,
    draftAfterTabRoundtrip,
    draftPreservedAfterBack,
    draftPreservedAfterTabs,
    scheduleTabBeforeClick,
    libraryTabBeforeClick,
    assistantTabBeforeReturn,
  };

  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'geometry.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8'
  );

  expect(initialTabsValid).toBe(true);
  expect(initialAssistantSelected).toBe(true);
  expect(tabsVisibleAfterBlur).toBe(true);
  expect(settingsHidesTabBar).toBe(true);
  expect(draftPreservedAfterBack).toBe(true);
  expect(tabsRestoredAfterBack).toBe(true);
  expect(draftPreservedAfterTabs).toBe(true);
});
