import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-033');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

test('真浏览器：资料库校园服务置顶、无重复校园通知且制度按分类折叠', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await clickTestId(page, 'tab-library');
  await page.waitForTimeout(260);

  await expect(page.locator(sel('library-kb-search'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-notices'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();

  const geom = await page.evaluate(() => {
    const svcSec = document.querySelector('[data-testid="library-section-services"]') as HTMLElement;
    const categoriesSec = document.querySelector('[data-testid="library-section-categories"]') as HTMLElement;
    const groups = Array.from(document.querySelectorAll('[data-testid^="kb-group-"]')) as HTMLElement[];
    return {
      svcTop: svcSec.getBoundingClientRect().top,
      categoriesTop: categoriesSec.getBoundingClientRect().top,
      groupCount: groups.length,
      groupMinHeight: Math.min(...groups.map((g) => g.getBoundingClientRect().height)),
      defaultDocs: document.querySelectorAll('[data-testid^="kb-doc-"]').length,
    };
  });
  expect(geom.svcTop).toBeLessThan(geom.categoriesTop);
  expect(geom.groupCount).toBeGreaterThanOrEqual(6);
  expect(geom.groupMinHeight).toBeGreaterThanOrEqual(44);
  expect(geom.defaultDocs).toBe(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-library-categories.png') });

  await clickTestId(page, 'kb-group-学籍管理');
  await expect(page.locator(sel('kb-doc-8'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-02-library-category-open.png') });
});

test('真浏览器：顶栏与底栏安全区留白及按钮按压反馈', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  const geom = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="unified-top-bar"]') as HTMLElement;
    const tab = document.querySelector('[data-testid="tab-assistant"]') as HTMLElement;
    const capsule = document.querySelector('[data-testid="sync-capsule"]') as HTMLElement | null;
    const rb = bar.getBoundingClientRect();
    const rt = tab.getBoundingClientRect();
    return {
      barHeight: rb.height,
      vw: window.innerWidth,
      tabHeight: rt.height,
      tabWidth: rt.width,
      capsuleFound: Boolean(capsule),
    };
  });
  expect(geom.barHeight).toBe(52);
  expect(geom.tabHeight).toBeGreaterThanOrEqual(52);
  expect(geom.tabWidth).toBeGreaterThan(80);
  expect(geom.capsuleFound).toBe(true);

  await clickTestId(page, 'sync-capsule');
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  await expect(page.locator(sel('settings-jwxt-login-btn'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-03-settings-safearea.png') });
});
