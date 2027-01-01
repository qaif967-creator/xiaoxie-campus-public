/**
 * 红笔学习模式本地存取层（T-022 / R-29，PRD 05 §2.4）。
 *
 * 只写手机本地 campus_local.db 的 5 张 study_* 表与 meta_kv 设置键，
 * 不 import 任何网络模块、不调用 fetch、不上传任何学习资料。
 * 端口接口与 expo-sqlite 同步 API 对齐（测试传 node:sqlite 适配器）。
 */
import { STUDY_SQL } from './studySql';
import {
  applyGrade,
  chunkAndExtract,
  gradeCloze,
  makeChoiceQuiz,
  makeCloze,
  MIN_KNOWLEDGE_BODY_LEN,
  parseAdjust,
  planDay,
  type AdjustResult,
  type ChoiceKey,
  type ChoiceOption,
  type KnowledgeItem,
  type PlanTaskItem,
  type StudySettings,
} from './studyEngine';

export interface LocalSql {
  execSync(sql: string): void;
  runSync(sql: string, params: Array<string | number | null>): { lastInsertRowId: number; changes: number };
  getAllSync<T = Record<string, unknown>>(sql: string, params?: Array<string | number | null>): T[];
  getFirstSync<T = Record<string, unknown>>(sql: string, params?: Array<string | number | null>): T | null;
}

export const STUDY_TABLES = [
  'study_documents',
  'study_knowledge',
  'study_plan_tasks',
  'study_quiz',
  'study_wrong_book',
] as const;

export function initStudySchema(db: LocalSql): void {
  db.execSync('PRAGMA foreign_keys = ON;');
  // 旧版 study_documents CHECK 仅允许 paste/txt/md；升级为支持 pdf/pptx/docx 的版本（保留既有数据）。
  const row = db.getFirstSync<{ sql: string | null }>(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'study_documents'`,
  );
  if (row?.sql && row.sql.includes("'pdf'") === false) {
    db.execSync('PRAGMA foreign_keys = OFF;');
    try {
      db.execSync('BEGIN IMMEDIATE;');
      db.execSync(`CREATE TABLE study_documents_new (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('paste', 'txt', 'md', 'pdf', 'pptx', 'docx')),
  raw_text    TEXT NOT NULL,
  char_count  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);`);
      db.execSync(
        `INSERT INTO study_documents_new(id, title, source_type, raw_text, char_count, created_at)
         SELECT id, title, source_type, raw_text, char_count, created_at FROM study_documents;`,
      );
      db.execSync('DROP TABLE study_documents;');
      db.execSync('ALTER TABLE study_documents_new RENAME TO study_documents;');
      db.execSync('COMMIT;');
    } catch (e) {
      try {
        db.execSync('ROLLBACK;');
      } catch {
        /* ignore */
      }
      throw e;
    } finally {
      db.execSync('PRAGMA foreign_keys = ON;');
    }
  }
  db.execSync(STUDY_SQL);
}

export const META_EXAM_NAME = 'study_exam_name';
export const META_EXAM_DATE = 'study_exam_date';
export const META_DAILY_MINUTES = 'study_daily_minutes';
export const META_TODAY_ADJUST = 'study_today_adjust';
export const META_TODAY_ADJUST_DATE = 'study_today_adjust_date';

/** 本地 SQLite 写事务（嵌套调用自动并入外层事务，失败回滚不留半截数据）。 */
const activeTx = new WeakSet<LocalSql>();
function withTx<T>(db: LocalSql, fn: () => T): T {
  if (activeTx.has(db)) return fn();
  activeTx.add(db);
  db.execSync('BEGIN IMMEDIATE;');
  try {
    const out = fn();
    db.execSync('COMMIT;');
    return out;
  } catch (e) {
    try {
      db.execSync('ROLLBACK;');
    } catch {
      /* 忽略回滚二次异常，抛原始错误 */
    }
    throw e;
  } finally {
    activeTx.delete(db);
  }
}

function loadTodayAdjust(db: LocalSql, todayIso: string): string | undefined {
  const date = getMeta(db, META_TODAY_ADJUST_DATE);
  return date === todayIso ? getMeta(db, META_TODAY_ADJUST) : undefined;
}

function upsertMeta(db: LocalSql, key: string, value: string): void {
  db.runSync(
    `INSERT INTO meta_kv(key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value],
  );
}

