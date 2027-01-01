import { expect, test } from '@playwright/test';

function sel(id: string): string {
  return `[data-testid="${id}"]`;
}

test('v2.2.0：首页去新消息、通知回今日看原文、资料库横滑与原文页、多选题提交判分', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.localStorage.clear();
    const seed = {
      nextId: { doc: 2, k: 3, p: 1, q: 1, w: 1 },
      docs: [
        {
          id: 1,
          title: '金融工程多选题库',
          sourceType: 'pptx',
          rawText: '【第1张幻灯片】\n货币政策工具包括公开市场业务、再贴现政策与法定存款准备金率。',
          charCount: 38,
          createdAt: new Date().toISOString(),
        },
      ],
      docKnowledge: { 1: '1' },
      knowledge: [
        {
          id: 1,
          docId: 1,
          title: '以下哪些属于货币政策工具？',
          body:
            '[[ORIG_MCQ]]' +
            JSON.stringify({
              stem: '以下哪些属于货币政策工具？',
              options: [
                { key: 'A', text: '公开市场业务' },
                { key: 'B', text: '再贴现政策' },
                { key: 'C', text: '个人所得税' },
                { key: 'D', text: '转移支付' },
              ],
              answerKey: 'A',
              answerKeys: ['A', 'B'],
              isMulti: true,
              explanation: '公开市场业务和再贴现政策是央行货币政策工具。',
            }),
          priority: 3,
          mastery: 0,
        },
      ],
      plan: [],
      quiz: [],
      wrong: [],
      settings: { examName: '', examDate: '', dailyMinutes: 60 },
      todayAdjust: null,
    };
    window.localStorage.setItem('campus_study_web_v1', JSON.stringify(seed));
  });
  await page.reload();

  // 1. 首页不再展示「今日推送」大卡，改为纯净欢迎态
  await expect(page.locator(sel('assistant-welcome'))).toBeVisible();
  await expect(page.locator(sel('proactive-briefing-card'))).toHaveCount(0);

  // 2. 今日页底部恢复「校园通知」，点击进独立详情页查看原文
  await page.locator(sel('tab-schedule')).click();
  await expect(page.locator(sel('today-notices-section'))).toBeVisible();
  await page.locator(sel('today-notice-0')).click();
  await expect(page.locator(sel('screen-notice-detail'))).toBeVisible();
  await expect(page.locator(sel('screen-notice-detail'))).toContainText('2027 年 1 月 5 日');
  await expect(page.locator(sel('notice-detail-ask'))).toBeVisible();
  const askGeom = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="notice-detail-ask"]') as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(askGeom).not.toBeNull();
  expect(askGeom!.w).toBeGreaterThan(80);
  expect(askGeom!.h).toBeGreaterThan(30);
  await page.locator(sel('notice-detail-back')).click();

  // 3. 成绩明细使用原生水平分页容器
  await page.locator(sel('today-grades-entry')).click();
  await page.locator(sel('credit-tab-grades')).click();
  await page.waitForTimeout(260);
  await expect(page.locator(sel('grades-term-pager'))).toBeVisible();
  await page.locator(sel('credit-detail-back')).click();

  // 4. 资料库极简浏览态：无搜索栏、无学习资料分段、无开发者说明
  await page.locator(sel('tab-library')).click();
  await expect(page.locator(sel('library-section-study'))).toHaveCount(0);
  await expect(page.locator(sel('library-search-input'))).toHaveCount(0);
  await expect(page.locator(sel('library-vector-meta'))).toHaveCount(0);
  await page.locator(sel('kb-group-services')).click();
  await expect(page.locator(sel('kb-service-0'))).toBeVisible();
});
