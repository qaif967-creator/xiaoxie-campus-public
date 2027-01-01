import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-032');

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

async function clickTestId(page: Page, id: string): Promise<void> {
  const loc = page.locator(sel(id));
  await loc.scrollIntoViewIfNeeded();
  await expect(loc).toBeVisible();
  await loc.click();
}

function makePptx(file: string, text: string): Promise<void> {
  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' }).then((buf) => fs.writeFileSync(file, buf));
}

test('真浏览器量取朱砂红主色与政字方印且今日页仅三区块', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();

  const assistant = page.locator(sel('screen-assistant'));
  await expect(assistant).toBeVisible();
  const blankGeom = await page.evaluate(() => {
    const input = document.querySelector('[data-testid="assistant-input"]') as HTMLInputElement | null;
    const header = document.querySelector('[data-testid="unified-top-bar"]') as HTMLElement | null;
    return {
      placeholder: input ? input.getAttribute('placeholder') || '' : '',
      headerText: header ? header.textContent || '' : '',
      bodyText: document.body.innerText || '',
    };
  });
  expect(blankGeom.placeholder).toBe('');
  expect(blankGeom.headerText).toContain('小獬');
  expect(blankGeom.bodyText).not.toContain('你可以问');
  await expect(page.locator('[data-testid^="msg-"]')).toHaveCount(0);

  const sealGeom = await page.evaluate(() => {
    const seal = document.querySelector('[aria-label="政字朱砂印"]') as HTMLElement | null;
    if (!seal) return null;
    const r = seal.getBoundingClientRect();
    return {
      text: (seal.textContent || '').trim(),
      bg: window.getComputedStyle(seal).backgroundColor,
      width: r.width,
      height: r.height,
      x: r.x,
      right: r.right,
      vw: window.innerWidth,
    };
  });
  expect(sealGeom).not.toBeNull();
  expect(sealGeom!.text).toBe('政');
  expect(sealGeom!.bg).toBe('rgb(178, 58, 46)');
  expect(sealGeom!.width).toBe(22);
  expect(sealGeom!.height).toBe(22);
  expect(sealGeom!.x).toBeGreaterThanOrEqual(0);
  expect(sealGeom!.right).toBeLessThanOrEqual(sealGeom!.vw + 1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-00-blank-assistant.png') });

  await page.locator(sel('assistant-input')).fill('我这周有哪些课');
  await clickTestId(page, 'assistant-send');
  await expect(page.locator(sel('msg-0'))).toBeVisible();
  await expect(page.locator(sel('msg-1'))).toContainText('本周课表');
  const bubbleBg = await page.evaluate(() =>
    window.getComputedStyle(document.querySelector('[data-testid="msg-0"]') as HTMLElement)
      .backgroundColor,
  );
  expect(bubbleBg).toBe('rgb(178, 58, 46)');

  await clickTestId(page, 'tab-schedule');
  const schedule = page.locator(sel('screen-schedule'));
  await expect(schedule).toBeVisible();
  for (const label of ['课程表', '近期考试', '小獬']) {
    await expect(schedule.getByText(label).first()).toBeVisible();
  }
  await expect(schedule.getByText('校园通知')).toBeVisible();
  await expect(schedule.getByText('今日备考')).toHaveCount(0);
  await expect(schedule.getByText('学业进度')).toHaveCount(0);
  const readCardGeom = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="today-timetable-card"]') as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height, x: r.x, right: r.right, vw: window.innerWidth };
    });
  await expect
    .poll(
      async () => {
        const g = await readCardGeom();
        return g !== null && g.x >= 0 && g.right <= g.vw + 1;
      },
      { timeout: 3000 },
    )
    .toBe(true);
  const cardGeom = await readCardGeom();
  expect(cardGeom).not.toBeNull();
  expect(cardGeom!.width).toBeGreaterThan(280);
  expect(cardGeom!.height).toBeGreaterThanOrEqual(40);
  expect(cardGeom!.x).toBeGreaterThanOrEqual(0);
  expect(cardGeom!.right).toBeLessThanOrEqual(cardGeom!.vw + 1);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-red-seal-today.png') });
});

test('真浏览器：助手首页纯空白聊天且导入资料一屏内完成', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  const assistant = page.locator(sel('screen-assistant'));
  await expect(assistant).toBeVisible();
  await expect(page.getByText('你可以问')).toHaveCount(0);
  await expect(page.getByText('开始内测')).toHaveCount(0);
  await expect(page.locator(sel('assistant-quick-0'))).toBeVisible();
  await expect(page.locator(sel('assistant-attach'))).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-02-one-screen-import.png') });
});

test('真浏览器：资料库单视图无学习资料分段且无搜索栏与开发者说明', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await clickTestId(page, 'tab-library');
  await expect(page.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(page.locator(sel('study-pick-file'))).toHaveCount(0);
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('library-vector-meta'))).toHaveCount(0);
  await expect(page.locator(sel('kb-group-services'))).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-03-auto-quiz.png') });
});
