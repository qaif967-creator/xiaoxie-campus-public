/**
 * 空教室只读缓存（T-031）：只写手机本地 campus_local.db 的 planned 表 empty_room_cache。
 *
 * 数据源必须是真实教务只读查询导入的行；本模块不生成、不猜测任何教室号或楼名。
 * 写入按 (term, week_no, weekday) 切片在单事务内原子替换，并做楼名/房号/节次与骤降校验；
 * 查询全部是只读 SELECT，跨周或超过 24 小时标记 stale。
 */
import { getPackTables, normalizeBuildingQuery, resolveBuilding, type TermRow } from '../data/campusData';
import type { LocalSql } from '../study/studyStore';

export const EMPTY_ROOM_CACHE_TABLE = 'empty_room_cache';

export const EMPTY_ROOM_CACHE_DDL = `-- ---------- 预留：空教室只读缓存（planned，仅真实教务只读导入后写入） ----------
CREATE TABLE IF NOT EXISTS empty_room_cache (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  term           TEXT NOT NULL,
  week_no        INTEGER NOT NULL,
  weekday        INTEGER NOT NULL,
  period_start   INTEGER NOT NULL,
  period_end     INTEGER NOT NULL,
  campus         TEXT,
  room_prefix    TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  room_no        TEXT NOT NULL,
  fetched_at     TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'jwxt_readonly',
  UNIQUE (term, week_no, weekday, period_start, period_end, room_no)
);

CREATE INDEX IF NOT EXISTS idx_empty_room_cache_slice
  ON empty_room_cache (term, week_no, weekday, period_start, period_end, room_prefix);

CREATE INDEX IF NOT EXISTS idx_empty_room_cache_fetched
  ON empty_room_cache (fetched_at);`;

export interface EmptyRoomImportRow {
  term: string;
  week_no: number;
  weekday: number;
  period_start: number;
  period_end: number;
  campus?: string | null;
  room_prefix: string;
  canonical_name: string;
  room_no: string;
}

export interface QueryEmptyRoomsParams {
  term?: string;
  weekNo?: number;
  weekday: number;
  periodStart?: number;
  periodEnd?: number;
  building?: string;
  roomPrefix?: string;
  nowMs?: number;
}

export interface EmptyRoomCacheResult {
  status: 'ok' | 'empty' | 'not_imported';
  rooms: string[];
  fetchedAt: string | null;
  stale: boolean;
  reason?: 'unknown_building';
}

/** 允许的最大数据落差：新条数不足旧条数 20%（即骤降 >80%）时拒绝覆盖。 */
const MAX_DROP_RATIO = 0.2;
const MAX_STALE_MS = 24 * 60 * 60 * 1000;
const MS_PER_DAY = 86400000;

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

function officialBuildingPrefixes(): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of getPackTables().official.building_aliases) {
    const canonical = String(row.canonical_name ?? '').trim();
    const prefix = String(row.room_prefix ?? '').trim();
    if (canonical && prefix) map.set(canonical, prefix);
  }
  return map;
}