function getMeta(db: LocalSql, key: string): string {
  const row = db.getFirstSync<{ value: string }>('SELECT value FROM meta_kv WHERE key = ?', [key]);
  return row ? row.value : '';
}

export function loadStudySettings(db: LocalSql): StudySettings {
  const rawMin = parseInt(getMeta(db, META_DAILY_MINUTES) || '60', 10);
  return {
    examName: getMeta(db, META_EXAM_NAME),
    examDate: getMeta(db, META_EXAM_DATE),
    dailyMinutes: Number.isFinite(rawMin) && rawMin >= 5 ? Math.min(rawMin, 600) : 60,
  };
}

export function saveStudySettings(db: LocalSql, s: StudySettings): StudySettings {
  const clean: StudySettings = {
    examName: (s.examName || '').trim(),
    examDate: (s.examDate || '').trim(),
    dailyMinutes: Math.max(5, Math.min(600, Math.round(Number(s.dailyMinutes) || 60))),
  };
  upsertMeta(db, META_EXAM_NAME, clean.examName);
  upsertMeta(db, META_EXAM_DATE, clean.examDate);
  upsertMeta(db, META_DAILY_MINUTES, String(clean.dailyMinutes));
  return clean;
}

export interface ImportResult {
  docId: number;
  paragraphCount: number;
  knowledgeCount: number;
}

export type StudySourceType = 'paste' | 'txt' | 'md' | 'pdf' | 'pptx' | 'docx';

export const MAX_STORED_RAW_TEXT_CHARS = 300_000;

function formatRawTextWithPages(
  text: string,
  pages?: Array<{ pageRef: string; text: string }>,
): string {
  const formatted =
    pages && pages.length > 1
      ? pages
          .map((p) => `【${p.pageRef}】\n${(p.text || '').trim()}`)
          .filter((s) => s.length > 0)
          .join('\n\n')
      : text;
  if (formatted.length <= MAX_STORED_RAW_TEXT_CHARS) return formatted;
  return `${formatted.slice(0, MAX_STORED_RAW_TEXT_CHARS)}\n\n（原文过长，仅展示前 ${MAX_STORED_RAW_TEXT_CHARS} 字）`;
}

export function importStudyDocument(
  db: LocalSql,
  input: {
    title: string;
    sourceType: StudySourceType;
    text: string;
    pages?: Array<{ pageRef: string; text: string }>;
  },
): ImportResult {
  const text = (input.text || '').trim();
  if (!text) {
    throw new Error('资料内容为空，请先粘贴或选择资料');
  }
  const drafts =
    input.pages && input.pages.length > 0
      ? input.pages.flatMap((page) => {
          const pageText = (page.text || '').replace(/\s+/g, ' ').trim();
          const extracted = chunkAndExtract(page.text).map((d) => ({
            ...d,
            pageRef: page.pageRef,
          }));
          // 幻灯片/条款只有标题行时 chunkAndExtract 会判为空；此时按整页正文兜底，保证页码溯源不丢内容。
          if (extracted.length === 0 && pageText.replace(/\s+/g, '').length >= MIN_KNOWLEDGE_BODY_LEN) {
            return [
              {
                title: pageText.slice(0, 40),
                body: pageText,
                priority: 2 as const,
                pageRef: page.pageRef,
              },
            ];
          }
          return extracted;
        })
      : chunkAndExtract(text);
  if (drafts.length === 0) {
    throw new Error('未提炼到有效考点，请粘贴更完整的内容（正文至少 10 字以上）');
  }
  const title = (input.title || '').trim() || text.replace(/\s+/g, ' ').slice(0, 12);
  const paragraphCount = Math.max(1, text.split(/\n+/).map((s) => s.trim()).filter(Boolean).length);
  const rawStored = formatRawTextWithPages(text, input.pages);
  return withTx(db, () => {
    const r = db.runSync(
      `INSERT INTO study_documents(title, source_type, raw_text, char_count) VALUES (?, ?, ?, ?)`,
      [title, input.sourceType, rawStored, text.length],
    );
    const docId = Number(r.lastInsertRowId);
    for (const d of drafts) {
      db.runSync(
        `INSERT INTO study_knowledge(doc_id, title, body, page_ref, priority, mastery)
         VALUES (?, ?, ?, ?, ?, 0)`,
        [docId, d.title, d.body, d.pageRef, d.priority],
      );
    }
    return { docId, paragraphCount, knowledgeCount: drafts.length };
  });
}

