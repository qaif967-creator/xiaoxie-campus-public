/**
 * 红笔学习模式核心引擎（T-022，PRD 1.2.0 R-29 / 02 F-28 / 07 AC-29）。
 *
 * 产品逻辑源自用户用豆包制作的「小獬红笔」（study-agent）最简版：
 * ① 资料导入切块与本地规则提炼考点；② 实时自适应本地规划（毫秒级、不依赖 AI）；
 * ③ 原文挖空出题与判分、掌握度联动、错题本。
 *
 * 纯函数、零网络、零原生依赖：可在手机 JS 线程毫秒级运行，也可在 node:sqlite 单测中直接跑。
 */

export type StudyTaskType = 'learn' | 'review' | 'quiz';

export interface KnowledgeDraft {
  title: string;
  body: string;
  priority: 1 | 2 | 3;
  pageRef: string | null;
}

export interface KnowledgeItem {
  id: number;
  docId: number;
  title: string;
  body: string;
  priority: number;
  mastery: number;
}

export interface StudySettings {
  examName: string;
  examDate: string; // YYYY-MM-DD
  dailyMinutes: number;
}

export interface PlanTaskItem {
  knowledgeId: number;
  title: string;
  taskType: StudyTaskType;
  minutes: number;
  masteryBefore: number;
}

export interface AdjustResult {
  overrideMinutes?: number;
  focusKeywords: string[];
  skipKeywords: string[];
}

export const DEFAULT_DAILY_MINUTES = 60;
export const MIN_KNOWLEDGE_BODY_LEN = 10;

export type ChoiceKey = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface ChoiceOption {
  key: ChoiceKey;
  text: string;
}

export interface ParsedOriginalChoice {
  stem: string;
  options: ChoiceOption[];
  answerKey: ChoiceKey;
  answerKeys: ChoiceKey[];
  isMulti: boolean;
  explanation: string;
}

export interface ChoiceQuizDraft {
  mode: 'original' | 'generated';
  isMulti: boolean;
  stem: string;
  options: ChoiceOption[];
  correctKey: ChoiceKey;
  correctKeys: ChoiceKey[];
  correctText: string;
  explanation: string;
}

export interface ChoiceGradeOutcome {
  isCorrect: boolean;
  status: 'correct' | 'partial' | 'wrong';
  missingKeys: ChoiceKey[];
  extraKeys: ChoiceKey[];
}

const CHOICE_KEYS: ChoiceKey[] = ['A', 'B', 'C', 'D', 'E', 'F'];
const ORIGINAL_CHOICE_PREFIX = '[[ORIG_MCQ]]';

function parseAnswerKeys(raw: string, validKeys: Set<ChoiceKey>): ChoiceKey[] {
  const letters = (raw || '').toUpperCase().match(/[A-F]/g) ?? [];
  const uniq: ChoiceKey[] = [];
  for (const ch of letters) {
    const k = ch as ChoiceKey;
    if (CHOICE_KEYS.includes(k) && (validKeys.size === 0 || validKeys.has(k)) && !uniq.includes(k)) {
      uniq.push(k);
    }
  }
  return uniq.sort();
}

/** 判分单选或多选题：精确集合相等为 correct；全为正确项但有漏选为 partial；含错选为 wrong。 */
export function gradeChoiceQuiz(
  correctKeys: ReadonlyArray<ChoiceKey>,
  pickedKeys: ReadonlyArray<ChoiceKey>,
): ChoiceGradeOutcome {
  const rightSet = new Set(correctKeys);
  const pickedSet = new Set(pickedKeys);
  const missingKeys = correctKeys.filter((k) => !pickedSet.has(k));
  const extraKeys = pickedKeys.filter((k) => !rightSet.has(k));
  if (missingKeys.length === 0 && extraKeys.length === 0 && rightSet.size > 0) {
    return { isCorrect: true, status: 'correct', missingKeys: [], extraKeys: [] };
  }
  if (extraKeys.length === 0 && pickedSet.size > 0 && missingKeys.length > 0) {
    return { isCorrect: false, status: 'partial', missingKeys, extraKeys: [] };
  }
  return { isCorrect: false, status: 'wrong', missingKeys, extraKeys };
}

