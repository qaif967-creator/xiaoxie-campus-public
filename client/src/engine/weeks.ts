/**
 * 课表周次解析（T-012 / R-24，逐行复刻受保护 app/weeks.py，绝不修改源文件）。
 */

export const WEEK_MAX = 30;

const SPLIT_RE = /[,;、，]/;
const RANGE_RE = /^(\d+)\s*[-–—~]\s*(\d+)$/;
const NUM_RE = /^\d+$/;

/** 把教务系统周次写法转成周次列表（升序、去重），与 app/weeks.py parse_weeks 逐字一致。 */
export function parseWeeks(expr: string | null | undefined): number[] {
  if (!expr) return [];
  let s = String(expr);
  s = s.replace(/ /g, '').replace(/－/g, '-').replace(/—/g, '-').replace(/–/g, '-');
  s = s.replace(/周/g, '').replace(/第/g, '').replace(/（/g, '(').replace(/）/g, ')');

  let parity: 'odd' | 'even' | null = null;
  if (s.includes('(单)') || s.includes('单周')) {
    parity = 'odd';
    s = s.replace(/\(单\)/g, '').replace(/单周/g, '');
  } else if (s.includes('(双)') || s.includes('双周')) {
    parity = 'even';
    s = s.replace(/\(双\)/g, '').replace(/双周/g, '');
  }

  const weeks = new Set<number>();
  for (const part of s.split(SPLIT_RE)) {
    if (!part) continue;
    const m = RANGE_RE.exec(part);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      const lo = Math.min(a, b);
      let hi = Math.max(a, b);
      hi = Math.min(hi, WEEK_MAX);
      for (let w = lo; w <= hi; w += 1) {
        if (w >= 1 && w <= WEEK_MAX) weeks.add(w);
      }
      continue;
    }
    if (NUM_RE.test(part)) {
      const n = parseInt(part, 10);
      if (n >= 1 && n <= WEEK_MAX) weeks.add(n);
    }
  }

  let result = [...weeks];
  if (parity === 'odd') result = result.filter((w) => w % 2 === 1);
  else if (parity === 'even') result = result.filter((w) => w % 2 === 0);
  return result.sort((a, b) => a - b);
}

/** 学期第 1 周周一 = start；target 属于第几周（至少 1）。日期用 YYYY-MM-DD 字符串按 UTC 日差。 */
export function weekOfDate(startDate: string, target: string): number {
  const s = Date.parse(startDate + 'T00:00:00Z');
  const t = Date.parse(target + 'T00:00:00Z');
  const deltaDays = Math.floor((t - s) / 86400000);
  return Math.max(1, Math.floor(deltaDays / 7) + 1);
}

export function mondayOfWeek(startDate: string, week: number): string {
  const s = Date.parse(startDate + 'T00:00:00Z');
  const d = new Date(s + (week - 1) * 7 * 86400000);
  return d.toISOString().slice(0, 10);
}

export function weekdayCn(n: number): string {
  const arr = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  return arr[n >= 1 && n <= 7 ? n : 0];
}