export interface StudyDocSummary {
  id: number;
  title: string;
  charCount: number;
  knowledgeCount: number;
  createdAt: string;
  sourceType?: string;
}

export interface StudyDocDetail extends StudyDocSummary {
  rawText: string;
}

export function getStudyDocumentDetail(db: LocalSql, docId: number): StudyDocDetail | null {
  const r = db.getFirstSync<{
    id: number;
    title: string;
    source_type?: string;
    raw_text: string;
    char_count: number;
    knowledge_count: number;
    created_at: string;
  }>(
    `SELECT d.id, d.title, d.source_type, d.raw_text, d.char_count, d.created_at,
            (SELECT COUNT(*) FROM study_knowledge k WHERE k.doc_id = d.id) AS knowledge_count
     FROM study_documents d WHERE d.id = ? LIMIT 1`,
    [docId],
  );
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    sourceType: r.source_type,
    rawText: r.raw_text || '',
    charCount: r.char_count,
    knowledgeCount: r.knowledge_count,
    createdAt: r.created_at,
  };
}

export function listStudyDocuments(db: LocalSql): StudyDocSummary[] {
  return db
    .getAllSync<{ id: number; title: string; source_type?: string; char_count: number; knowledge_count: number; created_at: string }>(
      `SELECT d.id, d.title, d.source_type, d.char_count, d.created_at,
              (SELECT COUNT(*) FROM study_knowledge k WHERE k.doc_id = d.id) AS knowledge_count
       FROM study_documents d ORDER BY d.id DESC`,
    )
    .map((r) => ({
      id: r.id,
      title: r.title,
      charCount: r.char_count,
      knowledgeCount: r.knowledge_count,
      createdAt: r.created_at,
      sourceType: r.source_type,
    }));
}

export function deleteStudyDocument(db: LocalSql, docId: number): void {
  db.runSync('DELETE FROM study_documents WHERE id = ?', [docId]);
}

export function listKnowledge(db: LocalSql): KnowledgeItem[] {
  return db
    .getAllSync<{ id: number; doc_id: number; title: string; body: string; priority: number; mastery: number }>(
      'SELECT id, doc_id, title, body, priority, mastery FROM study_knowledge ORDER BY id',
    )
    .map((r) => ({ id: r.id, docId: r.doc_id, title: r.title, body: r.body, priority: r.priority, mastery: r.mastery }));
}

export function listKnowledgeByDoc(db: LocalSql, docId?: number): KnowledgeItem[] {
  if (typeof docId === 'number') {
    return db
      .getAllSync<{ id: number; doc_id: number; title: string; body: string; priority: number; mastery: number }>(
        'SELECT id, doc_id, title, body, priority, mastery FROM study_knowledge WHERE doc_id = ? ORDER BY id',
        [docId],
      )
      .map((r) => ({ id: r.id, docId: r.doc_id, title: r.title, body: r.body, priority: r.priority, mastery: r.mastery }));
  }
  return listKnowledge(db);
}

export interface TodayTaskRow {
  id: number;
  knowledgeId: number;
  title: string;
  taskType: 'learn' | 'review' | 'quiz';
  minutes: number;
  status: 'todo' | 'done';
  mastery: number;
}

function buildTodayPlanInner(db: LocalSql, todayIso: string, adjustText?: string): void {
  const settings = loadStudySettings(db);
  const doneRows = db.getAllSync<{ knowledge_id: number }>(
    `SELECT knowledge_id FROM study_plan_tasks WHERE plan_date = ? AND status = 'done'`,
    [todayIso],
  );
  const doneIds = new Set(doneRows.map((r) => r.knowledge_id));
  const wrongIds = new Set(
    db
      .getAllSync<{ knowledge_id: number }>(
        `SELECT DISTINCT knowledge_id FROM study_wrong_book WHERE resolved = 0`,
      )
      .map((r) => r.knowledge_id),
  );
  const knowledge = listKnowledge(db).filter((k) => !doneIds.has(k.id) || wrongIds.has(k.id));
  const adjust: AdjustResult = parseAdjust(adjustText || '');
  const plan: PlanTaskItem[] = planDay(knowledge, settings, todayIso, adjust, wrongIds);
  db.runSync(`DELETE FROM study_plan_tasks WHERE plan_date = ? AND status = 'todo'`, [todayIso]);
  for (const item of plan) {
    db.runSync(
      `INSERT INTO study_plan_tasks(plan_date, knowledge_id, task_type, minutes, status)
       VALUES (?, ?, ?, ?, 'todo')`,
      [todayIso, item.knowledgeId, item.taskType, item.minutes],
    );
  }
}