/** 解析题库/试卷中的现成单选或多选题（支持 A–F 选项、多字母答案如 ABC/A、B、D 与解析），不拆碎原题。 */
export function parseOriginalChoiceQuestions(rawText: string): ParsedOriginalChoice[] {
  const text = (rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  if (!/(?:^|\n|\s)A\s*[.、．)）]/.test(text) || !/(?:^|\n|\s)B\s*[.、．)）]/.test(text)) {
    return [];
  }

  const segments = text
    .split(/(?=(?:^|\n)\s*(?:第\s*\d+\s*题|\d+\s*[.、．)）]\s*))/g)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: ParsedOriginalChoice[] = [];
  for (const seg of segments) {
    const optStartRe = /(?:^|\n|\s)A\s*[.、．)）]\s*/;
    const aMatch = optStartRe.exec(seg);
    if (!aMatch) continue;
    const stemRaw = seg
      .slice(0, aMatch.index)
      .replace(/^(?:第\s*\d+\s*题|\d+\s*[.、．)）]\s*)/, '')
      .trim();
    if (!stemRaw || stemRaw.length < 3) continue;

    let bodyAfterA = seg.slice(aMatch.index);
    let explanation = '';
    const expMatch = /(?:^|\n)\s*(?:【?\s*解析\s*】?|答案解析)\s*[:：]?\s*([\s\S]*)$/.exec(bodyAfterA);
    if (expMatch) {
      explanation = expMatch[1].replace(/\s+/g, ' ').trim();
      bodyAfterA = bodyAfterA.slice(0, expMatch.index);
    }

    let answerKeyRaw = '';
    const ansMatch =
      /(?:^|\n|\s)(?:【?\s*(?:正确)?答案\s*】?|参考答案)\s*[:：]?\s*([A-F](?:[\s、,，/]*[A-F])*)/i.exec(
        bodyAfterA,
      );
    if (ansMatch) {
      answerKeyRaw = ansMatch[1].toUpperCase();
      bodyAfterA =
        bodyAfterA.slice(0, ansMatch.index) + bodyAfterA.slice(ansMatch.index + ansMatch[0].length);
    } else {
      const parenAns = /[（(]\s*([A-F](?:[\s、,，]*[A-F])*)\s*[)）]/i.exec(stemRaw);
      if (parenAns) answerKeyRaw = parenAns[1].toUpperCase();
    }

    const optMatches: Array<{ key: ChoiceKey; start: number; contentStart: number }> = [];
    for (const k of CHOICE_KEYS) {
      const re = new RegExp(`(?:^|\\n|\\s)${k}\\s*[.、．)）]\\s*`);
      const m = re.exec(bodyAfterA);
      if (m) {
        optMatches.push({ key: k, start: m.index, contentStart: m.index + m[0].length });
      }
    }
    if (optMatches.length < 3) continue;
    optMatches.sort((a, b) => a.start - b.start);

    const options: ChoiceOption[] = [];
    for (let i = 0; i < optMatches.length; i += 1) {
      const cur = optMatches[i];
      const nextStart = i + 1 < optMatches.length ? optMatches[i + 1].start : bodyAfterA.length;
      const optText = bodyAfterA.slice(cur.contentStart, nextStart).replace(/\s+/g, ' ').trim();
      if (optText) options.push({ key: cur.key, text: optText });
    }
    if (options.length < 3) continue;

    const validKeys = new Set(options.map((o) => o.key));
    const parsedKeys = parseAnswerKeys(answerKeyRaw, validKeys);
    const answerKeys: ChoiceKey[] = parsedKeys.length > 0 ? parsedKeys : [options[0].key];
    const isMulti = answerKeys.length > 1 || /多选|多项选择/.test(stemRaw);
    const cleanStem = stemRaw.replace(/[（(]\s*[A-F](?:[\s、,，]*[A-F])*\s*[)）]/i, '（  ）').trim();
    results.push({
      stem: cleanStem,
      options,
      answerKey: answerKeys[0],
      answerKeys,
      isMulti,
      explanation,
    });
  }
  return results;
}

