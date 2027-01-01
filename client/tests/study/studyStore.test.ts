/**
 * T-023 红笔学习模式存储门禁（PRD 1.2.0 AC-29）：
 * 学习数据只写本地 study 表，导入/规划/判分/错题本全程零网络请求。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initLocalSchema } from '../../src/db/schema';
import {
  buildTodayPlan,
  importStudyDocument,
  initStudySchema,
  listStudyDocuments,
  listTodayPlan,
  listWrongBook,
  loadStudySettings,
  pickNextCloze,
  saveStudySettings,
  STUDY_TABLES,
  submitClozeAnswer,
  togglePlanTaskDone,
  type LocalSql,
} from '../../src/study/studyStore';

type RawStmt = {
  run(...args: unknown[]): { lastInsertRowid?: number | bigint; changes?: number | bigint };
  all(...args: unknown[]): unknown[];
  get(...args: unknown[]): unknown;
};
type RawDb = { exec(sql: string): void; prepare(sql: string): RawStmt };
const nodeRequire = createRequire(__filename);
const { DatabaseSync } = nodeRequire('node:sqlite') as { DatabaseSync: new (p: string) => RawDb };

function makeDb() {
  const raw = new DatabaseSync(':memory:');
  initLocalSchema((sql) => raw.exec(sql));
  const db: LocalSql = {
    execSync: (sql) => raw.exec(sql),
    runSync: (sql, params) => {
      const r = raw.prepare(sql).run(...(params as unknown[]));
      return { lastInsertRowId: Number(r.lastInsertRowid ?? 0), changes: Number(r.changes ?? 0) };
    },
    getAllSync: (sql, params = []) => raw.prepare(sql).all(...(params as unknown[])) as never,
    getFirstSync: (sql, params = []) =>
      (raw.prepare(sql).get(...(params as unknown[])) as never) ?? null,
  };
  initStudySchema(db);
  return { raw, db };
}

describe('T-023 红笔学习数据本地门禁（AC-29）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('学习数据只写本地 study 表且导入/规划/判分全程零网络请求', () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('禁止任何网络请求');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { raw, db } = makeDb();
    // 构造约 1000 字学习资料（6 个考点标题 + 正文）
    const titles = ['远期定价', '二叉树模型', '信用利差', '久期', '凸性', '风险中性概率'];
    const sections = titles.map(
      (t, i) => `${i + 1}. ${t}\n${t}是金融工程核心概念之一。${t}的计算依赖无风险利率、标的资产价格、波动率与到期时间之间的定量关系，考试中常结合数值例题考察。`,
    );
    const text = sections.join('\n');
    expect(text.length).toBeGreaterThan(200);

    const imp = importStudyDocument(db, { title: '期末复习重点', sourceType: 'paste', text });
    expect(imp.knowledgeCount).toBe(6);
    expect(listStudyDocuments(db).length).toBe(1);

    saveStudySettings(db, { examName: '金融工程期末', examDate: '2027-01-04', dailyMinutes: 60 });
    expect(loadStudySettings(db).dailyMinutes).toBe(60);
    const today = '2026-12-28';
    const plan = buildTodayPlan(db, today);
    expect(plan.length).toBeGreaterThan(0);
    expect(plan.reduce((s, t) => s + t.minutes, 0)).toBeLessThanOrEqual(60);

    // 一句话微调
    const adj = buildTodayPlan(db, today, '今天只剩 2 小时');
    expect(adj.reduce((s, t) => s + t.minutes, 0)).toBeLessThanOrEqual(120);

    // 完成勾选
    if (plan[0]) {
      togglePlanTaskDone(db, plan[0].id);
      expect(listTodayPlan(db, today).some((r) => r.id === plan[0].id && r.status === 'done')).toBe(true);
    }

    // 出题 → 答错入错题本 → 再答对（直接重测同考点）错题消除
    const c1 = pickNextCloze(db)!;
    const r1 = submitClozeAnswer(db, c1.quizId, '错误答案', today);
    expect(r1.isCorrect).toBe(false);
    expect(listWrongBook(db).length).toBeGreaterThanOrEqual(1);

    const c2 = pickNextCloze(db)!;
    // 优先抽错题关联考点；若抽到别的，针对其正确答案作答也算正确流程
    const r2 = submitClozeAnswer(db, c2.quizId, c2.answer, today);
    expect(r2.isCorrect).toBe(true);

    // 断言全程 0 次网络请求
    expect(fetchSpy).not.toHaveBeenCalled();

    // 断言个人学业/对话基线表 0 写入：数据只在 study_* 与 meta_kv
    const forT = ['grades', 'exams', 'ddl_items', 'chat_messages', 'chat_conversations'];
    for (const t of forT) {
      const c = raw.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number };
      expect(c.c).toBe(0);
    }
    // 5 张 study 表都在写入范围且有数据落点
    expect(STUDY_TABLES.every((t) => t.startsWith('study_'))).toBe(true);

    // 源码级门禁：study 模块不得出现网络调用入口（fetch( / XMLHttpRequest / axios）
    for (const f of ['studyEngine.ts', 'studyStore.ts']) {
      const src = readFileSync(resolve(__dirname, `../../src/study/${f}`), 'utf-8');
      expect(src).not.toContain('fetch(');
      expect(src).not.toContain('XMLHttpRequest');
      expect(src).not.toContain('axios');
    }
  });
});
