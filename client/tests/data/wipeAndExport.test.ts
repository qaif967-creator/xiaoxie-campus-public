import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_SCHEMA_SQL } from '../../src/db/schema';
import {
  WIPE_ASSERT_TABLES,
  wipePersonalData,
  type DbPort,
  type SecureStorePort,
} from '../../src/data/wipePersonalData';
import { EXPORT_KEYS, exportPersonalData, sharePersonalExport } from '../../src/data/exportPersonalData';
import { getPasswordFillOptin, setPasswordFillOptin } from '../../src/data/passwordOptin';

type SqliteDb = { exec(sql: string): void; prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown }; close(): void };
const nodeRequire = createRequire(__filename);
const { DatabaseSync } = nodeRequire('node:sqlite') as { DatabaseSync: new (p: string) => SqliteDb };

const TMP = 'D:\\Projects\\apps\\campus-agent-qa\\tmp_npm';
const cleanup: string[] = [];

function dbPort(db: SqliteDb): DbPort {
  return {
    exec: (sql) => db.exec(sql),
    all: <T>(sql: string, params: unknown[] = []) => db.prepare(sql).all(...params) as T[],
    run: (sql, params = []) => { db.prepare(sql).run(...params); },
  };
}

function fakeSecureStore(initial: Record<string, string> = {}): SecureStorePort & { dump: () => Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => { map.set(k, v); },
    deleteItemAsync: async (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map),
  };
}

