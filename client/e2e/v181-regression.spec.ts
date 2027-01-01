import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-036');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

test('真浏览器：资料库分类展开响应迅速且原有分组与通知不变', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await clickTestId(page, 'tab-library');

  await expect(page.locator(sel('kb-group-notices'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();
  await expect(page.locator('[data-testid^="kb-doc-"]')).toHaveCount(0);

  const t0 = Date.now();
  await clickTestId(page, 'kb-group-教学培养');
  await expect(page.locator('[data-testid^="kb-doc-"]').first()).toBeVisible();
  const elapsed = Date.now() - t0;
  expect(elapsed).toBeLessThan(1200);
  await expect(page.locator(sel('kb-group-学籍管理'))).toBeVisible();

  const geom = await page.evaluate(() => {
    const g = document.querySelector('[data-testid="kb-group-教学培养"]') as HTMLElement;
    const r = g.getBoundingClientRect();
    return { height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
  });
  expect(geom.height).toBeGreaterThanOrEqual(44);
  expect(geom.x).toBeGreaterThanOrEqual(0);
  expect(geom.right).toBeLessThanOrEqual(geom.vw + 1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-category-fast.png') });
});
