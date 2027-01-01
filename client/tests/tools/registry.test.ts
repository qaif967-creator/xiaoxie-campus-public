import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REGISTERED_TOOL_NAMES,
  TOOL_DEFINITIONS,
  TOOL_INPUT_SCHEMAS,
  TOOL_SOURCE_LAYER,
  isRegisteredToolName,
} from '../../src/tools/registry';
import { ReadonlySqlError, assertReadonlySelect, runReadonlySelect } from '../../src/tools/readonlyDb';

const MANIFEST_PATH = path.resolve(__dirname, '../../../docs/prd/00_manifest.json');

describe('tool registry & readonly executor', () => {
  it('9 个 tool_names 白名单集合与 manifest 完全相等', () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as {
      enums: { tool_names: string[] };
    };
    const manifestNames = manifest.enums.tool_names;

    expect(REGISTERED_TOOL_NAMES.length).toBe(9);
    expect(new Set(REGISTERED_TOOL_NAMES)).toEqual(new Set(manifestNames));
    // 顺序也必须一致（PRD §6.3 集合断言 + §6.1 第 6 条顺序）
    expect([...REGISTERED_TOOL_NAMES]).toEqual(manifestNames);

    // 每个输入 Schema 都是 object 且 additionalProperties:false（关键字闭集，R-24）
    for (const name of REGISTERED_TOOL_NAMES) {
      expect(TOOL_INPUT_SCHEMAS[name].type).toBe('object');
      expect(TOOL_INPUT_SCHEMAS[name].additionalProperties).toBe(false);
    }

    // TOOL_DEFINITIONS 长度 9、顺序一致、来源层映射固定
    expect(TOOL_DEFINITIONS.length).toBe(9);
    expect(TOOL_DEFINITIONS.map((d) => d.function.name)).toEqual(manifestNames);
    expect(TOOL_SOURCE_LAYER.search_local_kb).toBe('public_local_cache');
    expect(TOOL_SOURCE_LAYER.search_cloud_kb).toBe('public_cloud');
    expect(TOOL_SOURCE_LAYER.get_grades).toBe('personal_local');
    expect(isRegisteredToolName('get_grades')).toBe(true);
    expect(isRegisteredToolName('drop_table')).toBe(false);
  });

  it('只读执行器拒绝非 SELECT 语句', async () => {
    const rejected: string[] = [
      "INSERT INTO students (student_no) VALUES ('x')",
      "UPDATE grades SET score = 100 WHERE student_id = 1",
      'DELETE FROM grades WHERE student_id = 1',
      'DROP TABLE students',
      'CREATE TABLE evil (a INTEGER)',
      'ALTER TABLE grades ADD COLUMN x TEXT',
      'PRAGMA foreign_keys = OFF',
      "SELECT 1; DROP TABLE students",
      "SELECT 1; DELETE FROM grades WHERE student_id = 1",
      '   ; DELETE FROM grades',
      'WITH x AS (SELECT 1) SELECT * FROM x',
      '',
      '   ',
    ];
    for (const sql of rejected) {
      expect(() => assertReadonlySelect(sql), `应拒绝: ${sql}`).toThrow(ReadonlySqlError);
    }

    // 合法单条 SELECT 放行（含前导注释/空白/末尾分号）
    expect(assertReadonlySelect('SELECT * FROM grades WHERE student_id = ?')).toBe(
      'SELECT * FROM grades WHERE student_id = ?'
    );
    expect(assertReadonlySelect('  -- 注释\n  SELECT 1;  ')).toBe('SELECT 1');
    expect(assertReadonlySelect('/* block */ SELECT name FROM courses')).toBe(
      'SELECT name FROM courses'
    );

    // 执行包装：非法 SQL 绝不触达执行器
    let called = 0;
    const fakeQuery = async <T>(_sql: string, _params: unknown[]): Promise<T[]> => {
      called += 1;
      return [] as T[];
    };
    await expect(runReadonlySelect(fakeQuery, 'DELETE FROM grades')).rejects.toBeInstanceOf(
      ReadonlySqlError
    );
    expect(called).toBe(0);
  });
});