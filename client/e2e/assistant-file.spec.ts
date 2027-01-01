import { expect, test } from '@playwright/test';

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

test('v2.5.0：首页已按路线 A 移除回形针附件上传入口，聚焦对话与校园教务', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  await expect(page.locator(sel('assistant-attach'))).toHaveCount(0);
  await expect(page.locator(sel('assistant-input'))).toBeVisible();
  await expect(page.locator(sel('assistant-send'))).toBeVisible();

  await page.locator(sel('tab-library')).click();
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  await expect(page.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();
});
