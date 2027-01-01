import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import {
  ALL_LOCAL_TABLES,
  BASELINE_SQL,
  BASELINE_TABLES,
  LOCAL_SCHEMA_SQL,
  PERSONAL_FK_TABLES,
  initLocalSchema,
} from '../../src/db/schema';

// node:sqlite 是 Node 22 实验内置模块，vite 静态导入解析不识别（会剥掉 node: 前缀去找文件），
// 故用 createRequire 在运行时加载绕过打包器；自带最小结构类型，不依赖实验模块 typings。
type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { all(): unknown[] };
  close(): void;
};
const nodeRequire = createRequire(__filename);
const { DatabaseSync } = nodeRequire('node:sqlite') as {
  DatabaseSync: new (path: string) => SqliteDb;
};

const REPO_ROOT = path.resolve(__dirname, '../../..');
const PROTECTED_SCHEMA = path.join(REPO_ROOT, 'app', 'schema.sql');

/** 列出真实 SQLite 里建好的表（排除 sqlite_ 内部表与 doc_fts 的 fts5 影子表）。 */
function createdTables(db: SqliteDb): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  return rows.map((r) => r.name).filter((n) => !/^doc_fts_/.test(n));
}

describe('local schema (campus_local.db 28 表，含 1 张 planned 空教室缓存表)', () => {
  it('本地 17 张基线表与 app/schema.sql 严格相等', () => {
    const protectedSql = fs.readFileSync(PROTECTED_SCHEMA, 'utf8');
    // 打包资产必须与受保护源文件逐字节一致（一字不改）
    expect(BASELINE_SQL).toBe(protectedSql);

    const declared = [...protectedSql.matchAll(/CREATE (?:VIRTUAL )?TABLE IF NOT EXISTS (\w+)/g)].map(
      (m) => m[1]
    );
    expect(declared.length).toBe(17);
    expect(new Set(declared)).toEqual(new Set(BASELINE_TABLES));

    // 真跑 DDL：17 张基线表全部建出
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec(BASELINE_SQL);
      const created = createdTables(db);
      for (const t of BASELINE_TABLES) {
        expect(created, `基线表 ${t} 应被建出`).toContain(t);
      }
      expect(created.length).toBe(17);
    } finally {
      db.close();
    }
  });

  it('个人表全部带 student_id 外键', () => {
    const db = new DatabaseSync(':memory:');
    try {
      initLocalSchema((sql) => db.exec(sql));
      const created = createdTables(db);
      // 17 基线 + 10 新增 + 1 planned empty_room_cache = 28 张（排除 fts5 影子表）
      expect(new Set(created)).toEqual(new Set(ALL_LOCAL_TABLES));
      expect(created.length).toBe(28);
      expect(created).toContain('empty_room_cache');

      // 每张直接个人表都必须有 student_id → students(id) 外键（PRD §2.1/§2.2）
      for (const t of PERSONAL_FK_TABLES) {
        const fks = db.prepare(`PRAGMA foreign_key_list(${t})`).all() as Array<{
          table: string;
          from: string;
          to: string;
        }>;
        const toStudents = fks.filter((f) => f.table === 'students' && f.from === 'student_id');
        expect(toStudents.length, `${t} 必须带 student_id → students 外键`).toBeGreaterThanOrEqual(1);
      }
    } finally {
      db.close();
    }
  });
});