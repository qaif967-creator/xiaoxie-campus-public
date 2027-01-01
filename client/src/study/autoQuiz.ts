/**
 * 自动题库与考试信息派生纯函数（复用 ./studyEngine 的 makeCloze / gradeCloze）。
 * 零网络、零原生依赖；题目与答案严格同源，绝不虚构内容。
 */
import { gradeCloze, makeCloze } from './studyEngine';

export { gradeCloze };

export interface AutoQuizQuestion {
  id: string;
  question: string;
  answer: string;
  source: string;
}

export interface DerivedExamPrep {
  examName: string;
  examDate: string;
  daysLeft: number;
  courseName: string;
}

const DEFAULT_LIMIT = 20;
const MIN_OFFICIAL_CHUNK_LEN = 10;
const MS_PER_DAY = 86400000;

const ISO_DATE_RE =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?(?:$|\s|-|\(|（)/;
const CN_DATE_RE =
  /^(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2}):(\d{1,2}))?(?:$|\s|-|\(|（)/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normalizeLimit(limit?: number): number {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return Math.floor(limit);
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(year, month - 1, day);
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getFullYear() === year &&
    dt.getMonth() === month - 1 &&
    dt.getDate() === day
  );
}

function isValidTime(hourStr?: string, minuteStr?: string, secStr?: string): boolean {
  if (hourStr !== undefined) {
    const h = Number(hourStr);
    if (!Number.isInteger(h) || h < 0 || h > 23) return false;
  }
  if (minuteStr !== undefined) {
    const m = Number(minuteStr);
    if (!Number.isInteger(m) || m < 0 || m > 59) return false;
  }
  if (secStr !== undefined) {
    const s = Number(secStr);
    if (!Number.isInteger(s) || s < 0 || s > 59) return false;
  }
  return true;
}

