/**
 * 手机出站第 1 道 PII 脱敏（T-013 / R-13、AC-13，PRD 06 §4.2 规则 1~7）。
 *
 * 执行顺序固定（先特殊后通用、先长后短）：本人姓名 → 本人学号 → 身份证 → 手机号 → 邮箱 → ≥12 位长数字 → 凭证票据。
 * 10 位课程代码（如 0113510001）既不是 ≥12 位数字也不是本人学号，必须原样保留（零误伤）。
 * 凭证类键名一票否决（与云端 cloud/pii.py 同集合），含凭证键的输入绝不发给模型。
 */

export const PLACE_NAME = '[姓名]';
export const PLACE_STUDENT_NO = '[学号]';
export const PLACE_ID = '[证件号]';
export const PLACE_PHONE = '[手机号]';
export const PLACE_EMAIL = '[邮箱]';
export const PLACE_LONG = '[长编号]';
export const PLACE_CRED = '[凭证已移除]';

export interface PiiContext {
  name?: string | null;
  studentNo?: string | null;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RE_ID_CARD = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const RE_PHONE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const RE_LONG_NUM = /(?<!\d)\d{12,}(?!\d)/g;
const RE_CRED_TOKEN =
  /(?:CASTGC|JSESSIONID|SESSION|Authorization|device_token|ticket)\s*[=:]\s*[^\s;,\x22\x27]+|ST-\d{2,}-[A-Za-z0-9_-]+/g;
const RE_RAW_CRED = /CASTGC\s*[=:]|Bearer\s+[A-Za-z0-9._\-]{8,}/;

export const FORBIDDEN_KEYS = ['cookie', 'cookies', 'castgc', 'password', 'student_password'] as const;

/** 规则 1~7 依次作用于单个字符串。 */
export function scrubText(text: string, ctx: PiiContext = {}): string {
  let t = text;
  // 规则 1：本人姓名（长度 >= 2 才精确全局替换）
  if (ctx.name && ctx.name.length >= 2) {
    t = t.split(ctx.name).join(PLACE_NAME);
  }
  // 规则 2：本人学号（数字边界防子串误伤）
  if (ctx.studentNo) {
    const no = ctx.studentNo;
    const re = /^\d+$/.test(no)
      ? new RegExp(`(?<!\\d)${escapeRegExp(no)}(?!\\d)`, 'g')
      : new RegExp(escapeRegExp(no), 'g');
    t = t.replace(re, PLACE_STUDENT_NO);
  }
  t = t.replace(RE_ID_CARD, PLACE_ID);
  t = t.replace(RE_PHONE, PLACE_PHONE);
  t = t.replace(RE_EMAIL, PLACE_EMAIL);
  t = t.replace(RE_LONG_NUM, PLACE_LONG);
  t = t.replace(RE_CRED_TOKEN, PLACE_CRED);
  return t;
}

/** 递归遍历 dict/list，替换所有字符串值（键名不变）。 */
export function scrubAny(obj: unknown, ctx: PiiContext = {}): unknown {
  if (typeof obj === 'string') return scrubText(obj, ctx);
  if (Array.isArray(obj)) return obj.map((v) => scrubAny(v, ctx));
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) out[k] = scrubAny(v, ctx);
    return out;
  }
  return obj;
}

/** 递归收集命中凭证黑名单的键名（不区分大小写）。 */
export function findForbiddenKeys(obj: unknown): string[] {
  const hits: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (typeof k === 'string' && (FORBIDDEN_KEYS as readonly string[]).includes(k.toLowerCase())) {
          hits.push(k);
        }
        walk(v);
      }
    }
  };
  walk(obj);
  return hits;
}

/** 输入字符串含未清理的原始 CASTGC=/Bearer 头模式即应拒绝转发。 */
export function hasRawCredential(text: string): boolean {
  return RE_RAW_CRED.test(text);
}