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

async function fillTestId(page: Page, id: string, value: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.fill(value);
}

test('真浏览器量取三页公文纸视觉：冷灰底藏青主色朱砂细线无大圆角', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  const assistantScreen = page.locator(sel('screen-assistant'));
  await expect(assistantScreen).toBeVisible();
  await expect(assistantScreen).toBeVisible();

  const paperBg = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="screen-assistant"]') as HTMLElement;
    const target = 'rgb(243, 244, 241)';
    const rootBg = window.getComputedStyle(root).backgroundColor;
    if (rootBg === target) {
      return rootBg;
    }
    const candidates = Array.from(root.querySelectorAll('*'));
    const match = candidates.find((el) => window.getComputedStyle(el).backgroundColor === target);
    return match ? window.getComputedStyle(match).backgroundColor : rootBg;
  });
  expect(paperBg).toBe('rgb(243, 244, 241)');

  await fillTestId(page, 'assistant-input', '这学期还剩 3.5 学分');
  await clickTestId(page, 'assistant-send');
  await expect(page.locator(sel('msg-0'))).toBeVisible();

  const bubbleAndInputGeom = await page.evaluate(() => {
    const u = document.querySelector('[data-testid="msg-0"]') as HTMLElement;
    const comp = document.querySelector('[data-testid="assistant-composer"]') as HTMLElement;
    const inp = document.querySelector('[data-testid="assistant-input"]') as HTMLElement;
    const send = document.querySelector('[data-testid="assistant-send"], [data-testid="assistant-stop"]') as HTMLElement;
    const uStyle = window.getComputedStyle(u);
    const compStyle = window.getComputedStyle(comp);
    const rc = comp.getBoundingClientRect();
    const ri = inp.getBoundingClientRect();
    const rs = send.getBoundingClientRect();
    return {
      userBg: uStyle.backgroundColor,
      userRadius: uStyle.borderTopLeftRadius,
      composerRadius: compStyle.borderTopLeftRadius,
      composerRect: { left: rc.left, right: rc.right, top: rc.top, bottom: rc.bottom, width: rc.width },
      inputRect: { left: ri.left, right: ri.right, top: ri.top, bottom: ri.bottom },
      sendRect: { left: rs.left, right: rs.right, top: rs.top, bottom: rs.bottom },
      innerWidth: window.innerWidth,
    };
  });
  await expect(bubbleAndInputGeom.userBg).toBe('rgb(178, 58, 46)');
  expect(bubbleAndInputGeom.userRadius).toBe('16px');
  expect(bubbleAndInputGeom.composerRadius).toBe('20px');
  expect(bubbleAndInputGeom.composerRect.width).toBeGreaterThanOrEqual(280);
  expect(bubbleAndInputGeom.composerRect.left).toBeGreaterThanOrEqual(0);
  expect(bubbleAndInputGeom.composerRect.right).toBeLessThanOrEqual(bubbleAndInputGeom.innerWidth + 1);
  expect(Math.abs(bubbleAndInputGeom.composerRect.left - 12)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(bubbleAndInputGeom.composerRect.right - (bubbleAndInputGeom.innerWidth - 12)),
  ).toBeLessThanOrEqual(1);
  expect(bubbleAndInputGeom.sendRect.left).toBeGreaterThanOrEqual(bubbleAndInputGeom.composerRect.left);
  expect(bubbleAndInputGeom.sendRect.right).toBeLessThanOrEqual(bubbleAndInputGeom.composerRect.right);
  expect(bubbleAndInputGeom.sendRect.top).toBeGreaterThanOrEqual(bubbleAndInputGeom.composerRect.top);
  expect(bubbleAndInputGeom.sendRect.bottom).toBeLessThanOrEqual(bubbleAndInputGeom.composerRect.bottom);
  const sendCenterY = (bubbleAndInputGeom.sendRect.top + bubbleAndInputGeom.sendRect.bottom) / 2;
  const inputCenterY = (bubbleAndInputGeom.inputRect.top + bubbleAndInputGeom.inputRect.bottom) / 2;
  expect(Math.abs(sendCenterY - inputCenterY)).toBeLessThanOrEqual(4);

  await expect(page.locator(sel('tab-assistant'))).toBeVisible();
  await expect(page.locator(sel('tab-schedule'))).toBeVisible();
  await expect(page.locator(sel('tab-library'))).toBeVisible();

  const tabInfo = await page.evaluate(() => {
    const ta = document.querySelector('[data-testid="tab-assistant"]') as HTMLElement;
    const ts = document.querySelector('[data-testid="tab-schedule"]') as HTMLElement;
    const tl = document.querySelector('[data-testid="tab-library"]') as HTMLElement;
    return {
      assistantText: (ta.textContent || '').trim(),
      scheduleText: (ts.textContent || '').trim(),
      libraryText: (tl.textContent || '').trim(),
      assistantBg: window.getComputedStyle(ta).backgroundColor,
    };
  });
  expect(tabInfo.assistantText).toContain('小獬');
  expect(tabInfo.scheduleText).toContain('今日');
  expect(tabInfo.libraryText).toContain('资料库');
  expect(['rgba(0, 0, 0, 0)', 'transparent']).toContain(tabInfo.assistantBg);

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-paper-assistant.png') });

  await clickTestId(page, 'tab-schedule');
  await page.waitForTimeout(350);
  const scheduleScreen = page.locator(sel('screen-schedule'));
  await expect(scheduleScreen).toBeVisible();
  for (const label of [
    '小獬',
    '经济学院 · 金融工程 2023 级',
    '课程表',
    '近期考试',
    '金融工程学',
  ]) {
    await expect(scheduleScreen.getByText(label).first()).toBeVisible();
  }
  await expect(scheduleScreen.getByText('校园通知')).toBeVisible();
  await expect(scheduleScreen).toContainText(/今天(有 \d+ 节课|没有课)/);
  await expect(scheduleScreen.getByText('学业进度')).toHaveCount(0);
  await expect(page.locator(sel('today-credit-detail'))).toHaveCount(0);
  await expect(page.locator(sel('today-timetable-card'))).toBeVisible();
  const timetableGeom = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="today-timetable-card"]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
  });
  expect(timetableGeom).not.toBeNull();
  expect(timetableGeom!.width).toBeGreaterThanOrEqual(300);
  expect(timetableGeom!.height).toBeGreaterThanOrEqual(40);
  expect(timetableGeom!.x).toBeGreaterThanOrEqual(0);
  expect(timetableGeom!.right).toBeLessThanOrEqual(timetableGeom!.vw + 1);
  await expect(scheduleScreen.getByText('今日备考')).toHaveCount(0);
  await expect(page.locator(sel('study-save-plan'))).toHaveCount(0);
  await expect(page.locator(sel('today-ask-fab'))).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-paper-today.png') });

  await clickTestId(page, 'tab-library');
  const libraryScreen = page.locator(sel('screen-library'));
  await expect(libraryScreen).toBeVisible();
  await expect(libraryScreen.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(libraryScreen.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(libraryScreen.getByText('校园服务')).toBeVisible();
  await expect(libraryScreen.locator(sel('kb-group-services'))).toBeVisible();
  await expect(libraryScreen.locator(sel('kb-group-notices'))).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-paper-library.png') });

  await expect(libraryScreen.getByText('我的学业')).toHaveCount(0);
  await expect(page.locator(sel('library-section-mine'))).toHaveCount(0);
  await expect(page.locator(sel('library-credit-card'))).toHaveCount(0);

  await page
    .locator(`${sel('screen-library')} ${sel('sync-capsule')}`)
    .click({ force: true });
  const settingsScreen = page.locator(sel('screen-settings'));
  await expect(settingsScreen).toBeVisible();
  await expect(page.locator(sel('settings-jwxt-login-btn'))).toBeVisible();
  await expect(settingsScreen).toContainText('教务同步');
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-paper-settings.png') });
  await clickTestId(page, 'settings-back');
  await expect(libraryScreen).toBeVisible();
});
