import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-024');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

test('真浏览器：设置页自定义 API 保存探活并持久化到本机安全区', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.route('**/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'demo-model' }] }),
    });
  });

  await page.goto('/');
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  await page
    .locator(`${sel('screen-assistant')} ${sel('sync-capsule')}`)
    .click({ force: true });
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  await expect(page.locator(sel('settings-byo-status'))).toHaveCount(0);

  await page.locator(sel('settings-byo-base-url')).fill('https://api.example.com/v1');
  await page.locator(sel('settings-byo-api-key')).fill('sk-test-123');
  await clickTestId(page, 'settings-byo-save');
  await expect(page.locator(sel('settings-byo-status'))).toContainText('已保存并通过连接测试');

  const geom = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="settings-byo-status"]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
  });
  expect(geom).not.toBeNull();
  expect(geom!.width).toBeGreaterThan(80);
  expect(geom!.height).toBeGreaterThan(10);
  expect(geom!.x).toBeGreaterThanOrEqual(0);
  expect(geom!.right).toBeLessThanOrEqual(geom!.vw + 1);

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-settings-byo.png') });

  await page.reload();
  await page
    .locator(`${sel('screen-assistant')} ${sel('sync-capsule')}`)
    .click({ force: true });
  await expect(page.locator(sel('settings-byo-base-url'))).toHaveValue('https://api.example.com/v1');
  await expect(page.locator(sel('settings-byo-advanced-toggle'))).toContainText('demo-model');
  await expect(page.locator(sel('settings-byo-status'))).toContainText('自定义 API');

  await clickTestId(page, 'settings-byo-clear');
  await expect(page.locator(sel('settings-byo-status'))).toContainText('已清除自定义配置');
});
