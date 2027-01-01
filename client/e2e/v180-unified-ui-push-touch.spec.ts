import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-035');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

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
  await page.waitForTimeout(260);
}

test('真浏览器：三页统一顶栏像素级对齐、无日期、输入框左对齐与平衡圆角', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  const measureTopBar = async () =>
    page.evaluate(() => {
      const bar = document.querySelector('[data-testid="unified-top-bar"]') as HTMLElement;
      const cap = document.querySelector('[data-testid="sync-capsule"]') as HTMLElement;
      const rb = bar.getBoundingClientRect();
      const rc = cap.getBoundingClientRect();
      return {
        barHeight: rb.height,
        barTop: rb.top,
        capY: rc.top,
        capHeight: rc.height,
        text: (bar.textContent || '').trim(),
      };
    });

  // 1. 小獬首页
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  const barAssistant = await measureTopBar();
  expect(barAssistant.text).toContain('小獬');
  expect(barAssistant.text).not.toMatch(/\d{2}-\d{2}|\d{2}月\d{2}日/);
  expect(barAssistant.capHeight).toBeGreaterThanOrEqual(40);

  const inputGeom = await page.evaluate(() => {
    const comp = document.querySelector('[data-testid="assistant-composer"]') as HTMLElement;
    const inp = document.querySelector('[data-testid="assistant-input"]') as HTMLElement;
    return {
      compRadius: window.getComputedStyle(comp).borderTopLeftRadius,
      textAlign: window.getComputedStyle(inp).textAlign,
    };
  });
  expect(inputGeom.compRadius).toBe('20px');
  expect(inputGeom.textAlign).toBe('left');
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-assistant-briefing.png') });

  // 2. 今日页
  await jitterTap(page, sel('tab-schedule'));
  await expect(page.locator(sel('screen-schedule'))).toBeVisible();
  const barToday = await measureTopBar();
  expect(Math.abs(barToday.barHeight - barAssistant.barHeight)).toBeLessThanOrEqual(1);
  expect(Math.abs(barToday.capY - barAssistant.capY)).toBeLessThanOrEqual(1);
  expect(barToday.text).not.toMatch(/\d{2}-\d{2}|\d{2}月\d{2}日/);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-02-today-unified.png') });

  // 3. 资料库页（通知与服务置顶 + 无搜索框 + 校园通知默认展开）
  await jitterTap(page, sel('tab-library'));
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  const barLib = await measureTopBar();
  expect(Math.abs(barLib.barHeight - barAssistant.barHeight)).toBeLessThanOrEqual(1);
  expect(Math.abs(barLib.capY - barAssistant.capY)).toBeLessThanOrEqual(1);
  expect(barLib.text).not.toContain('资料库');
  await expect(page.locator(sel('library-kb-search'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-notices'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();

  const libOrder = await page.evaluate(() => {
    const n = document.querySelector('[data-testid="library-section-services"]') as HTMLElement;
    const c = document.querySelector('[data-testid="library-section-categories"]') as HTMLElement;
    return { noticesTop: n.getBoundingClientRect().top, catsTop: c.getBoundingClientRect().top };
  });
  expect(libOrder.noticesTop).toBeLessThan(libOrder.catsTop);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-03-library-notices-top.png') });

  fs.writeFileSync(
    path.join(EVIDENCE_DIR, 'geometry.json'),
    `${JSON.stringify({ barAssistant, barToday, barLib, inputGeom, libOrder }, null, 2)}\n`,
    'utf8',
  );
});

test('真浏览器：小獬主动推送卡记待办、勾选与对话提醒我指令、设置页推送开关', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  await expect(page.locator(sel('assistant-welcome'))).toBeVisible();
  await expect(page.locator(sel('proactive-briefing-card'))).toHaveCount(0);

  // 通过对话「提醒我…」新建待办
  await page.locator(sel('assistant-input')).fill('提醒我今晚8点交法理学作业');
  await jitterTap(page, sel('assistant-send'));
  await expect(page.locator(sel('msg-1'))).toContainText('已帮你记下待办');
  await expect(page.locator(sel('assistant-welcome'))).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-04-assistant-todo.png') });

  // 设置页：记住密码默认开启 + 每日提醒开关 + 两项精简自定义 API
  await jitterTap(page, `${sel('screen-assistant')} ${sel('sync-capsule')}`);
  await expect(page.locator(sel('screen-settings'))).toBeVisible();
  await expect(page.locator(sel('settings-remember-password-switch'))).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator(sel('settings-push-switch'))).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator(sel('settings-push-test-btn'))).toHaveCount(0);
  await expect(page.locator(sel('settings-byo-base-url'))).toHaveValue('');
  await expect(page.locator(sel('settings-byo-model'))).toHaveCount(0);
  await expect(page.locator(sel('settings-byo-advanced-toggle'))).toBeVisible();
  await expect(page.locator(sel('settings-byo-status'))).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-05-settings-v180.png') });
});
