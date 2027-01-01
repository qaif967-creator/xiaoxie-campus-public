/**
 * 红笔学习模式统一存储门面（R-29）：
 * - 原生（Android/iOS）走 SQLite 门面 wrapLocalSql（expo-sqlite，见 nativeStudyDb.ts）；
 * - Web（Expo Web 静态导出）走内存引擎 + localStorage 持久化；
 * 两者调用完全相同的 studyEngine 核心逻辑，业务行为一致、零网络请求。
 */
import {
  applyGrade,
  chunkAndExtract,
  gradeCloze,
  makeChoiceQuiz,
  makeCloze,
  parseAdjust,
  planDay,
  type KnowledgeItem,
} from './studyEngine';
import {
  buildTodayPlan,
  deleteStudyDocument,
  getStudyDocumentDetail,
  importStudyDocument,
  listKnowledgeByDoc,
  listStudyDocuments,
  listTodayPlan,
  listWrongBook,
  loadStudySettings,
  MAX_STORED_RAW_TEXT_CHARS,
  pickNextChoiceQuiz,
  pickNextCloze,
  saveStudySettings,
  submitClozeAnswer,
  togglePlanTaskDone,
  type ChoiceQuizCard,
  type ClozeCard,
  type GradeResult,
  type ImportResult,
  type LocalSql,
  type StudyDocDetail,
  type StudyDocSummary,
  type TodayTaskRow,
  type WrongBookItem,
} from './studyStore';
import type { StudySettings } from './studyEngine';

export interface StudyStoreApi {
  listDocs(): StudyDocSummary[];
  getDocDetail(docId: number): StudyDocDetail | null;
  listKnowledgeByDoc(docId?: number): KnowledgeItem[];
  importDoc(input: {
    title: string;
    sourceType: 'paste' | 'txt' | 'md' | 'pdf' | 'pptx' | 'docx';
    text: string;
    pages?: Array<{ pageRef: string; text: string }>;
  }): ImportResult;
  deleteDoc(id: number): void;
  loadSettings(): StudySettings;
  saveSettings(s: StudySettings): StudySettings;
  buildPlan(todayIso: string, adjust?: string): TodayTaskRow[];
  listToday(todayIso: string): TodayTaskRow[];
  toggleTask(id: number): void;
  nextCloze(): ClozeCard | null;
  nextChoiceQuiz(docId?: number): ChoiceQuizCard | null;
  submitAnswer(quizId: number, userAnswer: string, todayIso: string): GradeResult;
  listWrong(): WrongBookItem[];
  knowledgeCount(): number;
}

export function todayIsoLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function wrapLocalSql(db: LocalSql): StudyStoreApi {
  return {
    listDocs: () => listStudyDocuments(db),
    getDocDetail: (docId) => getStudyDocumentDetail(db, docId),
    listKnowledgeByDoc: (docId) => listKnowledgeByDoc(db, docId),
    importDoc: (input) => importStudyDocument(db, input),
    deleteDoc: (id) => deleteStudyDocument(db, id),
    loadSettings: () => loadStudySettings(db),
    saveSettings: (s) => saveStudySettings(db, s),
    buildPlan: (t, adjust) => buildTodayPlan(db, t, adjust),
    listToday: (t) => listTodayPlan(db, t),
    toggleTask: (id) => togglePlanTaskDone(db, id),
    nextCloze: () => pickNextCloze(db),
    nextChoiceQuiz: (docId) => pickNextChoiceQuiz(db, docId),
    submitAnswer: (q, a, t) => submitClozeAnswer(db, q, a, t),
    listWrong: () => listWrongBook(db),
    knowledgeCount: () => db.getFirstSync<{ c: number }>('SELECT COUNT(*) AS c FROM study_knowledge')?.c ?? 0,
  };
}

