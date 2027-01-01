import { describe, expect, it } from 'vitest';
import { buildProactiveBriefing } from '../src/assistant/proactiveFeed';
import { buildReadonlyEmptyRoomsFetchScript } from '../src/jwxt/webLoginScripts';
import {
  chunkAndExtract,
  makeChoiceQuiz,
  parseOriginalChoiceQuestions,
} from '../src/study/studyEngine';

describe('v2.1.0 核心能力单元测试（原题选择题 / 空教室真参数 / 通知正文）', () => {
  it('parseOriginalChoiceQuestions 识别题库 A/B/C/D 原题并原题直出不拆碎', () => {
    const raw = `
1. 下列哪项属于货币政策工具？（  ）
A. 公开市场业务
B. 转移支付
C. 个人所得税
D. 财政补贴
答案：A
解析：公开市场业务是央行三大货币政策工具之一。

2. 资本资产定价模型简称是？
A. VAR
B. CAPM
C. DCF
D. IRR
答案：B
`;
    const parsed = parseOriginalChoiceQuestions(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].answerKey).toBe('A');
    expect(parsed[0].options).toHaveLength(4);
    expect(parsed[0].explanation).toContain('公开市场业务');

    const drafts = chunkAndExtract(raw);
    expect(drafts).toHaveLength(2);

    const quiz = makeChoiceQuiz(drafts[0], drafts);
    expect(quiz.mode).toBe('original');
    expect(quiz.stem).toContain('货币政策工具');
    expect(quiz.correctKey).toBe('A');
    expect(quiz.options[0].text).toBe('公开市场业务');
  });

  it('makeChoiceQuiz 为讲义考点生成 4 个不重复选项', () => {
    const pool = [
      { title: '久期', body: '久期是衡量债券价格对利率变动敏感性的指标。' },
      { title: '凸性', body: '凸性是衡量债券价格与收益率曲线弯曲程度的指标。' },
      { title: '远期价格', body: '远期价格是指远期合约约定的未来交割价格。' },
      { title: '无套利', body: '无套利原则指的是市场不存在无风险套利机会。' },
    ];
    const quiz = makeChoiceQuiz(pool[0], pool);
    expect(quiz.mode).toBe('generated');
    expect(quiz.options).toHaveLength(4);
    const uniqueTexts = new Set(quiz.options.map((o) => o.text));
    expect(uniqueTexts.size).toBe(4);
    const rightOpt = quiz.options.find((o) => o.key === quiz.correctKey);
    expect(rightOpt?.text).toBe(quiz.correctText);
  });

  it('buildReadonlyEmptyRoomsFetchScript 先拉取索引页探测参数并按 zcd 与 5 大节批量回传', () => {
    const script = buildReadonlyEmptyRoomsFetchScript(3, 18);
    expect(script).toContain('/jwglxt/cdjy/cdjy_cxKxcdlb.html?gnmkdm=N2155');
    expect(script).toContain('jwxt_empty_rooms_batch');
    expect(script).toContain('extractSelectVal');
    expect(script).toContain(`zcdVal: ${Math.pow(2, 17)}`);
    expect(script).toContain('mask: 3');
    expect(script).toContain('mask: 768');
  });

  it('buildProactiveBriefing 的新消息携带正文摘要且 prompt 包含摘要', () => {
    const briefing = buildProactiveBriefing([], [], '2026-12-29');
    expect(briefing.newMessages.length).toBeGreaterThan(0);
    expect(briefing.newMessages[0].summary.length).toBeGreaterThan(5);
    expect(briefing.newMessages[0].prompt).toContain(briefing.newMessages[0].summary);
  });
});