/** 生成并重排今日任务：保留已完成行并排除重复，错题本考点加权；显式传 adjustText 时更新当日微调口径。 */
export function buildTodayPlan(
  db: LocalSql,
  todayIso: string,
  adjustText?: string,
): TodayTaskRow[] {
  return withTx(db, () => {
    upsertMeta(db, META_TODAY_ADJUST_DATE, todayIso);
    upsertMeta(db, META_TODAY_ADJUST, adjustText === undefined ? '' : adjustText);
    buildTodayPlanInner(db, todayIso, adjustText || undefined);
    return listTodayPlan(db, todayIso);
  });
}

export function listTodayPlan(db: LocalSql, todayIso: string): TodayTaskRow[] {
  return db
    .getAllSync<{
      id: number; knowledge_id: number; title: string; task_type: 'learn' | 'review' | 'quiz';
      minutes: number; status: 'todo' | 'done'; mastery: number;
    }>(
      `SELECT p.id, p.knowledge_id, k.title, p.task_type, p.minutes, p.status, k.mastery
       FROM study_plan_tasks p JOIN study_knowledge k ON k.id = p.knowledge_id
       WHERE p.plan_date = ? ORDER BY p.id`,
      [todayIso],
    )
    .map((r) => ({
      id: r.id,
      knowledgeId: r.knowledge_id,
      title: r.title,
      taskType: r.task_type,
      minutes: r.minutes,
      status: r.status,
      mastery: r.mastery,
    }));
}

export function togglePlanTaskDone(db: LocalSql, taskId: number): void {
  db.runSync(
    `UPDATE study_plan_tasks SET status = CASE WHEN status = 'done' THEN 'todo' ELSE 'done' END WHERE id = ?`,
    [taskId],
  );
}

export interface ClozeCard {
  quizId: number;
  knowledgeId: number;
  title: string;
  question: string;
  answer: string;
}

/** 抽一道原文挖空题：优先未解决错题关联考点，再按掌握度从低到高。 */
export function pickNextCloze(db: LocalSql): ClozeCard | null {
  const row = db.getFirstSync<{ id: number; title: string; body: string }>(
    `SELECT k.id, k.title, k.body FROM study_knowledge k
     ORDER BY (SELECT COUNT(*) FROM study_wrong_book w WHERE w.knowledge_id = k.id AND w.resolved = 0) DESC,
              k.mastery ASC, k.id ASC LIMIT 1`,
  );
  if (!row) return null;
  const { question, answer } = makeCloze({ title: row.title, body: row.body });
  const r = db.runSync(
    `INSERT INTO study_quiz(knowledge_id, question, answer) VALUES (?, ?, ?)`,
    [row.id, question, answer],
  );
  return {
    quizId: Number(r.lastInsertRowId),
    knowledgeId: row.id,
    title: row.title,
    question,
    answer,
  };
}

export interface ChoiceQuizCard {
  quizId: number;
  knowledgeId: number;
  docId: number;
  mode: 'original' | 'generated';
  isMulti: boolean;
  title: string;
  stem: string;
  options: ChoiceOption[];
  correctKey: ChoiceKey;
  correctKeys: ChoiceKey[];
  correctText: string;
  explanation: string;
}

export function pickNextChoiceQuiz(db: LocalSql, docId?: number): ChoiceQuizCard | null {
  const row =
    typeof docId === 'number'
      ? db.getFirstSync<{ id: number; doc_id: number; title: string; body: string }>(
          `SELECT k.id, k.doc_id, k.title, k.body FROM study_knowledge k
           WHERE k.doc_id = ?
           ORDER BY (SELECT COUNT(*) FROM study_wrong_book w WHERE w.knowledge_id = k.id AND w.resolved = 0) DESC,
                    k.mastery ASC, k.id ASC LIMIT 1`,
          [docId],
        )
      : db.getFirstSync<{ id: number; doc_id: number; title: string; body: string }>(
          `SELECT k.id, k.doc_id, k.title, k.body FROM study_knowledge k
           ORDER BY (SELECT COUNT(*) FROM study_wrong_book w WHERE w.knowledge_id = k.id AND w.resolved = 0) DESC,
                    k.mastery ASC, k.id ASC LIMIT 1`,
        );
  if (!row) return null;
  const pool = listKnowledgeByDoc(db, row.doc_id);
  const fullPool = pool.length >= 4 ? pool : listKnowledge(db);
  const draft = makeChoiceQuiz({ id: row.id, title: row.title, body: row.body }, fullPool);
  const r = db.runSync(
    `INSERT INTO study_quiz(knowledge_id, question, answer) VALUES (?, ?, ?)`,
    [row.id, draft.stem, draft.correctText],
  );
  return {
    quizId: Number(r.lastInsertRowId),
    knowledgeId: row.id,
    docId: row.doc_id,
    mode: draft.mode,
    isMulti: draft.isMulti,
    title: row.title,
    stem: draft.stem,
    options: draft.options,
    correctKey: draft.correctKey,
    correctKeys: draft.correctKeys,
    correctText: draft.correctText,
    explanation: draft.explanation,
  };
}

