/**
 * T-031 课表与空教室最小可落地版本单元测试：
 * 楼名只认官方别名、教室号首位=楼号、不臆测不伪造；空教室缓存为纯注入 LocalSql 的只读防骤降实现。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { EMPTY_ROOM_CACHE_DDL, importEmptyRooms, queryEmptyRooms, type EmptyRoomImportRow } from '../../src/jwxt/emptyRoomCache';
import {
  getEmptyRoomImportStatus,
  getEmptyRooms,
  getSessionsForWeekday,
  getTodayOverview,
  getWeekTimetable,
  resolveBuilding,
} from '../../src/data/campusData';
import { answerLocal } from '../../src/assistant/localAnswer';
import type { LocalSql } from '../../src/study/studyStore';

type RawStmt = {
  run(...args: unknown[]): { lastInsertRowid?: number | bigint; changes?: number | bigint };
  all(...args: unknown[]): unknown[];
  get(...args: unknown[]): unknown;
};
type RawDb = { exec(sql: string): void; prepare(sql: string): RawStmt };
const nodeRequire = createRequire(__filename);
const { DatabaseSync } = nodeRequire('node:sqlite') as { DatabaseSync: new (p: string) => RawDb };

const TERM = '2026-2027-1';
const WEEK = 18;
const FETCHED_AT = '2026-12-29T08:00:00';
const NOW_MS = new Date(2026, 11, 29, 10, 0, 0).getTime();

function makeDb(): LocalSql {
  const raw = new DatabaseSync(':memory:');
  raw.exec(EMPTY_ROOM_CACHE_DDL);
  return {
    execSync: (sql) => raw.exec(sql),
    runSync: (sql, params) => {
      const r = raw.prepare(sql).run(...(params as unknown[]));
      return { lastInsertRowId: Number(r.lastInsertRowid ?? 0), changes: Number(r.changes ?? 0) };
    },
    getAllSync: (sql, params = []) => raw.prepare(sql).all(...(params as unknown[])) as never,
    getFirstSync: (sql, params = []) =>
      (raw.prepare(sql).get(...(params as unknown[])) as never) ?? null,
  };
}

function row(roomNo: string, over: Partial<EmptyRoomImportRow> = {}): EmptyRoomImportRow {
  const prefix = roomNo[0];
  const canonical = prefix === '3' ? '毓秀楼' : prefix === '4' ? '四教' : '一教';
  return {
    term: TERM,
    week_no: WEEK,
    weekday: 3,
    period_start: 3,
    period_end: 4,
    campus: '两江校区',
    room_prefix: prefix,
    canonical_name: canonical,
    room_no: roomNo,
    ...over,
  };
}

describe('T-031 楼名归一、今日课表与空教室只读缓存', () => {
  it('三教/３教/毓秀楼均解析为毓秀楼且 prefix=3；未知楼栋返回 null 且无房号', () => {
    for (const input of ['三教', '３教', ' 毓秀楼 ', '３号楼']) {
      expect(resolveBuilding(input)).toMatchObject({ canonicalName: '毓秀楼', roomPrefix: '3' });
    }
    expect(resolveBuilding('七教')).toBeNull();
    expect(resolveBuilding(' Existence')).toBeNull();

    const notImported = getEmptyRooms({ building: '３教', weekday: 3 });
    expect(notImported).toMatchObject({
      ok: true,
      building: '毓秀楼',
      roomPrefix: '3',
      status: 'not_imported',
      rooms: [],
      lastImportAt: null,
    });
    const unknown = getEmptyRooms({ building: '七教', weekday: 3 });
    expect(unknown).toMatchObject({ ok: false, reason: 'unknown_building', rooms: [] });
    expect(getEmptyRoomImportStatus()).toEqual({ imported: false, lastImportAt: null });
  });

  it('本周课表按星期/节次返回真实 3424/3319/3120，今日页只取当天', () => {
    expect(getWeekTimetable().length).toBe(3);

    const wed = getSessionsForWeekday(3);
    expect(wed.map((s) => s.room)).toEqual(['3424', '3319']);
    expect(wed.map((s) => s.periodText)).toEqual(['3-4节', '6-7节']);
    expect(wed.map((s) => s.name)).toEqual([
      '形势与政策（含安全教育）（7）',
      '金融工程学',
    ]);

    const thu = getSessionsForWeekday(4);
    expect(thu.map((s) => s.room)).toEqual(['3120']);
    expect(thu[0].periodText).toBe('1-2节');

    expect(getSessionsForWeekday(2)).toEqual([]);
    expect(getTodayOverview('2026-12-29')).toMatchObject({
      weekday: 2,
      hasClass: false,
      heroTitle: '今天没有课',
      sessions: [],
    });
    // 按真实周次过滤：2026-10-21 第 8 周（6-9周+6-17周），2026-12-23 第 17 周（仅6-17周），2026-12-30 第 18 周（均结课）
    expect(getTodayOverview('2026-10-21').sessions.map((s) => s.room)).toEqual(['3424', '3319']);
    expect(getTodayOverview('2026-12-23').sessions.map((s) => s.room)).toEqual(['3319']);
    expect(getTodayOverview('2026-12-30').sessions).toEqual([]);
  });

  it('emptyRoomCache 导入合法行后只返回匹配 prefix 的真实房号，4101 不串楼', () => {
    const db = makeDb();
    const rows = [row('3424'), row('3319'), row('4101')];
    expect(importEmptyRooms(db, rows, FETCHED_AT)).toBe(3);

    const res = queryEmptyRooms(db, {
      term: TERM,
      weekNo: WEEK,
      weekday: 3,
      periodStart: 3,
      periodEnd: 4,
      building: '三教',
      nowMs: NOW_MS,
    });
    expect(res.status).toBe('ok');
    expect(res.rooms).toEqual(['3319', '3424']);
    expect(res.rooms).not.toContain('4101');
    expect(res.fetchedAt).toBe(FETCHED_AT);
    expect(res.stale).toBe(false);

    expect(
      queryEmptyRooms(db, {
        term: TERM,
        weekNo: WEEK,
        weekday: 3,
        roomPrefix: '4',
        nowMs: NOW_MS,
      }).rooms,
    ).toEqual(['4101']);
  });

  it('未导入与查询空结果严格区分；跨周或超过 24h 标 stale', () => {
    const db = makeDb();
    const before = queryEmptyRooms(db, {
      term: TERM,
      weekNo: WEEK,
      weekday: 3,
      building: '三教',
      nowMs: NOW_MS,
    });
    expect(before).toMatchObject({ status: 'not_imported', rooms: [], fetchedAt: null, stale: false });

    expect(importEmptyRooms(db, [row('3424')], FETCHED_AT)).toBe(1);
    const noMatch = queryEmptyRooms(db, {
      term: TERM,
      weekNo: WEEK,
      weekday: 3,
      periodStart: 1,
      periodEnd: 2,
      building: '三教',
      nowMs: NOW_MS,
    });
    expect(noMatch.status).toBe('empty');
    expect(noMatch.rooms).toEqual([]);
    expect(noMatch.fetchedAt).toBe(FETCHED_AT);

    const tooOld = queryEmptyRooms(db, {
      term: TERM,
      weekNo: WEEK,
      weekday: 3,
      building: '三教',
      nowMs: NOW_MS + 25 * 3600 * 1000,
    });
    expect(tooOld.stale).toBe(true);

    importEmptyRooms(db, [row('3319', { week_no: WEEK - 1 })], FETCHED_AT);
    const lastWeek = queryEmptyRooms(db, {
      term: TERM,
      weekNo: WEEK - 1,
      weekday: 3,
      building: '三教',
      nowMs: NOW_MS,
    });
    expect(lastWeek.stale).toBe(true);
    expect(lastWeek.rooms).toEqual(['3319']);
  });

  it('骤降超过 80%、房号首位不匹配、未知楼名与越界节次均拒绝覆盖', () => {
    const db = makeDb();
    const ten = Array.from({ length: 10 }, (_, i) => row(`3${String(101 + i)}`));
    expect(importEmptyRooms(db, ten, FETCHED_AT)).toBe(10);

    expect(() => importEmptyRooms(db, [row('3101')], '2026-12-29T09:00:00')).toThrow(/骤降超过 80%/);
    expect(
      queryEmptyRooms(db, { term: TERM, weekNo: WEEK, weekday: 3, building: '三教', nowMs: NOW_MS })
        .rooms.length,
    ).toBe(10);

    expect(() => importEmptyRooms(db, [row('4101', { room_prefix: '3', canonical_name: '毓秀楼' })], FETCHED_AT)).toThrow(/首位/);
    expect(() => importEmptyRooms(db, [row('9101')], FETCHED_AT)).toThrow(/不在官方别名表/);
    expect(() => importEmptyRooms(db, [row('3101', { period_start: 13, period_end: 13 })], FETCHED_AT)).toThrow(/节次/);
    expect(
      queryEmptyRooms(db, { term: TERM, weekNo: WEEK, weekday: 3, building: '三教', nowMs: NOW_MS })
        .rooms.length,
    ).toBe(10);
  });

  it('助手空教室触发词放宽且 301-305 / 3-4点 不误判为节次，文案零虚构房号', () => {
    for (const q of [
      '三教有哪些空教室',
      '三教有哪些空闲教室',
      '三教有哪些没课的教室',
      '今天三教有哪些自习教室',
    ]) {
      const ans = answerLocal(q, '2026-12-29');
      expect(ans.handled).toBe(true);
      expect(ans.card?.type).toBe('empty_room');
      if (ans.card?.type === 'empty_room') {
        expect(ans.card.building).toBe('毓秀楼');
        expect(ans.card.status).toBe('not_imported');
        expect(ans.card.rooms).toEqual([]);
        expect(ans.card.lastImportAt).toBeNull();
      }
      expect(ans.text).toContain('毓秀楼（三教）');
      expect(ans.text).toContain('本机尚未导入教务空教室数据');
      expect(ans.text).toContain('需先登录教务并完成同步后才能查询');
      expect(ans.text).toContain('暂时无法提供教室名单');
      expect(ans.text).not.toMatch(/3[0-9]{3}|3101|3202|3424/);
    }

    const range = answerLocal('今天三教第3-4节空教室', '2026-12-29');
    expect(range.card?.type === 'empty_room' && range.card.periodText).toBe('3-4节');

    for (const q of ['今天三教301-305空教室', '今天三教3-4点空教室']) {
      const ans = answerLocal(q, '2026-12-29');
      expect(ans.card?.type === 'empty_room' && ans.card.periodText).toBe('全天（1-12节）');
    }

    const unknownBuilding = answerLocal('今天有哪些空教室', '2026-12-29');
    expect(unknownBuilding.text).toContain('暂未识别教学楼名称');
    expect(unknownBuilding.card).toBeUndefined();
  });
});
