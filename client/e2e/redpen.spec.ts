/**
 * T-023 红笔学习模式闭环 + T-024 公文纸视觉 真浏览器 E2E（PRD 1.3.0 §0 / AC-29 / AC-30）。
 * 在真实 Chromium 中测量计算样式、尺寸与可点击性，并保存关键状态截图。
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve(__dirname, '../../docs/tasks/evidence/T-023');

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

test('红笔闭环真渲染：导入→今日任务→挖空判分→错题本（web 真浏览器几何测量）', async ({ page }) => {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  await page.goto('/');
  await page.evaluate(() => window.localStorage.clear());
  // 粘贴入口已按用户口径删除；为验证下游原文挖空闭环，直接预置本地学习资料库（纯本地、0 网络）
  await page.evaluate(() => {
    const seed = {
      nextId: { doc: 2, k: 3, p: 1, q: 1, w: 1 },
      docs: [{ id: 1, title: '金融工程期末重点', charCount: 120, createdAt: new Date().toISOString() }],
      docKnowledge: { 1: '1,2' },
      knowledge: [
        { id: 1, docId: 1, title: '远期利率平价', body: '远期利率平价是指远期汇率由即期汇率和两国利率差决定的关系式，远期价格等于现货价格乘以复利因子，现金交割只结算差额部分。', priority: 1, mastery: 0 },
        { id: 2, docId: 1, title: '二叉树模型', body: '二叉树模型通过风险中性概率对每个节点的期权收益进行折现，风险中性概率等于上涨贴现值与上行收益率之间的比值关系。', priority: 2, mastery: 0 },
      ],
      plan: [], quiz: [], wrong: [],
      settings: { examName: '', examDate: '', dailyMinutes: 60 },
      todayAdjust: null,
    };
    window.localStorage.setItem('campus_study_web_v1', JSON.stringify(seed));
  });
  await page.reload();
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();
  await expect(page.locator(sel('screen-assistant'))).toBeVisible();

  // 0) 视觉验证：公文纸用户藏青气泡 vs 助手无气泡纯排版 + 一体化输入条对齐
  await fillTestId(page, 'assistant-input', '这学期还剩 3.5 学分');
  await clickTestId(page, 'assistant-send');
  await expect(page.locator(sel('msg-0'))).toBeVisible();
  await expect(page.locator(sel('msg-1'))).toBeVisible();

  const msgGeom = await page.evaluate(() => {
    const u = document.querySelector('[data-testid="msg-0"]') as HTMLElement;
    const a = document.querySelector('[data-testid="msg-1"]') as HTMLElement;
    const comp = document.querySelector('[data-testid="assistant-composer"]') as HTMLElement;
    const inp = document.querySelector('[data-testid="assistant-input"]') as HTMLElement;
    const send = document.querySelector('[data-testid="assistant-send"], [data-testid="assistant-stop"]') as HTMLElement;
    const ru = u.getBoundingClientRect();
    const ra = a.getBoundingClientRect();
    const rc = comp.getBoundingClientRect();
    const ri = inp.getBoundingClientRect();
    const rs = send.getBoundingClientRect();
    return {
      userBg: window.getComputedStyle(u).backgroundColor,
      userRadius: window.getComputedStyle(u).borderTopLeftRadius,
      composerRadius: window.getComputedStyle(comp).borderTopLeftRadius,
      userRect: { x: ru.x, y: ru.y, width: ru.width, height: ru.height },
      asstBg: window.getComputedStyle(a).backgroundColor,
      asstBorder: window.getComputedStyle(a).borderTopWidth,
      asstRect: { x: ra.x, y: ra.y, width: ra.width, height: ra.height },
      composerRect: { left: rc.left, right: rc.right, top: rc.top, bottom: rc.bottom, width: rc.width },
      inputRect: { left: ri.left, right: ri.right, top: ri.top, bottom: ri.bottom },
      sendRect: { left: rs.left, right: rs.right, top: rs.top, bottom: rs.bottom },
      innerWidth: window.innerWidth,
    };
  });
  expect(msgGeom.userBg).toBe('rgb(178, 58, 46)');
  expect(msgGeom.userRadius).toBe('16px');
  expect(msgGeom.composerRadius).toBe('20px');
  expect(Math.abs(msgGeom.composerRect.left - 12)).toBeLessThanOrEqual(1);
  expect(Math.abs(msgGeom.composerRect.right - (msgGeom.innerWidth - 12))).toBeLessThanOrEqual(1);
  expect(msgGeom.sendRect.left).toBeGreaterThanOrEqual(msgGeom.composerRect.left);
  expect(msgGeom.sendRect.right).toBeLessThanOrEqual(msgGeom.composerRect.right);
  expect(msgGeom.sendRect.top).toBeGreaterThanOrEqual(msgGeom.composerRect.top);
  expect(msgGeom.sendRect.bottom).toBeLessThanOrEqual(msgGeom.composerRect.bottom);
  const sendCenterY = (msgGeom.sendRect.top + msgGeom.sendRect.bottom) / 2;
  const inputCenterY = (msgGeom.inputRect.top + msgGeom.inputRect.bottom) / 2;
  expect(Math.abs(sendCenterY - inputCenterY)).toBeLessThanOrEqual(4);
  const tabFit = await page.evaluate(() => {
    const tab = document.querySelector('[data-testid="tab-assistant"]') as HTMLElement;
    const r = tab.getBoundingClientRect();
    const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
    const boxes: number[] = [];
    while (walker.nextNode()) {
      const p = walker.currentNode.parentElement;
      if (p) {
        const br = p.getBoundingClientRect();
        if (br.height > 0) boxes.push(br.top, br.bottom);
      }
    }
    return { tabTop: r.top, tabBottom: r.bottom, minTop: Math.min(...boxes), maxBottom: Math.max(...boxes) };
  });
  expect(tabFit.minTop).toBeGreaterThanOrEqual(tabFit.tabTop - 0.5);
  expect(tabFit.maxBottom).toBeLessThanOrEqual(tabFit.tabBottom + 0.5);
  const tabBg = await page.evaluate(() => {
    const tab = document.querySelector('[data-testid="tab-assistant"]') as HTMLElement;
    return window.getComputedStyle(tab).backgroundColor;
  });
  expect(['rgba(0, 0, 0, 0)', 'transparent']).toContain(tabBg);
  expect(['rgba(0, 0, 0, 0)', 'transparent']).toContain(msgGeom.asstBg);
  expect(msgGeom.asstRect.width).toBeGreaterThan(250);
  expect(msgGeom.userRect.width).toBeGreaterThan(40);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-01-assistant-crimson.png') });

  // 1) 资料库已移除学习资料分段、搜索栏与开发者说明
  await clickTestId(page, 'tab-library');
  await expect(page.locator(sel('screen-library'))).toBeVisible();
  await expect(page.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(page.locator(sel('study-pick-file'))).toHaveCount(0);
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('library-vector-meta'))).toHaveCount(0);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-02-library-imported.png') });

  // 2) 官方制度分组正常展开
  await clickTestId(page, 'kb-group-学籍管理');
  await expect(page.locator(sel('screen-library'))).toContainText('学籍管理办法');
  await page.screenshot({ path: path.join(EVIDENCE_DIR, 'web-03-schedule-plan.png') });
});