export function encodeOriginalChoiceDraft(q: ParsedOriginalChoice): KnowledgeDraft {
  return {
    title: q.stem.slice(0, 40),
    body: `${ORIGINAL_CHOICE_PREFIX}${JSON.stringify(q)}`,
    priority: 3,
    pageRef: null,
  };
}

export function tryDecodeOriginalChoice(body: string): ParsedOriginalChoice | null {
  if (!body || !body.startsWith(ORIGINAL_CHOICE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(body.slice(ORIGINAL_CHOICE_PREFIX.length)) as Partial<ParsedOriginalChoice>;
    if (
      parsed &&
      typeof parsed.stem === 'string' &&
      Array.isArray(parsed.options) &&
      parsed.options.length >= 2
    ) {
      const answerKeys: ChoiceKey[] =
        Array.isArray(parsed.answerKeys) && parsed.answerKeys.length > 0
          ? (parsed.answerKeys as ChoiceKey[])
          : parsed.answerKey
            ? [parsed.answerKey]
            : [parsed.options[0].key];
      const isMulti = Boolean(parsed.isMulti) || answerKeys.length > 1;
      return {
        stem: parsed.stem,
        options: parsed.options,
        answerKey: answerKeys[0],
        answerKeys,
        isMulti,
        explanation: typeof parsed.explanation === 'string' ? parsed.explanation : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** 清理考点文本中的常见 PPT/讲义杂符号，保持语义完整。 */
function sanitizeStudyText(raw: string): string {
  return (raw || '')
    .replace(/[•·▪■◆◇➢➤►▸※★☆|_~`]+/g, ' ')
    .replace(/\*{1,3}/g, ' ')
    .replace(/©[^。\n]*/gi, '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '')
    .replace(/(?<!\d)1\d{2}[-\s]?\d{4}[-\s]?\d{4}(?!\d)/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** 从一段话里提炼自然完整的短语标题（避免硬截半个词）。 */
function deriveSemanticTitle(text: string): string {
  const cleaned = sanitizeStudyText(text);
  if (!cleaned) return '知识点';
  const head = cleaned.split(/[：:。；;！？!?\n]/)[0]?.trim() ?? cleaned;
  if (head.length >= 3 && head.length <= 24) return head;
  if (head.length > 24) {
    const commaCut = head.split(/[，,、]/)[0]?.trim() ?? head;
    if (commaCut.length >= 4 && commaCut.length <= 24) return commaCut;
    return `${head.slice(0, 22).trim()}…`;
  }
  return cleaned.length <= 24 ? cleaned : `${cleaned.slice(0, 22).trim()}…`;
}

const HEADING_RE = /^(?:#{1,6}\s+|第[一二三四五六七八九十百零0-9]+[章节讲篇][^\n]*$|[（(][一二三四五六七八九十0-9]+[）)]\s*\S+|[一二三四五六七八九十]+[、.．]\s*\S+|\d+(?:\.\d+)*[、.．]\s*\S+)/;

/**
 * 资料切块与考点提炼（本地规则，确定性）：
 * - 题库/试卷（含 A/B/C/D 现成选项）：直接保留原题，不拆碎；
 * - 标题行（Markdown #、第X章/节/讲、一、二、 或 1. 序号）开启新考点块，优先级 3；
 * - 普通段落归入当前块 body；无标题文档按句聚块。
 */
export function chunkAndExtract(rawText: string): KnowledgeDraft[] {
  const text = (rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];

  const originalChoices = parseOriginalChoiceQuestions(text);
  if (originalChoices.length >= 1) {
    return originalChoices.slice(0, 120).map(encodeOriginalChoiceDraft);
  }

  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const hasHeading = lines.some((l) => HEADING_RE.test(l));
  const blocks: KnowledgeDraft[] = [];

  const pushBlock = (title: string, bodyLines: string[], priority: 1 | 2 | 3, minLen = MIN_KNOWLEDGE_BODY_LEN) => {
    const body = sanitizeStudyText(bodyLines.join(' ').replace(/\s+/g, ' ').trim());
    if (!body || body.replace(/\s+/g, '').length < minLen) return;
    const cleanTitle = sanitizeStudyText(title) || deriveSemanticTitle(body);
    blocks.push({ title: cleanTitle.slice(0, 40), body, priority, pageRef: null });
  };

  if (hasHeading) {
    let curTitle: string | null = null;
    let curLines: string[] = [];
    const flush = () => {
      if (curTitle) {
        // 有明确标题的短定义（如「衡量利率敏感性」7 字）也保留，不静默丢弃
        pushBlock(curTitle, curLines, 3, 4);
      } else if (curLines.length) {
        const body = curLines.join(' ').replace(/\s+/g, ' ').trim();
        pushBlock(deriveSemanticTitle(body), curLines, 2);
      }
      curLines = [];
    };
    for (const line of lines) {
      if (HEADING_RE.test(line)) {
        flush();
        curTitle = line
          .replace(/^#{1,6}\s+/, '')
          .replace(/^\d+(?:\.\d+)*[、.．]\s*/, '')
          .replace(/^[一二三四五六七八九十]+[、.．]\s*/, '')
          .replace(/^[（(][一二三四五六七八九十0-9]+[）)]\s*/, '')
          .trim();
        const colonIdx = curTitle.search(/[:：]/);
        if (colonIdx > 0 && colonIdx <= 14 && colonIdx < curTitle.length - 1) {
          const rest = curTitle.slice(colonIdx + 1).trim();
          curTitle = curTitle.slice(0, colonIdx).trim();
          if (rest) curLines.push(rest);
        }
      } else {
        curLines.push(line);
      }
    }
    flush();
  } else {
    // 无标题资料：先按句末标点聚成约 120–240 字的知识点段（也兼容多行讲义）
    const sentences = lines.flatMap((l) => l.match(/[^。！？!?]+[。！？!?]?/g) || [l]);
    let buf: string[] = [];
    let len = 0;
    const flushBuf = () => {
      if (!buf.length) return;
      const joined = buf.join('').trim();
      if (joined.replace(/\s+/g, '').length >= MIN_KNOWLEDGE_BODY_LEN) {
        pushBlock(deriveSemanticTitle(joined), [joined], len > 60 ? 2 : 1);
      } else if (blocks.length > 0) {
        blocks[blocks.length - 1].body += ' ' + joined;
      }
      buf = [];
      len = 0;
    };
    for (const s of sentences) {
      const t = s.trim();
      if (!t) continue;
      // 超长无标点句直接硬切 200 字
      if (t.length > 240) {
        flushBuf();
        for (let i = 0; i < t.length; i += 200) {
          const seg = t.slice(i, i + 200);
          if (seg.replace(/\s+/g, '').length < MIN_KNOWLEDGE_BODY_LEN && blocks.length > 0) {
            blocks[blocks.length - 1].body += ' ' + seg.trim();
          } else {
            pushBlock(deriveSemanticTitle(seg), [seg], 2);
          }
        }
        continue;
      }
      buf.push(t);
      len += t.length;
      if (len >= 120) flushBuf();
    }
    flushBuf();
  }
  return blocks.slice(0, 120);
}

export function taskTypeForMastery(mastery: number): StudyTaskType {
  if (mastery < 40) return 'learn';
  if (mastery < 80) return 'review';
  return 'quiz';
}

export const TYPE_MINUTES: Record<StudyTaskType, number> = {
  learn: 25,
  review: 20,
  quiz: 15,
};

export const TYPE_LABEL: Record<StudyTaskType, string> = {
  learn: '新学',
  review: '复习',
  quiz: '自测',
};

/** 考试倒计时天数（今天到考试日，最小 1 天；未设置日期默认 14 天）。 */
export function daysUntilExam(examDate: string, todayIso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate || '')) return 14;
  const d0 = Date.parse(todayIso + 'T00:00:00Z');
  const d1 = Date.parse(examDate + 'T00:00:00Z');
  if (Number.isNaN(d0) || Number.isNaN(d1)) return 14;
  return Math.max(1, Math.round((d1 - d0) / 86400000));
}

/**
 * 本地自适应排期（毫秒级，不依赖 AI）：
 * 权重 = 优先级×10 + (100-掌握度)/4 + 紧迫度加成(120/倒计时) + 重点关键词加成×60 - 跳过关键词剔除。
 * 贪心填入 dailyMinutes：每题按 task_type 给分钟，余量 >=5 分钟才放下一个（最后一个可裁剪分钟，但至少 5）。
 */
export function planDay(
  knowledge: KnowledgeItem[],
  settings: StudySettings,
  todayIso: string,
  adjust: AdjustResult = { focusKeywords: [], skipKeywords: [] },
  wrongIds?: ReadonlySet<number>,
): PlanTaskItem[] {
  const budget = Math.max(5, Math.floor(adjust.overrideMinutes ?? settings.dailyMinutes ?? DEFAULT_DAILY_MINUTES));
  const daysLeft = daysUntilExam(settings.examDate, todayIso);

  const scored = knowledge
    .filter((k) => k.body && k.body.length > 0)
    .filter((k) => {
      if (!adjust.skipKeywords.length) return true;
      const hay = k.title + ' ' + k.body;
      return !adjust.skipKeywords.some((kw) => kw && hay.includes(kw));
    })
    .map((k) => {
      const hay = k.title + ' ' + k.body;
      const focusHit = adjust.focusKeywords.some((kw) => kw && hay.includes(kw));
      const isWrongOpen = !!wrongIds && wrongIds.has(k.id);
      const score =
        (k.priority || 1) * 10 +
        (100 - (k.mastery ?? 0)) / 4 +
        120 / daysLeft +
        (focusHit ? 60 : 0) +
        (isWrongOpen ? 50 : 0);
      return { k, score };
    })
    .sort((a, b) => b.score - a.score || a.k.id - b.k.id);

  const out: PlanTaskItem[] = [];
  let remaining = budget;
  for (const { k } of scored) {
    if (remaining < 5) break;
    const type = taskTypeForMastery(k.mastery ?? 0);
    const want = TYPE_MINUTES[type];
    const minutes = Math.min(want, remaining);
    out.push({
      knowledgeId: k.id,
      title: k.title,
      taskType: type,
      minutes,
      masteryBefore: k.mastery ?? 0,
    });
    remaining -= minutes;
  }
  return out;
}

/** 一句话微调解析：「今天只剩 2 小时」「只剩 90 分钟」「重点攻远期定价」「跳过二叉树」。 */
export function parseAdjust(text: string): AdjustResult {
  const s = (text || '').trim();
  const res: AdjustResult = { focusKeywords: [], skipKeywords: [] };
  if (!s) return res;

  // 只认带「只剩/只有/还有」等动词的剩余时间表述，支持 X 小时 Y 分钟，钳制到 [5,600]
  const timeRe = /(?:只剩下了?|仅剩下?|只剩|只有|还有)\s*(\d+(?:\.\d+)?)\s*(小时|分钟)(?:\s*(\d+)\s*分钟)?/;
  const tm = s.match(timeRe);
  if (tm) {
    const val = parseFloat(tm[1]);
    const baseMin = tm[2] === '小时' ? val * 60 : val;
    const extraMin = tm[3] ? parseInt(tm[3], 10) : 0;
    res.overrideMinutes = Math.max(5, Math.min(600, Math.round(baseMin + extraMin)));
  }

  // matchAll 遍历所有同名指令段，合并去重
  const collect = (markers: string[]): string[] => {
    const out: string[] = [];
    for (const marker of markers) {
      const re = new RegExp(marker, 'g');
      let m: RegExpExecArray | null;
      while ((m = re.exec(s)) !== null) {
        let rest = s.slice(m.index + m[0].length);
        const stop = rest.search(/[，,。;；\n]|只剩|只有|还有|跳过|重点|主攻/);
        if (stop >= 0) rest = rest.slice(0, stop);
        for (const piece of rest.split(/[、和及\s]+/)) {
          const w = piece.trim();
          if (w.length >= 2 && w.length <= 12 && !/^(一下|一些|重点|讲义)$/.test(w) && !/^\d+/.test(w)) {
            out.push(w);
          }
        }
      }
    }
    return [...new Set(out)];
  };
  res.focusKeywords = collect(['重点攻', '重点学', '主攻']);
  res.skipKeywords = collect(['跳过']);
  return res;
}

/**
 * 原文挖空出题（明确标注「原文挖空」，绝不冒充 AI 出题）：
 * 从正文挑选关键术语（引号词 / 4–8 字中文专业词组 / 数字+单位）替换首处为 ___。
 */
export function makeCloze(item: { title: string; body: string }): { question: string; answer: string } {
  const body = item.body.replace(/\s+/g, ' ').trim();
  let answer = '';

  const isValidCandidate = (s: string): boolean => {
    const norm = normalizeAnswer(s);
    // 必须含汉字或字母数字，且规范化后至少 2 字（排除「，，」纯标点导致的判分死锁）
    return /[一-龥A-Za-z0-9]/.test(s) && norm.length >= 2;
  };

  // 1) 书名号/引号内术语（遍历所有引号取第一个有效词，不取纯标点）
  const quoteRe = /[“「《]([^”」》\n]{2,12})[”」》]/g;
  let qm: RegExpExecArray | null;
  while ((qm = quoteRe.exec(body)) !== null) {
    if (isValidCandidate(qm[1])) {
      answer = qm[1];
      break;
    }
  }

  // 2) 「XX 是指 / 称为」前的术语
  if (!answer) {
    const defRe = /([一-龥A-Za-z]{2,8})(?:是指|指的是|称为)/g;
    let dm: RegExpExecArray | null;
    while ((dm = defRe.exec(body)) !== null) {
      if (isValidCandidate(dm[1])) {
        answer = dm[1];
        break;
      }
    }
  }

  // 3) 4–6 字中文词组（非泛词优先）
  if (!answer) {
    const words = body.match(/[一-龥]{4,6}/g) || [];
    const stopwords = new Set([
      '一个', '什么', '这个', '可以', '因为', '所以', '如果', '我们', '他们', '学生', '老师', '学习',
      '学校', '大学', '课程', '考试', '时候', '以及', '进行', '相关', '主要', '包括', '这些', '那些',
    ]);
    const cand = words.filter(
      (w) => isValidCandidate(w) && !stopwords.has(w.slice(0, 2)) && !stopwords.has(w),
    );
    if (cand.length) answer = cand[Math.min(1, cand.length - 1)] || cand[0];
  }

  // 4) 兜底：取连续汉字串或字母数字串，绝不切出半截公式/标点
  if (!answer) {
    const runs = body.match(/[一-龥]{4,8}|[A-Za-z]{3,10}/g) || [];
    const r = runs.find((w) => isValidCandidate(w));
    if (r) answer = r;
  }
  // 极端兜底：仍无合法候选时用「关键词」以外的固定首段纯汉字（保证 answer 有效且可判）
  if (!answer) {
    const cleanHan = body.match(/[一-龥]{2,}/);
    answer = cleanHan ? cleanHan[0].slice(0, 4) : body.trim().slice(0, 4);
  }

  // 全量替换正文与标题里的答案词（split/join 免正则转义），杜绝第二处或标题泄题
  const mask = (s: string) => (answer ? s.split(answer).join('___') : s);
  const question = `【原文挖空】${mask(item.title)}\n${mask(body)}`;
  return { question, answer };
}

function normalizeAnswer(s: string): string {
  return (s || '')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '')
    .replace(/[a-z]/g, (c) => c.toUpperCase())
    .trim();
}

export function gradeCloze(answer: string, userAnswer: string): boolean {
  const a = normalizeAnswer(answer);
  const u = normalizeAnswer(userAnswer);
  return a.length > 0 && a === u;
}

/** 答对 +20、答错 -30，钳制在 [0,100]。 */
export function applyGrade(mastery: number, isCorrect: boolean): number {
  const next = (mastery ?? 0) + (isCorrect ? 20 : -30);
  return Math.max(0, Math.min(100, next));
}

const FALLBACK_DISTRACTORS = ['无明显关联', '完全无关选项', '以上均不正确', '暂不适用情形'];

function deterministicHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * 构造 4 选 1 单选题：
 * - 若是题库/试卷识别出的原题，直接原题直出（保留原题干、选项、答案字母与解析）；
 * - 否则由考点自动生成 4 选 1（从 pool 提取 3 个不重复干扰项，不足补齐兜底词）。
 */
export function makeChoiceQuiz(
  item: { id?: number; title: string; body: string },
  pool: ReadonlyArray<{ id?: number; title: string; body: string }>,
): ChoiceQuizDraft {
  const orig = tryDecodeOriginalChoice(item.body);
  if (orig) {
    const correctKeys: ChoiceKey[] =
      orig.answerKeys && orig.answerKeys.length > 0 ? orig.answerKeys : [orig.answerKey];
    const correctOpts = orig.options.filter((o) => correctKeys.includes(o.key));
    const primaryOpt = correctOpts[0] ?? orig.options[0];
    const isMulti = orig.isMulti || correctKeys.length > 1;
    const correctText = isMulti
      ? correctKeys.join('')
      : primaryOpt.text;
    return {
      mode: 'original',
      isMulti,
      stem: orig.stem,
      options: orig.options.slice(0, 6),
      correctKey: correctKeys[0] ?? primaryOpt.key,
      correctKeys,
      correctText,
      explanation:
        orig.explanation ||
        `正确答案为 ${correctKeys.join('、')}`,
    };
  }

  const cloze = makeCloze({ title: item.title, body: item.body });
  const correctText = cloze.answer.trim();
  const stemText = cloze.question.replace(/^【原文挖空】/, '').trim();
  const distractors: string[] = [];
  const usedNorm = new Set<string>([normalizeAnswer(correctText)]);

  for (const other of pool) {
    if (distractors.length >= 3) break;
    if (other.title === item.title && other.body === item.body) continue;
    if (tryDecodeOriginalChoice(other.body)) continue;
    const cand = makeCloze({ title: other.title, body: other.body }).answer.trim();
    const norm = normalizeAnswer(cand);
    if (!cand || norm.length < 2 || usedNorm.has(norm)) continue;
    usedNorm.add(norm);
    distractors.push(cand);
  }
  for (const other of pool) {
    if (distractors.length >= 3) break;
    if (other.title === item.title) continue;
    const cand = other.title.replace(/\s+/g, ' ').trim().slice(0, 14);
    const norm = normalizeAnswer(cand);
    if (!cand || norm.length < 2 || usedNorm.has(norm)) continue;
    usedNorm.add(norm);
    distractors.push(cand);
  }
  for (const fb of FALLBACK_DISTRACTORS) {
    if (distractors.length >= 3) break;
    const norm = normalizeAnswer(fb);
    if (!usedNorm.has(norm)) {
      usedNorm.add(norm);
      distractors.push(fb);
    }
  }

  const rawTexts = [correctText, ...distractors.slice(0, 3)];
  // 确定性旋转打乱顺序
  const offset = deterministicHash(`${item.title}:${correctText}`) % 4;
  const ordered = rawTexts.map((_, idx) => rawTexts[(idx + offset) % 4]);
  const options: ChoiceOption[] = ordered.map((txt, idx) => ({
    key: CHOICE_KEYS[idx],
    text: txt,
  }));
  const correctIdx = ordered.indexOf(correctText);
  const correctKey = CHOICE_KEYS[correctIdx >= 0 ? correctIdx : 0];
  return {
    mode: 'generated',
    isMulti: false,
    stem: stemText,
    options,
    correctKey,
    correctKeys: [correctKey],
    correctText,
    explanation: item.body.replace(/\s+/g, ' ').trim().slice(0, 180),
  };
}
