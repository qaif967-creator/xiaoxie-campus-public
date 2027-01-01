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

test('真浏览器：v1.9.0 资料库去重校园通知、设置页按钮等宽对称且无多余绿色文案与测试推送钮', async ({
  page,
}) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  // 1. 资料库仅留校园服务 + 制度分类，无校园通知
  await clickTestId(page, 'tab-library');
  await page.waitForTimeout(320);
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  await expect(page.locator(sel('kb-group-notices'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();
  const libGeom = await page.evaluate(() => {
    const svc = document.querySelector('[data-testid="library-section-services"]') as HTMLElement;
    const cat = document.querySelector('[data-testid="library-section-categories"]') as HTMLElement;
    return {
      svcTop: svc.getBoundingClientRect().top,
      catTop: cat.getBoundingClientRect().top,
    };
  });
  expect(libGeom.svcTop).toBeLessThan(libGeom.catTop);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-library-dedup.png') });

  // 2. 今日页底部显示校园通知（v2.2.0 回归今日底部并支持进详情页看原文）
  await clickTestId(page, 'tab-schedule');
  await expect(page.locator(sel('screen-schedule')).getByText('校园通知')).toBeVisible();

  // 3. 设置页：按钮严格 1:1 等宽对称，无测试推送按钮，无默认绿色「内置个人网关」文字
  await page.locator(`${sel('screen-schedule')} ${sel('sync-capsule')}`).click();
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  await expect(page.locator(sel('settings-push-test-btn'))).toHaveCount(0);
  await expect(page.locator(sel('settings-byo-status'))).toHaveCount(0);
  await expect(page.getByText('内置个人网关')).toHaveCount(0);

  const btnGeom = await page.evaluate(() => {
    const save = document.querySelector('[data-testid="settings-byo-save"]') as HTMLElement;
    const clear = document.querySelector('[data-testid="settings-byo-clear"]') as HTMLElement;
    const rs = save.getBoundingClientRect();
    const rc = clear.getBoundingClientRect();
    return {
      saveW: rs.width,
      clearW: rc.width,
      saveH: rs.height,
      clearH: rc.height,
    };
  });
  expect(Math.abs(btnGeom.saveW - btnGeom.clearW)).toBeLessThanOrEqual(2);
  expect(Math.abs(btnGeom.saveH - btnGeom.clearH)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-02-settings-symmetric.png') });

  // 4. 教务登录页入口正常跳转（原生 WebView 提供统一身份认证快捷按钮，Web 端展示提示卡）
  await clickTestId(page, 'settings-jwxt-login-btn');
  await expect(page.locator(sel('screen-jwxt-login'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-03-jwxt-cas-entry.png') });
});

test('真浏览器：v1.9.0 AI 回复 **加粗** Markdown 渲染不暴露星号', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.route('**/chat/completions', async (route) => {
    const body = [
      'data: {"choices":[{"delta":{"content":"你的平均绩点是 **3.85**，表现非常稳定。"}}]}\n\n',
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

  await page.locator(sel('assistant-input')).fill('帮我总结一下学习情况');
  await clickTestId(page, 'assistant-send');
  const reply = page.locator(sel('msg-1'));
  await expect(reply).toContainText('你的平均绩点是 3.85，表现非常稳定。', { timeout: 15000 });
  const text = await reply.innerText();
  expect(text).not.toContain('**');
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-04-markdown-bold.png') });
});
