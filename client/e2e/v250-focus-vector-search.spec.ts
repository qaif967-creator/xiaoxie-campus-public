import { expect, test } from '@playwright/test';

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

test('v2.6.0：首页快捷问句直达校规检索 + 资料库极简（无搜索栏/无重复数字/无开发者说明）', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  // 1. 首页居中欢迎语 + 快捷问句胶囊，无「今日推送」大卡与回形针
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  await expect(page.locator(sel('assistant-welcome'))).toBeVisible();
  await expect(page.locator(sel('proactive-briefing-card'))).toHaveCount(0);
  await expect(page.locator(sel('assistant-attach'))).toHaveCount(0);

  // 2. 资料库极简：无搜索栏、无「已建离线向量索引」、无重复「个入口」
  await page.locator(sel('tab-library')).click();
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  await expect(page.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('library-vector-meta'))).toHaveCount(0);
  await expect(page.locator(sel('screen-library'))).not.toContainText('已建离线向量索引');
  await expect(page.locator(sel('screen-library'))).not.toContainText('个入口');
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();

  const libGeom = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="kb-group-services"]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
  });
  expect(libGeom).not.toBeNull();
  expect(libGeom!.width).toBeGreaterThanOrEqual(160);
  expect(libGeom!.height).toBeGreaterThanOrEqual(32);

  // 3. 制度分类展开进入详情页
  await page.locator(sel('kb-group-学籍管理')).click();
  await expect(page.locator(sel('screen-library'))).toContainText('学籍管理办法');

  // 4. 回到首页，点击快捷问句胶囊后欢迎区自动消失
  await page.locator(sel('tab-assistant')).click();
  await expect(page.locator(sel('assistant-welcome'))).toBeVisible();
  await page.locator(sel('assistant-quick-2')).click();
  await expect(page.locator(sel('assistant-welcome'))).toHaveCount(0);
  await expect(page.locator(sel('msg-0'))).toContainText('挂科重修怎么规定');
});