function newDb(): { db: SqliteDb; file: string; port: DbPort } {
  const file = path.join(TMP, `wipe-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  cleanup.push(file);
  const db = new DatabaseSync(file);
  db.exec(LOCAL_SCHEMA_SQL);
  return { db, file, port: dbPort(db) };
}

function seed(port: DbPort, password: string): void {
  port.run(`INSERT INTO students(id, student_no, name, is_demo) VALUES (1, '2023107023', '廖某某', 0)`);
  port.run(`INSERT INTO courses(id, student_id, term, name, credits) VALUES (10, 1, '2026-2027-1', '高等数学', 4)`);
  port.run(`INSERT INTO grades(student_id, term, name, credits, score) VALUES (1, '2026-2027-1', '高等数学', 4, 88)`);
  port.run(`INSERT INTO student_facts(student_id, key, value) VALUES (1, 'official_gpa', ?)`, [password]);
  port.run(`INSERT INTO documents(title, source_url) VALUES ('公开制度', 'https://example.edu.cn/doc1')`);
  port.run(`INSERT INTO notices(title, source) VALUES ('云端通知', 'cloud_kb')`);
  port.run(`INSERT INTO notices(title, source) VALUES ('教务通知', 'jwxt_inner')`);
  port.run(`INSERT OR REPLACE INTO meta_kv(key, value) VALUES ('active_student_id', '1')`);
  port.run(`INSERT OR IGNORE INTO local_credentials_optin(id, enabled) VALUES (1, 1)`);
}

afterEach(() => {
  for (const f of cleanup.splice(0)) {
    try { fs.rmSync(f, { force: true }); fs.rmSync(`${f}-wal`, { force: true }); fs.rmSync(`${f}-shm`, { force: true }); } catch { /* ignore */ }
  }
});

describe('数据导出 / 一键清除 / 密码开关（AC-20）', () => {
  it('确认词非「清除」时禁用且正确后个人表清零保留公开缓存', async () => {
    const { db, port } = newDb();
    seed(port, 'SECRET');
    const ss = fakeSecureStore({ campus_jwxt_password: 'SECRET', campus_jwxt_student_no: '2023107023', campus_device_token: 'DEV_TOKEN' });
    const docsBefore = port.all<{ c: number }>(`SELECT COUNT(*) c FROM documents`)[0].c;

    // 错误确认词：拒绝，0 行被删
    const bad = await wipePersonalData(port, ss, { confirmText: '清理' });
    expect(bad.ok).toBe(false);
    expect(port.all<{ c: number }>(`SELECT COUNT(*) c FROM grades`)[0].c).toBe(1);
    expect(port.all<{ c: number }>(`SELECT COUNT(*) c FROM students`)[0].c).toBe(1);

    // 正确确认词：17 张个人表清零
    const res = await wipePersonalData(port, ss, { confirmText: '清除' });
    expect(res.ok).toBe(true);
    expect(WIPE_ASSERT_TABLES.length).toBe(17);
    for (const t of WIPE_ASSERT_TABLES) {
      expect(port.all<{ c: number }>(`SELECT COUNT(*) c FROM ${t}`)[0].c, `${t} 应清零`).toBe(0);
    }
    // 公开缓存默认保留
    expect(port.all<{ c: number }>(`SELECT COUNT(*) c FROM documents`)[0].c).toBe(docsBefore);
    expect(port.all<{ c: number }>(`SELECT COUNT(*) c FROM notices WHERE source='cloud_kb'`)[0].c).toBe(1);
    expect(port.all<{ c: number }>(`SELECT COUNT(*) c FROM notices WHERE source!='cloud_kb'`)[0].c).toBe(0);
    // 密码开关重置 0、密码安全区清空、device_token 默认保留
    expect(getPasswordFillOptin(port)).toBe(false);
    expect(ss.dump().campus_jwxt_password).toBeUndefined();
    expect(ss.dump().campus_device_token).toBe('DEV_TOKEN');
    expect(port.all(`SELECT value FROM meta_kv WHERE key='active_student_id'`)).toEqual([]);
    db.close();
  });

  it('SQLite VACUUM 后密码明文字节出现次数为 0', async () => {
    const password = 'SUPERSECRET_PW_1234567890';
    const { db, file, port } = newDb();
    seed(port, password);
    port.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    // 清除前文件里确有密码明文字节
    const before = fs.readFileSync(file);
    expect(before.includes(Buffer.from(password, 'utf8'))).toBe(true);

    const ss = fakeSecureStore({ campus_jwxt_password: password });
    const res = await wipePersonalData(port, ss, { confirmText: '清除' });
    expect(res.ok).toBe(true);
    db.close(); // 落盘后扫描二进制

    const after = fs.readFileSync(file);
    const needle = Buffer.from(password, 'utf8');
    let count = 0;
    let idx = after.indexOf(needle);
    while (idx >= 0) { count += 1; idx = after.indexOf(needle, idx + 1); }
    expect(count).toBe(0); // VACUUM 压缩后密码明文字节 0 次
  });

  it('导出 JSON 字段完整且取消分享删除临时文件', async () => {
    const { db, port } = newDb();
    seed(port, 'SECRET');

    const bundle = exportPersonalData(port, 1, '2026-12-28');
    expect(Object.keys(bundle).sort()).toEqual([...EXPORT_KEYS].sort());
    expect(EXPORT_KEYS.length).toBe(10);
    expect(bundle.format_version).toBe(1);
    expect(bundle.exported_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((bundle.student as { student_no: string }).student_no).toBe('2023107023');
    expect(bundle.grades.length).toBe(1);
    expect(bundle.courses.length).toBe(1);

    // 假文件系统 + 取消分享的假 Sharing
    const files = new Map<string, string>();
    const fsPort = {
      writeFile: async (uri: string, content: string) => { files.set(uri, content); },
      deleteAsync: async (uri: string) => { files.delete(uri); },
    };
    const sharingCancel = {
      isAvailableAsync: async () => true,
      shareAsync: async () => { throw new Error('user cancelled'); },
    };
    const uri = 'file:///tmp/campus-export-test.json';
    const outcome = await sharePersonalExport({ db: port, studentId: 1, today: '2026-12-28', fileUri: uri, fs: fsPort, sharing: sharingCancel });
    expect(outcome).toBe('cancelled');
    expect(files.has(uri)).toBe(false); // finally 已删临时文件

    // 完成分享同样删临时文件
    const sharingOk = { isAvailableAsync: async () => true, shareAsync: async () => { /* shared */ } };
    const outcome2 = await sharePersonalExport({ db: port, studentId: 1, today: '2026-12-28', fileUri: uri, fs: fsPort, sharing: sharingOk });
    expect(outcome2).toBe('shared');
    expect(files.has(uri)).toBe(false);

    // 密码开关：关闭即删（先删密码后翻开关）
    const ss = fakeSecureStore();
    await setPasswordFillOptin(port, ss, true);
    expect(getPasswordFillOptin(port)).toBe(true);
    await ss.setItemAsync('campus_jwxt_password', 'SECRET');
    await setPasswordFillOptin(port, ss, false);
    expect(getPasswordFillOptin(port)).toBe(false);
    expect(ss.dump().campus_jwxt_password).toBeUndefined();
    db.close();
  });
});