function toLocalDayStart(todayIso?: string): Date {
  if (todayIso) {
    const m = todayIso.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      if (isValidYmd(y, mo, d)) {
        return new Date(y, mo - 1, d);
      }
    }
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * 基于已导入的考点列表逐条生成原文挖空题，最多返回 limit 条（默认 20）。
 */
export function generateAutoQuestions(
  knowledge: Array<{ id: number; title: string; body: string }>,
  limit = DEFAULT_LIMIT,
): AutoQuizQuestion[] {
  const maxCount = normalizeLimit(limit);
  if (maxCount === 0 || !Array.isArray(knowledge) || knowledge.length === 0) {
    return [];
  }

  const out: AutoQuizQuestion[] = [];
  for (const item of knowledge) {
    if (out.length >= maxCount) break;
    const body = String(item.body ?? '').replace(/\s+/g, ' ').trim();
    if (body.length < 2) continue;

    const title = String(item.title ?? '').replace(/\s+/g, ' ').trim();
    const { question, answer } = makeCloze({ title, body });
    const cleanAnswer = String(answer ?? '').trim();
    if (cleanAnswer.length < 2 || !question.includes('___')) {
      continue;
    }

    out.push({
      id: `knowledge-${item.id}`,
      question,
      answer: cleanAnswer,
      source: title || `考点 ${item.id}`,
    });
  }
  return out;
}

/**
 * 使用官方制度条文 chunk 作为题库兜底，source 标注官方制度名称。
 */
export function generateQuestionsFromOfficialChunks(
  chunks: Array<{ title: string; text: string }>,
  limit = DEFAULT_LIMIT,
): AutoQuizQuestion[] {
  const maxCount = normalizeLimit(limit);
  if (maxCount === 0 || !Array.isArray(chunks) || chunks.length === 0) {
    return [];
  }

  const out: AutoQuizQuestion[] = [];
  const seenQuestions = new Set<string>();

  for (let i = 0; i < chunks.length; i += 1) {
    if (out.length >= maxCount) break;
    const chunk = chunks[i];
    const text = String(chunk.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < MIN_OFFICIAL_CHUNK_LEN) continue;

    const title = String(chunk.title ?? '').replace(/\s+/g, ' ').trim();
    const { question, answer } = makeCloze({ title, body: text });
    const cleanAnswer = String(answer ?? '').trim();
    if (cleanAnswer.length < 2 || !question.includes('___')) {
      continue;
    }
    if (seenQuestions.has(question)) continue;
    seenQuestions.add(question);

    out.push({
      id: `official-${i}`,
      question,
      answer: cleanAnswer,
      source: title || '官方制度条文',
    });
  }
  return out;
}

/**
 * 从真实考试行自动派生备考信息；支持 "01月08日 09:00" 与 "YYYY-MM-DD HH:mm"，解析失败则跳过。
 */
export function deriveExamPrep(
  exams: Array<{ courseName: string; timeText: string; room?: string; daysLeft?: number }>,
  todayIso?: string,
): DerivedExamPrep[] {
  if (!Array.isArray(exams) || exams.length === 0) {
    return [];
  }

  const todayStart = toLocalDayStart(todayIso);
  const todayStartMs = todayStart.getTime();
  const baseYear = todayStart.getFullYear();
  const out: DerivedExamPrep[] = [];

  for (const exam of exams) {
    const courseName = String(exam.courseName ?? '').trim();
    const rawTime = String(exam.timeText ?? '').trim();
    if (!courseName || !rawTime) continue;

    const hasExplicitDays =
      typeof exam.daysLeft === 'number' && Number.isFinite(exam.daysLeft);
    const explicitDays = hasExplicitDays ? Math.round(exam.daysLeft as number) : null;

    let year: number | null = null;
    let month = 0;
    let day = 0;

    const isoMatch = rawTime.match(ISO_DATE_RE);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const m = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (!isValidTime(isoMatch[4], isoMatch[5], isoMatch[6]) || !isValidYmd(y, m, d)) {
        continue;
      }
      year = y;
      month = m;
      day = d;
    } else {
      const cnMatch = rawTime.match(CN_DATE_RE);
      if (!cnMatch) continue;
      const m = Number(cnMatch[1]);
      const d = Number(cnMatch[2]);
      if (!isValidTime(cnMatch[3], cnMatch[4]) || m < 1 || m > 12 || d < 1 || d > 31) {
        continue;
      }
      month = m;
      day = d;

      if (explicitDays !== null) {
        const implied = new Date(
          todayStart.getFullYear(),
          todayStart.getMonth(),
          todayStart.getDate() + explicitDays,
        );
        if (implied.getMonth() + 1 === month && implied.getDate() === day) {
          year = implied.getFullYear();
        }
      }

      if (year === null) {
        const thisYearValid = isValidYmd(baseYear, month, day);
        const nextYearValid = isValidYmd(baseYear + 1, month, day);
        const prevYearValid = isValidYmd(baseYear - 1, month, day);

        if (explicitDays !== null && explicitDays < 0) {
          if (thisYearValid) {
            year = baseYear;
          } else if (prevYearValid) {
            year = baseYear - 1;
          }
        } else if (thisYearValid) {
          const thisYearMs = new Date(baseYear, month - 1, day).getTime();
          if (thisYearMs >= todayStartMs) {
            year = baseYear;
          } else if (nextYearValid) {
            year = baseYear + 1;
          }
        } else if (nextYearValid) {
          year = baseYear + 1;
        }
      }
    }

    if (year === null || !isValidYmd(year, month, day)) {
      continue;
    }

    const examDate = `${year}-${pad2(month)}-${pad2(day)}`;
    const targetStartMs = new Date(year, month - 1, day).getTime();
    const daysLeft =
      explicitDays !== null
        ? explicitDays
        : Math.ceil((targetStartMs - todayStartMs) / MS_PER_DAY);

    out.push({
      examName: courseName,
      examDate,
      daysLeft,
      courseName,
    });
  }

  return out;
}