interface MemoryState {
  nextId: Record<string, number>;
  docs: Array<{ id: number; title: string; sourceType?: string; rawText?: string; charCount: number; createdAt: string }>;
  docKnowledge: Record<number, string>;
  knowledge: Array<{ id: number; docId: number; title: string; body: string; priority: number; mastery: number; pageRef?: string | null }>;
  plan: Array<{ id: number; planDate: string; knowledgeId: number; taskType: 'learn' | 'review' | 'quiz'; minutes: number; status: 'todo' | 'done' }>;
  quiz: Array<{ id: number; knowledgeId: number; question: string; answer: string; userAnswer: string | null; isCorrect: number | null }>;
  wrong: Array<{ id: number; quizId: number; knowledgeId: number; wrongCount: number; resolved: number; lastWrongAt: string }>;
  settings: StudySettings;
  todayAdjust?: { date: string; text: string } | null;
}

export function createMemoryStudyStore(storage?: {
  load: () => string | null;
  save: (s: string) => void;
}): StudyStoreApi {
  const initial: MemoryState = {
    nextId: { doc: 1, k: 1, p: 1, q: 1, w: 1 },
    docs: [],
    docKnowledge: {},
    knowledge: [],
    plan: [],
    quiz: [],
    wrong: [],
    settings: { examName: '', examDate: '', dailyMinutes: 60 },
    todayAdjust: null,
  };
  let s: MemoryState = initial;
  if (storage) {
    try {
      const raw = storage.load();
      if (raw) s = JSON.parse(raw) as MemoryState;
    } catch {
      s = initial;
    }
  }
  const persist = () => {
    if (storage) {
      try {
        storage.save(JSON.stringify(s));
      } catch {
        /* 配额满不阻断内存使用 */
      }
    }
  };
  const nowIso = () => new Date().toISOString();

  const buildPlanInner = (todayIso: string, adjustText?: string): TodayTaskRow[] => {
    const wrongIds = new Set(s.wrong.filter((w) => w.resolved === 0).map((w) => w.knowledgeId));
    const doneIds = new Set(
      s.plan.filter((p) => p.planDate === todayIso && p.status === 'done').map((p) => p.knowledgeId),
    );
    const items = planDay(
      s.knowledge
        .filter((k) => !doneIds.has(k.id) || wrongIds.has(k.id))
        .map((k) => ({ id: k.id, docId: k.docId, title: k.title, body: k.body, priority: k.priority, mastery: k.mastery })),
      s.settings,
      todayIso,
      parseAdjust(adjustText || ''),
      wrongIds,
    );
    s.plan = s.plan.filter((p) => !(p.planDate === todayIso && p.status === 'todo'));
    for (const it of items) {
      s.plan.push({
        id: s.nextId.p++, planDate: todayIso, knowledgeId: it.knowledgeId,
        taskType: it.taskType, minutes: it.minutes, status: 'todo',
      });
    }
    return listTodayRows(todayIso);
  };

  const loadTodayAdjust = (todayIso: string): string | undefined =>
    s.todayAdjust && s.todayAdjust.date === todayIso ? s.todayAdjust.text : undefined;

  const listTodayRows = (todayIso: string): TodayTaskRow[] =>
    s.plan
      .filter((p) => p.planDate === todayIso)
      .sort((a, b) => a.id - b.id)
      .map((p) => {
        const k = s.knowledge.find((x) => x.id === p.knowledgeId)!;
        return {
          id: p.id,
          knowledgeId: p.knowledgeId,
          title: k ? k.title : '',
          taskType: p.taskType,
          minutes: p.minutes,
          status: p.status,
          mastery: k ? k.mastery : 0,
        };
      });

  const listWrongItems = (): WrongBookItem[] =>
    s.wrong
      .filter((w) => w.resolved === 0)
      .map((w) => {
        const k = s.knowledge.find((x) => x.id === w.knowledgeId)!;
        const q = s.quiz.find((x) => x.id === w.quizId)!;
        return {
          id: w.id,
          knowledgeId: w.knowledgeId,
          title: k ? k.title : '',
          question: q ? q.question : '',
          answer: q ? q.answer : '',
          wrongCount: w.wrongCount,
        };
      });

  return {
    listDocs: () =>
      [...s.docs].reverse().map((d) => ({
        id: d.id,
        title: d.title,
        sourceType: d.sourceType,
        charCount: d.charCount,
        knowledgeCount: s.knowledge.filter((k) => k.docId === d.id).length,
        createdAt: d.createdAt,
      })),
    getDocDetail: (docId) => {
      const d = s.docs.find((x) => x.id === docId);
      if (!d) return null;
      const fallbackRaw = s.knowledge
        .filter((k) => k.docId === d.id)
        .map((k) => `${k.title}\n${k.body}`)
        .join('\n\n');
      return {
        id: d.id,
        title: d.title,
        sourceType: d.sourceType,
        rawText: d.rawText || fallbackRaw,
        charCount: d.charCount,
        knowledgeCount: s.knowledge.filter((k) => k.docId === d.id).length,
        createdAt: d.createdAt,
      };
    },
    listKnowledgeByDoc: (docId) =>
      s.knowledge
        .filter((k) => (typeof docId === 'number' ? k.docId === docId : true))
        .map((k) => ({ id: k.id, docId: k.docId, title: k.title, body: k.body, priority: k.priority, mastery: k.mastery })),
    importDoc: ({ title, sourceType, text, pages }) => {
      const t = (text || '').trim();
      if (!t) throw new Error('资料内容为空，请先粘贴或选择资料');
      const cleanTitle = (title || '').trim() || t.replace(/\s+/g, ' ').slice(0, 12);
      const drafts =
        pages && pages.length > 0
          ? pages.flatMap((page) => {
              const pageText = (page.text || '').replace(/\s+/g, ' ').trim();
              const extracted = chunkAndExtract(page.text).map((d) => ({
                ...d,
                pageRef: page.pageRef,
              }));
              if (extracted.length === 0 && pageText.replace(/\s+/g, '').length >= 10) {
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
          : chunkAndExtract(t);
      if (drafts.length === 0) {
        throw new Error('未提炼到有效考点，请粘贴更完整的内容（正文至少 10 字以上）');
      }
      const docId = s.nextId.doc++;
      const formattedRaw =
        pages && pages.length > 1
          ? pages.map((p) => `【${p.pageRef}】\n${(p.text || '').trim()}`).join('\n\n')
          : t;
      const storedRaw = formattedRaw.slice(0, MAX_STORED_RAW_TEXT_CHARS);
      s.docs.push({
        id: docId,
        title: cleanTitle,
        sourceType,
        rawText: storedRaw,
        charCount: t.length,
        createdAt: nowIso(),
      });
      for (const d of drafts) {
        s.knowledge.push({
          id: s.nextId.k++, docId, title: d.title, body: d.body, priority: d.priority, mastery: 0,
          pageRef: d.pageRef,
        });
      }
      persist();
      return {
        docId,
        paragraphCount: Math.max(1, t.split(/\n+/).map((x) => x.trim()).filter(Boolean).length),
        knowledgeCount: drafts.length,
      };
    },
    deleteDoc: (id) => {
      const removedK = new Set(s.knowledge.filter((k) => k.docId === id).map((k) => k.id));
      s.docs = s.docs.filter((d) => d.id !== id);
      s.knowledge = s.knowledge.filter((k) => k.docId !== id);
      s.plan = s.plan.filter((p) => !removedK.has(p.knowledgeId));
      s.quiz = s.quiz.filter((q) => !removedK.has(q.knowledgeId));
      s.wrong = s.wrong.filter((w) => !removedK.has(w.knowledgeId));
      persist();
    },
    loadSettings: () => ({ ...s.settings }),
    saveSettings: (cfg) => {
      s.settings = {
        examName: (cfg.examName || '').trim(),
        examDate: (cfg.examDate || '').trim(),
        dailyMinutes: Math.max(5, Math.min(600, Math.round(Number(cfg.dailyMinutes) || 60))),
      };
      persist();
      return { ...s.settings };
    },
    buildPlan: (todayIso, adjustText) => {
      s.todayAdjust = { date: todayIso, text: adjustText === undefined ? '' : adjustText };
      const rows = buildPlanInner(todayIso, adjustText || undefined);
      persist();
      return rows;
    },
    listToday: (todayIso) => listTodayRows(todayIso),
    toggleTask: (id) => {
      s.plan = s.plan.map((p) => (p.id === id ? { ...p, status: p.status === 'done' ? 'todo' : 'done' } : p));
      persist();
    },
    nextCloze: () => {
      if (!s.knowledge.length) return null;
      const openWrongCount = (kid: number) => s.wrong.filter((w) => w.knowledgeId === kid && w.resolved === 0).length;
      const sorted = [...s.knowledge].sort(
        (a, b) => openWrongCount(b.id) - openWrongCount(a.id) || a.mastery - b.mastery || a.id - b.id,
      );
      const k = sorted[0];
      const { question, answer } = makeCloze({ title: k.title, body: k.body });
      const qid = s.nextId.q++;
      s.quiz.push({ id: qid, knowledgeId: k.id, question, answer, userAnswer: null, isCorrect: null });
      persist();
      return { quizId: qid, knowledgeId: k.id, title: k.title, question, answer };
    },
    nextChoiceQuiz: (docId) => {
      const candidates =
        typeof docId === 'number' ? s.knowledge.filter((k) => k.docId === docId) : s.knowledge;
      if (!candidates.length) return null;
      const openWrongCount = (kid: number) => s.wrong.filter((w) => w.knowledgeId === kid && w.resolved === 0).length;
      const sorted = [...candidates].sort(
        (a, b) => openWrongCount(b.id) - openWrongCount(a.id) || a.mastery - b.mastery || a.id - b.id,
      );
      const k = sorted[0];
      const pool = candidates.length >= 4 ? candidates : s.knowledge;
      const draft = makeChoiceQuiz({ id: k.id, title: k.title, body: k.body }, pool);
      const qid = s.nextId.q++;
      s.quiz.push({ id: qid, knowledgeId: k.id, question: draft.stem, answer: draft.correctText, userAnswer: null, isCorrect: null });
      persist();
      return {
        quizId: qid,
        knowledgeId: k.id,
        docId: k.docId,
        mode: draft.mode,
        isMulti: draft.isMulti,
        title: k.title,
        stem: draft.stem,
        options: draft.options,
        correctKey: draft.correctKey,
        correctKeys: draft.correctKeys,
        correctText: draft.correctText,
        explanation: draft.explanation,
      };
    },
    submitAnswer: (quizId, userAnswer, todayIso) => {
      const q = s.quiz.find((x) => x.id === quizId);
      if (!q) throw new Error('题目不存在');
      if (q.isCorrect !== null) {
        throw new Error('这道题已判过分啦，点「再来一道」做新题吧');
      }
      const k = s.knowledge.find((x) => x.id === q.knowledgeId)!;
      const ok = gradeCloze(q.answer, userAnswer);
      k.mastery = applyGrade(k.mastery, ok);
      q.userAnswer = userAnswer;
      q.isCorrect = ok ? 1 : 0;
      if (!ok) {
        s.plan = s.plan.map((p) =>
          p.knowledgeId === k.id && p.planDate === todayIso ? { ...p, status: 'todo' } : p,
        );
        const openW = s.wrong.find((w) => w.knowledgeId === k.id && w.resolved === 0);
        if (openW) {
          openW.wrongCount += 1;
          openW.quizId = quizId;
          openW.lastWrongAt = nowIso();
        } else {
          s.wrong.push({ id: s.nextId.w++, quizId, knowledgeId: k.id, wrongCount: 1, resolved: 0, lastWrongAt: nowIso() });
        }
      } else {
        for (const w of s.wrong) if (w.knowledgeId === k.id) w.resolved = 1;
      }
      // 判分后自动重排今日任务，保留当日微调口径与错题权重
      const replanned = buildPlanInner(todayIso, loadTodayAdjust(todayIso));
      persist();
      return { isCorrect: ok, correctAnswer: q.answer, newMastery: k.mastery, replanned };
    },
    listWrong: () => listWrongItems(),
    knowledgeCount: () => s.knowledge.length,
  };
}
