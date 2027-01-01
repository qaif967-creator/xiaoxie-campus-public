import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-026');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

test('真浏览器：资料库无搜索框且分类展开打开制度详情（v1.8.0）', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await clickTestId(page, 'tab-library');
  await page.waitForTimeout(260);
  const libraryScreen = page.locator(sel('screen-library'));
  await expect(libraryScreen).toBeVisible();
  await expect(libraryScreen).toContainText('制度分类');
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();
  await expect(page.locator(sel('kb-group-notices'))).toHaveCount(0);

  await clickTestId(page, 'kb-group-学位授予');
  const firstDoc = page.locator(sel('kb-doc-1'));
  await expect(firstDoc).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-kb-search.png') });

  await firstDoc.scrollIntoViewIfNeeded();
  await firstDoc.click();

  const detailScreen = page.locator(sel('screen-doc-detail'));
  await expect(detailScreen).toBeVisible();
  await expect(detailScreen).toContainText('制度详情');

  const backBtn = page.locator(sel('doc-detail-back'));
  await expect(backBtn).toBeVisible();
  const detailGeom = await page.evaluate(() => {
    const dr = (document.querySelector('[data-testid="screen-doc-detail"]') as HTMLElement).getBoundingClientRect();
    const br = (document.querySelector('[data-testid="doc-detail-back"]') as HTMLElement).getBoundingClientRect();
    return {
      screenDocDetail: { x: dr.x, y: dr.y, width: dr.width, height: dr.height },
      docDetailBack: { x: br.x, y: br.y, width: br.width, height: br.height },
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
  expect(detailGeom.screenDocDetail.width).toBeGreaterThanOrEqual(300);
  expect(detailGeom.docDetailBack.width).toBeGreaterThanOrEqual(44);
  expect(detailGeom.docDetailBack.height).toBeGreaterThanOrEqual(36);
  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'geometry.json'),
    `${JSON.stringify(detailGeom, null, 2)}\n`,
    'utf8',
  );

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-kb-detail.png') });
  await clickTestId(page, 'doc-detail-back');
  await expect(libraryScreen).toBeVisible();
});