export interface GradeResult {
  isCorrect: boolean;
  correctAnswer: string;
  newMastery: number;
  replanned: TodayTaskRow[];
}

export function submitClozeAnswer(
  db: LocalSql,
  quizId: number,
  userAnswer: string,
  todayIso: string,
): GradeResult {
  return withTx(db, () => {
    const row = db.getFirstSync<{
      id: number; knowledge_id: number; answer: string; mastery: number; is_correct: number | null;
    }>(
      `SELECT q.id, q.knowledge_id, q.answer, q.is_correct, k.mastery
       FROM study_quiz q JOIN study_knowledge k ON k.id = q.knowledge_id WHERE q.id = ?`,
      [quizId],
    );
    if (!row) throw new Error('题目不存在');
    if (row.is_correct !== null) {
      throw new Error('这道题已判过分啦，点「再来一道」做新题吧');
    }
    const ok = gradeCloze(row.answer, userAnswer);
    const newMastery = applyGrade(row.mastery, ok);
    db.runSync('UPDATE study_quiz SET user_answer = ?, is_correct = ? WHERE id = ?', [
      userAnswer,
      ok ? 1 : 0,
      quizId,
    ]);
    db.runSync('UPDATE study_knowledge SET mastery = ? WHERE id = ?', [newMastery, row.knowledge_id]);

    if (!ok) {
      db.runSync(
        `UPDATE study_plan_tasks SET status = 'todo' WHERE knowledge_id = ? AND plan_date = ?`,
        [row.knowledge_id, todayIso],
      );
      const openWrong = db.getFirstSync<{ id: number }>(
        'SELECT id FROM study_wrong_book WHERE knowledge_id = ? AND resolved = 0 LIMIT 1',
        [row.knowledge_id],
      );
      if (openWrong) {
        db.runSync(
          `UPDATE study_wrong_book SET wrong_count = wrong_count + 1, quiz_id = ?, last_wrong_at = datetime('now') WHERE id = ?`,
          [quizId, openWrong.id],
        );
      } else {
        db.runSync('INSERT INTO study_wrong_book(quiz_id, knowledge_id) VALUES (?, ?)', [
          quizId,
          row.knowledge_id,
        ]);
      }
    } else {
      db.runSync('UPDATE study_wrong_book SET resolved = 1 WHERE knowledge_id = ? AND resolved = 0', [
        row.knowledge_id,
      ]);
    }

    // 判分后按新掌握度与错题本自动重排，且保留用户当日的微调口径
    buildTodayPlanInner(db, todayIso, loadTodayAdjust(db, todayIso));
    return {
      isCorrect: ok,
      correctAnswer: row.answer,
      newMastery,
      replanned: listTodayPlan(db, todayIso),
    };
  });
}

export interface WrongBookItem {
  id: number;
  knowledgeId: number;
  title: string;
  question: string;
  answer: string;
  wrongCount: number;
}

export function listWrongBook(db: LocalSql): WrongBookItem[] {
  return db
    .getAllSync<{ id: number; knowledge_id: number; title: string; question: string; answer: string; wrong_count: number }>(
      `SELECT w.id, w.knowledge_id, k.title, q.question, q.answer, w.wrong_count
       FROM study_wrong_book w
       JOIN study_knowledge k ON k.id = w.knowledge_id
       JOIN study_quiz q ON q.id = w.quiz_id
       WHERE w.resolved = 0 ORDER BY w.last_wrong_at DESC, w.id DESC`,
    )
    .map((r) => ({
      id: r.id,
      knowledgeId: r.knowledge_id,
      title: r.title,
      question: r.question,
      answer: r.answer,
      wrongCount: r.wrong_count,
    }));
}
