/**
 * 原生端（Android/iOS）红笔本地 SQLite 端口（仅在非 web 环境通过 require 加载 expo-sqlite）。
 * 打开 campus_local.db，幂等初始化受保护 27 表 + 红笔 5 表，包成 LocalSql 同步接口。
 */
import { initLocalSchema } from '../db/schema';
import { initStudySchema, type LocalSql } from './studyStore';

interface ExpoSqliteDb {
  execSync(sql: string): void;
  runSync(sql: string, ...params: unknown[]): { lastInsertRowId: number; changes: number };
  getAllSync(sql: string, ...params: unknown[]): unknown[];
  getFirstSync(sql: string, ...params: unknown[]): unknown;
}

export function openNativeStudyLocalSql(): LocalSql {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sqlite = require('expo-sqlite') as { openDatabaseSync: (name: string) => ExpoSqliteDb };
  const raw = sqlite.openDatabaseSync('campus_local.db');
  initLocalSchema((sql) => raw.execSync(sql));
  const local: LocalSql = {
    execSync: (sql) => raw.execSync(sql),
    runSync: (sql, params) => {
      const r = raw.runSync(sql, ...(params as unknown[]));
      return { lastInsertRowId: Number(r.lastInsertRowId ?? 0), changes: Number(r.changes ?? 0) };
    },
    getAllSync: (sql, params = []) => raw.getAllSync(sql, ...(params as unknown[])) as never,
    getFirstSync: (sql, params = []) =>
      (raw.getFirstSync(sql, ...(params as unknown[])) as never) ?? null,
  };
  initStudySchema(local);
  return local;
}
