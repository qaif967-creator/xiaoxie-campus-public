import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-025');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

test('真浏览器：今日页关键摘要真实渲染150.5学分与考试通知且无今日备考块', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  await clickTestId(page, 'tab-schedule');
  const scheduleScreen = page.locator(sel('screen-schedule'));
  await expect(scheduleScreen).toBeVisible();

  for (const label of [
    '经济学院 · 金融工程 2023 级',
    '课程表',
    '近期考试',
    '金融工程学',
    '3205 两江校区',
  ]) {
    await expect(scheduleScreen).toContainText(label);
  }
  await expect(scheduleScreen.getByText('校园通知')).toBeVisible();
  await expect(scheduleScreen).toContainText(/今天(有 \d+ 节课|没有课)/);
  await expect(scheduleScreen.getByText('学业进度')).toHaveCount(0);
  await expect(page.locator(sel('today-credit-detail'))).toHaveCount(0);
  await expect(page.getByText('今日备考')).toHaveCount(0);
  await expect(page.locator(sel('study-save-plan'))).toHaveCount(0);

  const timetable = page.locator(sel('today-timetable-card'));
  await expect(timetable).toBeVisible();
  const readTimetableGeom = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="today-timetable-card"]') as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
    });
  await expect
    .poll(
      async () => {
        const g = await readTimetableGeom();
        return g !== null && g.x >= 0 && g.right <= g.vw + 1;
      },
      { timeout: 3000 },
    )
    .toBe(true);
  const timetableGeom = await readTimetableGeom();
  expect(timetableGeom).not.toBeNull();
  expect(timetableGeom!.width).toBeGreaterThanOrEqual(300);
  expect(timetableGeom!.height).toBeGreaterThanOrEqual(40);
  expect(timetableGeom!.x).toBeGreaterThanOrEqual(0);
  expect(timetableGeom!.right).toBeLessThanOrEqual(timetableGeom!.vw + 1);

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-today-real.png') });

  await clickTestId(page, 'tab-assistant');
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  const lastMsg = page.locator('[data-testid^="msg-"]').last();
  const ask = async (text: string) => {
    const input = page.locator(sel('assistant-input'));
    await input.fill(text);
    await clickTestId(page, 'assistant-send');
  };

  await ask('我还差多少学分毕业');
  await expect(lastMsg).toContainText('150.5');
  await expect(lastMsg).toContainText('163');
  await expect(lastMsg).toContainText('13.5');

  await ask('三教有哪些空教室');
  await expect(lastMsg).toContainText('毓秀楼');

  await ask('我这周有哪些课');
  await expect(lastMsg).toContainText('金融工程学');
  await expect(lastMsg).toContainText('3319');

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-assistant-cards.png') });
});
