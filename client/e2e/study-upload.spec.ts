import { expect, test } from '@playwright/test';

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

test('v2.5.0：资料库已按路线 A 移除学习资料上传卡，专注制度检索与校园服务', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await page.locator(sel('tab-library')).click();
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  await expect(page.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(page.locator(sel('study-pick-file'))).toHaveCount(0);
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('library-vector-meta'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();

  const readGeom = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="kb-group-services"]') as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
    });
  await expect
    .poll(
      async () => {
        const g = await readGeom();
        return g !== null && g.x >= 0 && g.right <= g.vw + 1;
      },
      { timeout: 3000 },
    )
    .toBe(true);
  const geom = await readGeom();
  expect(geom).not.toBeNull();
  expect(geom!.width).toBeGreaterThanOrEqual(160);
  expect(geom!.height).toBeGreaterThanOrEqual(32);
  expect(geom!.x).toBeGreaterThanOrEqual(0);
  expect(geom!.right).toBeLessThanOrEqual(geom!.vw + 1);
});
