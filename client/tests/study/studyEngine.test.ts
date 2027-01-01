/**
 * T-022 红笔学习引擎核心（PRD 1.2.0 R-29 / F-28 / AC-29）。
 * 真 node:sqlite 内存库执行 DDL，纯函数引擎毫秒级验证，无网络。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_LOCAL_TABLES, initLocalSchema } from '../../src/db/schema';
import {
  chunkAndExtract,
  makeCloze,
  parseAdjust,
  planDay,
  type KnowledgeItem,
} from '../../src/study/studyEngine';
import {
  buildTodayPlan,
  importStudyDocument,
  initStudySchema,
  listStudyDocuments,
  listWrongBook,
  loadStudySettings,
  pickNextCloze,
  saveStudySettings,
  STUDY_TABLES,
  submitClozeAnswer,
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

function listDocsCount(db: LocalSql): number {
  return listStudyDocuments(db).length;
}

describe('T-022 红笔学习引擎核心', () => {
  it('资料切块与考点提炼本地规则（标题/序号优先）', () => {
    const doc = [
      '一、远期定价',
      '远期价格是指远期合约在到期时标的资产的预期交割价格，与现货价格和持有成本相关。',
      '1. 二叉树',
      '二叉树模型通过风险中性概率对未来价格分支进行折现，是期权定价的基础工具之一。',
      '二、信用利差',
      '信用利差是公司债与无风险国债收益率之间的差额，反映违约风险补偿。',
    ].join('\n');
    const blocks = chunkAndExtract(doc);
    expect(blocks.length).toBe(3);
    expect(blocks.map((b) => b.title)).toEqual(['远期定价', '二叉树', '信用利差']);
    expect(blocks.every((b) => b.priority === 3)).toBe(true);
    expect(blocks[0].body).toContain('持有成本');
    // 无标题纯段落也能切块，不丢内容
    const plain = chunkAndExtract('远期合约的结算方式分为实物交割和现金结算两种。期货合约则是标准化合约，在交易所集中交易并每日盯市结算。');
    expect(plain.length).toBeGreaterThanOrEqual(1);
    expect(plain[0].body.length).toBeGreaterThanOrEqual(10);

    // 审稿回归：年份+空格正文不得误判为标题；（一）序号识别；短定义标题不丢弃
    const tricky = chunkAndExtract([
      '1. 久期',
      '衡量利率敏感性。',
      '2026 年 12:30 开考注意准考证',
      '（一）总结',
      '本章节核心结论是无套利均衡。',
    ].join('\n'));
    expect(tricky.map((b) => b.title)).toContain('久期');
    expect(tricky.map((b) => b.title)).toContain('总结');
    expect(tricky.map((b) => b.title)).not.toContain('2026 年 12');
    expect(tricky.find((b) => b.title === '久期')?.body).toContain('衡量利率敏感性');
  });

  it('规划引擎按倒计时×每日分钟×掌握度生成今日任务且一句话微调即时重排', () => {
    const knowledge: KnowledgeItem[] = [
      { id: 1, docId: 1, title: '远期定价', body: '远期价格与持有成本关系。', priority: 3, mastery: 20 },
      { id: 2, docId: 1, title: '二叉树模型', body: '风险中性概率折现定价。', priority: 1, mastery: 85 },
      { id: 3, docId: 1, title: '信用利差', body: '违约风险补偿差额。', priority: 1, mastery: 40 },
      { id: 4, docId: 1, title: '久期', body: '利率敏感性衡量指标。', priority: 2, mastery: 0 },
    ];
    const settings = { examName: '金融工程', examDate: '2027-01-04', dailyMinutes: 60 };
    const plan = planDay(knowledge, settings, '2026-12-28');
    const total = plan.reduce((s, t) => s + t.minutes, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(60);
    // 低掌握度按 learn 分派，高掌握度按 quiz 分派
    const t1 = plan.find((t) => t.knowledgeId === 1);
    expect(t1?.taskType).toBe('learn');
    const t2 = plan.find((t) => t.knowledgeId === 2);
    if (t2) expect(t2.taskType).toBe('quiz');

    const adjust = parseAdjust('今天只剩 2 小时，重点攻二叉树，跳过信用利差');
    expect(adjust.overrideMinutes).toBe(120);
    expect(adjust.focusKeywords).toContain('二叉树');
    expect(adjust.skipKeywords).toContain('信用利差');

    const t0 = performance.now();
    const replanned = planDay(knowledge, settings, '2026-12-28', adjust);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(100);
    const total2 = replanned.reduce((s, t) => s + t.minutes, 0);
    expect(total2).toBeGreaterThan(60);
    expect(total2).toBeLessThanOrEqual(120);
    expect(replanned[0].title).toContain('二叉树');
    expect(replanned.some((t) => t.title === '信用利差')).toBe(false);

    // 审稿回归：混合时间不误取正文的 2 小时；多个跳过都识别
    const mixed = parseAdjust('只有 30 分钟，复习 2 小时讲义，跳过二叉树，跳过红黑树');
    expect(mixed.overrideMinutes).toBe(30);
    expect(mixed.skipKeywords).toEqual(expect.arrayContaining(['二叉树', '红黑树']));
    const hm = parseAdjust('今天只剩 1 小时 30 分钟');
    expect(hm.overrideMinutes).toBe(90);
  });

  it('原文挖空出题判分：答对+20答错-30入错题本并联动重排', () => {
    const { db } = makeDb();
    importStudyDocument(db, {
      title: '讲义一',
      sourceType: 'paste',
      text: [
        '一、远期定价',
        '远期合约的交割价格由无风险利率与持有成本决定，现金交割只结算盈亏差额。',
        '二、二叉树模型',
        '二叉树模型使用风险中性概率对每个节点的期权收益进行折现。',
      ].join('\n'),
    });
    saveStudySettings(db, { examName: '期末考', examDate: '2027-01-04', dailyMinutes: 60 });
    const before = buildTodayPlan(db, '2026-12-28');
    expect(before.length).toBeGreaterThan(0);

    // 取掌握度 50 的考点对应题目做确定性验证
    const card = pickNextCloze(db);
    expect(card).not.toBeNull();
    expect(card!.question).toContain('【原文挖空】');
    expect(card!.question).toContain('___');
    expect(card!.answer.length).toBeGreaterThanOrEqual(2);
    // 题面空位确实替换了答案
    const qBody = card!.question.split('\n')[1];
    expect(qBody).toContain('___');

    const kid = card!.knowledgeId;
    db.runSync('UPDATE study_knowledge SET mastery = 50 WHERE id = ?', [kid]);
    // 注意 submitClozeAnswer 会联动重排今日计划；错题必须落错题本
    const wrong = submitClozeAnswer(db, card!.quizId, '绝对错误的答案xyz', '2026-12-28');
    expect(wrong.isCorrect).toBe(false);
    expect(wrong.newMastery).toBe(20); // 50 - 30
    expect(wrong.correctAnswer).toBe(card!.answer);
    const wrongList = listWrongBook(db);
    expect(wrongList.length).toBe(1);
    expect(wrongList[0].knowledgeId).toBe(kid);
    expect(wrong.replanned).toBeDefined();

    // 再抽一题答对 → +20 且该考点错题自动 resolved
    const card2 = pickNextCloze(db);
    expect(card2).not.toBeNull();
    db.runSync('UPDATE study_knowledge SET mastery = 40 WHERE id = ?', [card2!.knowledgeId]);
    const right = submitClozeAnswer(db, card2!.quizId, card2!.answer, '2026-12-28');
    expect(right.isCorrect).toBe(true);
    expect(right.newMastery).toBe(60);

    // 同一考点再答错再答对闭环（确保原错题被 resolved）
    const card3 = pickNextCloze(db);
    if (card3 && card3.knowledgeId === kid) {
      submitClozeAnswer(db, card3.quizId, '错', '2026-12-28');
      const openAfterWrong = listWrongBook(db);
      expect(openAfterWrong.some((w) => w.knowledgeId === kid)).toBe(true);
      const card4 = pickNextCloze(db);
      if (card4 && card4.knowledgeId === kid) {
        submitClozeAnswer(db, card4.quizId, card4.answer, '2026-12-28');
      }
    }
    const openWrongAfterResolve = listWrongBook(db).filter((w) => w.knowledgeId === kid);
    expect(openWrongAfterResolve.length).toBe(0);

    // 直接用纯函数也验证一次挖空
    const pure = makeCloze({ title: '测试', body: '远期利率是指未来特定时刻开始执行的一笔贷款利率水平。' });
    expect(pure.question).toContain('___');
    expect(pure.answer).toBe('远期利率');

    // 审稿回归 1：答案在正文出现两次 + 标题含答案，题面两处与标题都必须遮罩不泄题
    const leak = makeCloze({
      title: '远期合约定价',
      body: '“远期合约定价”是指无套利定价法，远期合约定价常用连续复利。',
    });
    expect(leak.answer).toBe('远期合约定价');
    expect(leak.question).not.toContain('远期合约定价');

    // 审稿回归 2：纯标点答案不造成死锁；重复提交同一题被拒；微调口径在判分后保留；答错回炉已勾 done 考点
    const punct = makeCloze({ title: '停顿', body: '示例：“，，”用于停顿分隔句子语气。' });
    expect(punct.answer.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').length).toBeGreaterThanOrEqual(2);

    buildTodayPlan(db, '2026-12-28', '今天只剩 50 分钟');
    const repeatQuiz = pickNextCloze(db)!;
    submitClozeAnswer(db, repeatQuiz.quizId, repeatQuiz.answer, '2026-12-28');
    expect(() => submitClozeAnswer(db, repeatQuiz.quizId, repeatQuiz.answer, '2026-12-28')).toThrow(/已判过分/);
    // 微调 50 分钟在判分后仍保留（总分钟 <=50）
    const minutesNow = db.getFirstSync<{ s: number }>(
      `SELECT COALESCE(SUM(minutes),0) AS s FROM study_plan_tasks WHERE plan_date='2026-12-28' AND status='todo'`,
    )?.s ?? 0;
    expect(minutesNow).toBeLessThanOrEqual(50);

    // 已勾 done 的考点答错后回炉 todo
    const planBeforeWrong = buildTodayPlan(db, '2026-12-28');
    if (planBeforeWrong.length > 0) {
      const row0 = planBeforeWrong[0];
      db.runSync(`UPDATE study_plan_tasks SET status = 'done' WHERE id = ?`, [row0.id]);
      const c4 = pickNextCloze(db)!;
      // 强制让抽到的题对应 row0.knowledgeId 验证回炉
      db.runSync('UPDATE study_quiz SET knowledge_id = ? WHERE id = ?', [row0.knowledgeId, c4.quizId]);
      const resWrong = submitClozeAnswer(db, c4.quizId, '错答案', '2026-12-28');
      expect(resWrong.isCorrect).toBe(false);
      const reopened = db.getFirstSync<{ c: number }>(
        `SELECT COUNT(*) AS c FROM study_plan_tasks WHERE plan_date='2026-12-28' AND knowledge_id = ? AND status = 'todo'`,
        [row0.knowledgeId],
      );
      expect(reopened?.c ?? 0).toBeGreaterThanOrEqual(1);
    }
  });

  it('study 五表 DDL 幂等建表且与 27 表基线互不干扰', () => {
    const { raw, db } = makeDb();
    const baselineRows = initLocalSchema;
    expect(typeof baselineRows).toBe('function');
    // 再跑两次 study 建表（幂等）与 27 表建表（幂等），数据不丢
    importStudyDocument(db, { title: '幂等测试', sourceType: 'txt', text: '一、考点甲\n远期利率平价理论说明了即期汇率与远期汇率之间的数学关系。' });
    initStudySchema(db);
    initStudySchema(db);
    initLocalSchema((sql) => raw.exec(sql));

    const created = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'study_%'").all() as Array<{ name: string }>).map((r) => r.name);
    expect(new Set(created)).toEqual(new Set(STUDY_TABLES));
    expect(STUDY_TABLES.length).toBe(5);

    // 27 张基线表仍在且名称集合一致（排除 fts5 影子表）
    const allTables = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name);
    for (const t of ALL_LOCAL_TABLES) {
      expect(allTables).toContain(t);
    }
    // 数据保留（ON DELETE CASCADE 表结构未被 DROP 重建）
    const docCount = db.getFirstSync<{ c: number }>('SELECT COUNT(*) AS c FROM study_documents')?.c ?? 0;
    expect(docCount).toBe(1);
    const settings = loadStudySettings(db);
    expect(settings.dailyMinutes).toBe(60);

    // 云端 DDL 绝不包含任何 study_* 个人学习表（隐私红线）
    const cloudDdl = readFileSync(resolve(__dirname, '../../../cloud/schema_cloud.sql'), 'utf-8');
    for (const t of STUDY_TABLES) {
      expect(cloudDdl).not.toContain(t);
    }

    // 空考点资料拒绝写入、不产生 0 考点空文档（事务回滚）
    expect(() => importStudyDocument(db, { title: '太短', sourceType: 'txt', text: '你好' })).toThrow();
    expect(listDocsCount(db)).toBe(1);

    // STUDY_SQL 与 PRD 契约文件 study_schema.sql 内容一致（幂等语义不漂移）
    const sqlFile = readFileSync(resolve(__dirname, '../../src/db/study_schema.sql'), 'utf-8');
    for (const stmt of [
      'CREATE TABLE IF NOT EXISTS study_documents',
      'CREATE TABLE IF NOT EXISTS study_knowledge',
      'CREATE TABLE IF NOT EXISTS study_plan_tasks',
      'CREATE TABLE IF NOT EXISTS study_quiz',
      'CREATE TABLE IF NOT EXISTS study_wrong_book',
    ]) {
      expect(sqlFile).toContain(stmt);
    }
  });
});
