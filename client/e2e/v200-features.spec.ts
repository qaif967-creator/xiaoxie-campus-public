import { expect, test } from '@playwright/test';

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

test('v2.0.0：今日/本周课表切换、成绩与学分详情、自习空教室筛选与课前提醒开关', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  // 1. 进入今日页，默认显示今日课表，切换到本周课表显示周一至周日
  await page.locator(sel('tab-schedule')).click();
  await expect(page.locator(sel('screen-schedule'))).toBeVisible();
  await expect(page.locator(sel('today-grades-entry'))).toBeVisible();
  await expect(page.locator(sel('today-empty-room-entry'))).toBeVisible();

  const entryGeom = await page.evaluate(() => {
    const a = document.querySelector('[data-testid="today-grades-entry"]') as HTMLElement | null;
    const b = document.querySelector('[data-testid="today-empty-room-entry"]') as HTMLElement | null;
    if (!a || !b) return null;
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return { wa: ra.width, wb: rb.width, ha: ra.height, hb: rb.height };
  });
  expect(entryGeom).not.toBeNull();
  expect(Math.abs(entryGeom!.wa - entryGeom!.wb)).toBeLessThanOrEqual(2);
  expect(Math.abs(entryGeom!.ha - entryGeom!.hb)).toBeLessThanOrEqual(2);

  await page.locator(sel('timetable-mode-week')).click();
  const weekView = page.locator(sel('week-timetable-view'));
  await expect(weekView).toBeVisible();
  // 当前第 18 周，而课表周次只到 17 周：本周应显示「本周无课」，不再铺陈旧周课程
  await expect(weekView).toContainText('本周无课');
  await expect(weekView).not.toContainText('金融工程学');
  await expect(page.locator(sel('week-timetable-view'))).toHaveCount(1);

  await page.locator(sel('timetable-mode-today')).click();
  await expect(page.locator(sel('week-timetable-view'))).toHaveCount(0);

  // 2. 进入「成绩与学分」可视化详情页：标签切换直达成绩明细并按学期筛选
  await page.locator(sel('today-grades-entry')).click();
  const creditScreen = page.locator(sel('screen-credit-detail'));
  await expect(creditScreen).toBeVisible();
  await expect(creditScreen).toContainText('成绩与学分');
  await expect(page.locator(sel('credit-tab-overview'))).toBeVisible();
  await expect(page.locator(sel('credit-tab-grades'))).toBeVisible();
  // 双页签平移动画保持两页挂载：切换前成绩页位于右屏外
  const beforeLeft = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="credit-grades-section"]') as HTMLElement | null;
    return el ? el.getBoundingClientRect().left : -1;
  });
  expect(beforeLeft).toBeGreaterThanOrEqual(350);
  await page.locator(sel('credit-tab-grades')).click();
  await page.waitForTimeout(550);
  await expect(page.locator(sel('credit-grades-section'))).toBeVisible();
  const afterLeft = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="credit-grades-section"]') as HTMLElement | null;
    return el ? el.getBoundingClientRect().left : 999;
  });
  expect(afterLeft).toBeLessThan(100);
  await expect(page.locator(sel('grades-term-all'))).toHaveCount(0);
  await page.locator(sel('credit-detail-back')).click();
  await expect(page.locator(sel('screen-schedule'))).toBeVisible();

  // 3. 进入「自习空教室」筛选页，未导入时诚实提示且提供去同步入口
  await page.locator(sel('today-empty-room-entry')).click();
  const emptyScreen = page.locator(sel('screen-empty-rooms'));
  await expect(emptyScreen).toBeVisible();
  await expect(emptyScreen).toContainText('自习空教室');
  await expect(page.locator(sel('empty-rooms-result'))).toContainText('暂未同步空教室');
  await expect(page.locator(sel('empty-rooms-result'))).not.toContainText('四教');
  await expect(page.locator(sel('empty-rooms-go-sync'))).toBeVisible();
  await expect(page.locator(sel('empty-room-slot-6-7'))).toBeVisible();
  await page.locator(sel('empty-rooms-back')).click();
  await expect(page.locator(sel('screen-schedule'))).toBeVisible();

  // 4. 设置页「课前 15 分钟提醒」开关默认开启且可切换
  await page.locator(`${sel('screen-schedule')} ${sel('sync-capsule')}`).click();
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  const preClassSwitch = page.locator(sel('settings-preclass-switch'));
  await expect(preClassSwitch).toBeVisible();
  await expect(preClassSwitch).toHaveAttribute('aria-checked', 'true');
  await preClassSwitch.click();
  await expect(preClassSwitch).toHaveAttribute('aria-checked', 'false');
});