function parseTermStartDate(raw: string): number | null {
  const m = String(raw ?? '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}

function currentTermAndWeek(nowMs: number): { term: string; weekNo: number } {
  const terms = getPackTables().official.terms as TermRow[];
  const now = new Date(nowMs);
  const todayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let matched: TermRow | null = null;
  let matchedStartMs = -Infinity;
  for (const term of terms) {
    const startMs = parseTermStartDate(term.start_date);
    if (startMs !== null && startMs <= todayMs && startMs > matchedStartMs) {
      matched = term;
      matchedStartMs = startMs;
    }
  }
  if (!matched) {
    return { term: terms[terms.length - 1]?.term ?? '', weekNo: 1 };
  }
  const weekNo = Math.floor((todayMs - matchedStartMs) / MS_PER_DAY / 7) + 1;
  return { term: matched.term, weekNo: Math.max(1, weekNo) };
}

function validateRow(row: EmptyRoomImportRow, allowed: Map<string, string>): EmptyRoomImportRow {
  const term = String(row.term ?? '').trim();
  const weekNo = Number(row.week_no);
  const weekday = Number(row.weekday);
  const periodStart = Number(row.period_start);
  const periodEnd = Number(row.period_end);
  const roomPrefix = normalizeBuildingQuery(String(row.room_prefix ?? ''));
  const canonicalName = String(row.canonical_name ?? '').trim();
  const roomNo = String(row.room_no ?? '').trim();

  if (!term) throw new Error('空教室导入失败：缺少学期 term');
  if (!Number.isInteger(weekNo) || weekNo < 1) {
    throw new Error('空教室导入失败：week_no 必须是正整数');
  }
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
    throw new Error('空教室导入失败：weekday 必须在 1..7 之间');
  }
  if (
    !Number.isInteger(periodStart) ||
    !Number.isInteger(periodEnd) ||
    periodStart < 1 ||
    periodEnd > 12 ||
    periodStart > periodEnd
  ) {
    throw new Error('空教室导入失败：节次必须在 1..12 之间且起始不晚于结束');
  }
  if (allowed.get(canonicalName) !== roomPrefix) {
    throw new Error(`空教室导入失败：楼名「${canonicalName}」与前缀「${roomPrefix}」不在官方别名表中`);
  }
  if (!roomNo || normalizeBuildingQuery(roomNo)[0] !== roomPrefix) {
    throw new Error(`空教室导入失败：教室号「${roomNo}」首位与楼号前缀「${roomPrefix}」不一致`);
  }

  return {
    term,
    week_no: weekNo,
    weekday,
    period_start: periodStart,
    period_end: periodEnd,
    campus: row.campus == null ? null : String(row.campus).trim(),
    room_prefix: roomPrefix,
    canonical_name: canonicalName,
    room_no: roomNo,
  };
}

/**
 * 单事务原子替换同一 (term, week_no, weekday) 切片；返回实际写入条数。
 * 新条数较旧条数骤降超过 80% 时抛错拒绝覆盖，防止教务页面异常导致误删本地缓存。
 */
export function importEmptyRooms(
  db: LocalSql,
  rows: EmptyRoomImportRow[],
  fetchedAt: string,
  source = 'jwxt_readonly',
): number {
  const stamp = String(fetchedAt ?? '').trim();
  if (!stamp) throw new Error('空教室导入失败：缺少 fetched_at 时间戳');
  if (!Array.isArray(rows)) throw new Error('空教室导入失败：rows 必须是数组');

  const allowed = officialBuildingPrefixes();
  const groups = new Map<string, { term: string; week_no: number; weekday: number; rows: EmptyRoomImportRow[] }>();
  for (const raw of rows) {
    const row = validateRow(raw, allowed);
    const key = `${row.term}\u0000${row.week_no}\u0000${row.weekday}`;
    const group = groups.get(key) ?? { term: row.term, week_no: row.week_no, weekday: row.weekday, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }

  return withTx(db, () => {
    let written = 0;
    for (const group of groups.values()) {
      const seen = new Set<string>();
      const deduped = group.rows.filter((r) => {
        const k = `${r.period_start}\u0000${r.period_end}\u0000${r.room_no}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      const old = db.getFirstSync<{ c: number }>(
        `SELECT COUNT(*) AS c FROM ${EMPTY_ROOM_CACHE_TABLE} WHERE term = ? AND week_no = ? AND weekday = ?`,
        [group.term, group.week_no, group.weekday],
      );
      const oldCount = Number(old?.c ?? 0);
      if (oldCount > 0 && deduped.length < oldCount * MAX_DROP_RATIO) {
        throw new Error(
          `空教室导入拒绝覆盖：${group.term} 第${group.week_no}周 新条数 ${deduped.length} 较旧条数 ${oldCount} 骤降超过 80%`,
        );
      }

      db.runSync(
        `DELETE FROM ${EMPTY_ROOM_CACHE_TABLE} WHERE term = ? AND week_no = ? AND weekday = ?`,
        [group.term, group.week_no, group.weekday],
      );
      for (const r of deduped) {
        db.runSync(
          `INSERT INTO ${EMPTY_ROOM_CACHE_TABLE}
            (term, week_no, weekday, period_start, period_end, campus, room_prefix, canonical_name, room_no, fetched_at, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            r.term,
            r.week_no,
            r.weekday,
            r.period_start,
            r.period_end,
            r.campus ?? null,
            r.room_prefix,
            r.canonical_name,
            r.room_no,
            stamp,
            source,
          ],
        );
        written += 1;
      }
    }
    return written;
  });
}

/** 只读查询：按楼栋/前缀、星期与节次返回真实缓存名单，未导入与查无结果严格区分。 */
export function queryEmptyRooms(db: LocalSql, params: QueryEmptyRoomsParams): EmptyRoomCacheResult {
  const nowMs = params.nowMs ?? Date.now();
  const current = currentTermAndWeek(nowMs);
  const term = String(params.term ?? current.term).trim() || current.term;
  const weekNo = Number.isInteger(params.weekNo) ? Number(params.weekNo) : current.weekNo;
  const weekday = Number(params.weekday);
  const periodStart = Math.max(1, Math.min(12, Number(params.periodStart) || 1));
  const periodEnd = Math.max(periodStart, Math.min(12, Number(params.periodEnd) || 12));

  const slice = db.getFirstSync<{ c: number; fetched_at: string | null }>(
    `SELECT COUNT(*) AS c, MAX(fetched_at) AS fetched_at FROM ${EMPTY_ROOM_CACHE_TABLE}
     WHERE term = ? AND week_no = ? AND weekday = ?`,
    [term, weekNo, weekday],
  );
  const sliceCount = Number(slice?.c ?? 0);
  const fetchedAt = slice?.fetched_at ?? null;
  if (sliceCount === 0 || fetchedAt === null) {
    return { status: 'not_imported', rooms: [], fetchedAt: null, stale: false };
  }

  let canonicalName: string | null = null;
  let roomPrefix: string | null = null;
  if (params.building) {
    const resolved = resolveBuilding(params.building);
    if (!resolved) {
      return { status: 'empty', rooms: [], fetchedAt, stale: false, reason: 'unknown_building' };
    }
    canonicalName = resolved.canonicalName;
    roomPrefix = resolved.roomPrefix;
  }
  if (params.roomPrefix) {
    const normalized = normalizeBuildingQuery(String(params.roomPrefix));
    if (!/^\d$/.test(normalized) || (roomPrefix !== null && roomPrefix !== normalized)) {
      return { status: 'empty', rooms: [], fetchedAt, stale: false, reason: 'unknown_building' };
    }
    roomPrefix = normalized;
  }

  const clauses = [
    'term = ?',
    'week_no = ?',
    'weekday = ?',
    'period_start <= ?',
    'period_end >= ?',
  ];
  const values: Array<string | number | null> = [term, weekNo, weekday, periodEnd, periodStart];
  if (canonicalName !== null) {
    clauses.push('canonical_name = ?');
    values.push(canonicalName);
  }
  if (roomPrefix !== null) {
    clauses.push('room_prefix = ?');
    values.push(roomPrefix);
  }

  const rows = db.getAllSync<{ room_no: string }>(
    `SELECT DISTINCT room_no FROM ${EMPTY_ROOM_CACHE_TABLE}
     WHERE ${clauses.join(' AND ')} ORDER BY room_no`,
    values,
  );
  const rooms = rows.map((r) => String(r.room_no));

  const fetchedMs = Date.parse(fetchedAt);
  const stale =
    term !== current.term ||
    weekNo !== current.weekNo ||
    Number.isNaN(fetchedMs) ||
    nowMs - fetchedMs > MAX_STALE_MS;

  return { status: rooms.length > 0 ? 'ok' : 'empty', rooms, fetchedAt, stale };
}
