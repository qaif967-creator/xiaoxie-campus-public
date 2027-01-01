import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-034');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

/** 模拟真机手指带 4px 微抖的按压点击，专门回归「PanResponder 误吞点击」。 */
async function jitterTap(page: Page, selector: string): Promise<void> {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  const box = await loc.boundingBox();
  if (!box) throw new Error(`Element has no bounding box: ${selector}`);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 4, cy + 3, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(160);
}

test('真浏览器：带 4px 手指微抖点击底部三栏、顶栏胶囊、设置与资料库全部灵敏响应', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  const homeGeom = await page.evaluate(() => {
    const tab = document.querySelector('[data-testid="tab-assistant"]') as HTMLElement;
    const comp = document.querySelector('[data-testid="assistant-composer"]') as HTMLElement;
    const rt = tab.getBoundingClientRect();
    const rc = comp.getBoundingClientRect();
    return {
      tabWidth: rt.width,
      tabHeight: rt.height,
      compRadius: window.getComputedStyle(comp).borderTopLeftRadius,
      compBottom: rc.bottom,
      vh: window.innerHeight,
    };
  });
  expect(homeGeom.tabWidth).toBeGreaterThan(80);
  expect(homeGeom.tabHeight).toBeGreaterThanOrEqual(44);
  expect(homeGeom.compRadius).toBe('20px');
  expect(homeGeom.compBottom).toBeLessThanOrEqual(homeGeom.vh + 1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-assistant-blank.png') });

  // 1. 微抖点击底部三 Tab
  await jitterTap(page, sel('tab-schedule'));
  await expect(page.locator(sel('screen-schedule'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-02-today-rounded.png') });

  await jitterTap(page, sel('tab-library'));
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  await jitterTap(page, sel('kb-group-学籍管理'));
  await expect(page.locator(sel('kb-doc-8'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-03-library-rounded.png') });

  await jitterTap(page, sel('tab-assistant'));
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  // 2. 微抖点击顶栏同步/设置胶囊 → 登录教务入口 → 返回
  await jitterTap(page, `${sel('screen-assistant')} ${sel('sync-capsule')}`);
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-04-settings-rounded.png') });

  await jitterTap(page, sel('settings-jwxt-login-btn'));
  await expect(page.locator(sel('screen-jwxt-login'))).toBeVisible();
  await jitterTap(page, sel('jwxt-login-back'));
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  await jitterTap(page, sel('settings-back'));
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
});

test('真浏览器：自定义 API OpenAI 标准 SSE 真流式输出与动态本地检索', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.route('**/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'stream-demo' }] }),
    });
  });

  let capturedPrompt = '';
  await page.route('**/chat/completions', async (route) => {
    capturedPrompt = route.request().postData() ?? '';
    const body = [
      'data: {"choices":[{"delta":{"content":"根据学校制度，"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"转专业需满足学籍管理办法相关条件。"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body,
    });
  });

  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await jitterTap(page, `${sel('screen-assistant')} ${sel('sync-capsule')}`);
  await page.locator(sel('settings-byo-base-url')).fill('https://mock-llm.example.com/v1');
  await page.locator(sel('settings-byo-api-key')).fill('sk-mock-stream-1234');
  await jitterTap(page, sel('settings-byo-save'));
  await expect(page.locator(sel('settings-byo-status'))).toContainText('已保存并通过连接测试');

  await jitterTap(page, sel('settings-back'));
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  await page.locator(sel('assistant-input')).fill('转专业需要什么条件？');
  await jitterTap(page, sel('assistant-send'));

  await expect(page.locator(sel('msg-0'))).toBeVisible();
  await expect(page.locator(sel('msg-1'))).toContainText('根据学校制度，转专业需满足学籍管理办法相关条件。');
  expect(capturedPrompt).toContain('官方制度条文');
  expect(capturedPrompt).not.toContain('2023107023');

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-05-stream-chat.png') });
});
