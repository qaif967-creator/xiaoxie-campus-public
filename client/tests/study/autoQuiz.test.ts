import { describe, expect, it } from 'vitest';
import {
  deriveExamPrep,
  generateAutoQuestions,
  generateQuestionsFromOfficialChunks,
} from '../../src/study/autoQuiz';
import { gradeCloze } from '../../src/study/studyEngine';

describe('自动题库与登录考试派生（PRD 1.5.0 / R-35）', () => {
  it('登录后自动提取考试并生成备考与题库', () => {
    const exams = [
      { courseName: '金融工程学', timeText: '01月08日 09:00', room: '3205 两江校区', daysLeft: 10 },
      { courseName: '计量经济学', timeText: '2027-01-12 14:00', room: '3301' },
    ];
    const prep = deriveExamPrep(exams, '2026-12-29');
    expect(prep.length).toBe(2);
    expect(prep[0].examName).toBe('金融工程学');
    expect(prep[0].examDate).toBe('2027-01-08');
    expect(prep[0].daysLeft).toBe(10);
    expect(prep[1].examDate).toBe('2027-01-12');

    const knowledge = [
      {
        id: 1,
        title: '远期定价',
        body: '远期利率平价是指远期汇率由即期汇率和两国利率差决定的关系式，现金交割只结算差额部分。',
      },
      {
        id: 2,
        title: '二叉树模型',
        body: '二叉树模型通过风险中性概率对每个节点的期权收益进行折现，风险中性概率由上行与下行收益率决定。',
      },
    ];
    const questions = generateAutoQuestions(knowledge, 10);
    expect(questions.length).toBe(2);
    expect(questions[0].question).toContain('___');
    expect(questions[0].answer.length).toBeGreaterThanOrEqual(2);
    expect(questions[0].source).toBe('远期定价');
    expect(gradeCloze(questions[0].answer, questions[0].answer)).toBe(true);
    expect(gradeCloze(questions[0].answer, '完全错误xyz')).toBe(false);

    const official = generateQuestionsFromOfficialChunks(
      [{ title: '学籍管理办法', text: '学生在每学期开学两周内办理注册手续，未注册者不得参加课程考核。' }],
      5,
    );
    expect(official.length).toBe(1);
    expect(official[0].source).toBe('学籍管理办法');
    expect(official[0].question).toContain('___');
  });

  it('无资料时题库生成诚实空态不虚构', () => {
    expect(generateAutoQuestions([], 20)).toEqual([]);
    expect(generateQuestionsFromOfficialChunks([], 20)).toEqual([]);
    expect(deriveExamPrep([], '2026-12-29')).toEqual([]);
    expect(deriveExamPrep([{ courseName: '乱码', timeText: '时间待定' }], '2026-12-29')).toEqual([]);
  });
});
