import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-031');
const SEED = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../assets/personal_seed.json'), 'utf8'),
) as {
  tables: {
    courses: Array<{ id: number | string; name: string }>;
    sessions: Array<{
      weekday: number;
      period_start: number;
      period_end: number;
      room: string;
      course_id: number | string;
    }>;
  };
};

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

function formatPeriod(start: number, end: number): string {
  const raw = start === end ? `第${start}节` : `${start}-${end}节`;
  return raw.startsWith('第') ? raw : `第${raw}`;
}

function currentWeekNoFromSeed(): number {
  const start = new Date(2026, 7, 31).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(1, Math.floor((today - start) / 86400000 / 7) + 1);
}

function isInWeek(weeks: string, weekNo: number): boolean {
  const m = (weeks || '').match(/(\d+)\s*-\s*(\d+)/);
  if (!m) return true;
  return weekNo >= Number(m[1]) && weekNo <= Number(m[2]);
}

function expectedLinesForWeekday(weekday: number): string[] {
  const weekNo = currentWeekNoFromSeed();
  const courseMap = new Map(SEED.tables.courses.map((c) => [String(c.id), c.name]));
  return SEED.tables.sessions
    .filter(
      (s) =>
        s.weekday === weekday &&
        isInWeek((s as { weeks?: string }).weeks ?? '', weekNo),
    )
    .map((s) => `${formatPeriod(s.period_start, s.period_end)} ${courseMap.get(String(s.course_id)) ?? ''}`);
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

test('真浏览器：今日课程表只显示当天课程，助手空教室卡片诚实提示尚未导入', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  await clickTestId(page, 'tab-schedule');
  const scheduleScreen = page.locator(sel('screen-schedule'));
  await expect(scheduleScreen).toBeVisible();
  await expect(scheduleScreen).toContainText('课程表');

  const weekday = await page.evaluate(() => {
    const d = new Date().getDay();
    return d === 0 ? 7 : d;
  });
  const todayLines = expectedLinesForWeekday(weekday);
  const otherLines = [1, 2, 3, 4, 5, 6, 7]
    .filter((d) => d !== weekday)
    .flatMap((d) => expectedLinesForWeekday(d));

  const timetable = page.locator(sel('today-timetable-card'));
  await expect(timetable).toBeVisible();
  if (todayLines.length === 0) {
    await expect(timetable).toContainText('今天没有课');
  } else {
    for (const line of todayLines) await expect(timetable).toContainText(line);
  }
  for (const line of otherLines) await expect(timetable).not.toContainText(line);

  const readTimetableGeom = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="today-timetable-card"]') as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight };
    });
  await expect
    .poll(
      async () => {
        const g = await readTimetableGeom();
        return g !== null && g.x >= 0 && g.right <= g.vw + 1 && g.bottom <= g.vh + 1;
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
  expect(timetableGeom!.bottom).toBeLessThanOrEqual(timetableGeom!.vh + 1);

  await clickTestId(page, 'tab-assistant');
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  await page.locator(sel('assistant-input')).fill('三教有哪些空教室');
  await clickTestId(page, 'assistant-send');

  const card = page.locator(sel('empty-room-card'));
  await expect(card).toBeVisible();
  await expect(card).toContainText('毓秀楼');
  await expect(card).toContainText('尚未导入');
  const cardText = (await card.innerText()) ?? '';
  expect(cardText).not.toMatch(/3101|3202|3424|3\d{3}/);

  await card.scrollIntoViewIfNeeded();
  const cardGeom = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="empty-room-card"]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight };
  });
  expect(cardGeom).not.toBeNull();
  expect(cardGeom!.width).toBeGreaterThanOrEqual(240);
  expect(cardGeom!.height).toBeGreaterThanOrEqual(40);
  expect(cardGeom!.x).toBeGreaterThanOrEqual(0);
  expect(cardGeom!.right).toBeLessThanOrEqual(cardGeom!.vw + 1);
  expect(cardGeom!.y).toBeGreaterThanOrEqual(0);
  expect(cardGeom!.bottom).toBeLessThanOrEqual(cardGeom!.vh + 1);

  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-timetable.png') });
});
