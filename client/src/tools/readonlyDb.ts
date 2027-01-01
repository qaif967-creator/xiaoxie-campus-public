/**
 * 本地工具只读 SQL 包装器（T-006 / R-09，PRD 05 §6.1 第 3 条）。
 *
 * 所有本地工具数据库访问必须经 runReadonlySelect：
 *  ① 去除前导空白与 SQL 注释后断言首词为 SELECT（/^SELECT\b/i），拒绝多语句拼接（';' 后接非空语句）；
 *  ② 查个人表必须带 student_id = ? 且绑定当前 active_student_id（强隔离在 executor 层落实，T-013）。
 * 本模块只负责①的纯函数守卫与执行包装，绝不放行任何写操作/DDL/PRAGMA。
 */

export class ReadonlySqlError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ReadonlySqlError';
    this.code = code;
  }
}

/** 去除 SQL 注释（-- 行注释与 /* 块注释 *\/），保留字符串字面量原样。 */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  const n = sql.length;
  let inSingle = false;
  let inDouble = false;
  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingle) {
      out += ch;
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < n && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * 断言 SQL 为单条只读 SELECT，返回去注释/去首尾空白后的语句；非法即抛 ReadonlySqlError。
 * 规则（PRD §6.1 第 3 条①）：首词必须 SELECT；不允许 ';' 后再接任何非空语句（防多语句拼接）。
 */
export function assertReadonlySelect(sql: string): string {
  if (typeof sql !== 'string') {
    throw new ReadonlySqlError('not_select', '工具 SQL 必须为字符串');
  }
  const cleaned = stripSqlComments(sql).trim();
  if (!cleaned) {
    throw new ReadonlySqlError('not_select', '工具 SQL 为空');
  }
  if (!/^SELECT\b/i.test(cleaned)) {
    throw new ReadonlySqlError('not_select', '只读执行器仅允许 SELECT 查询，拒绝写操作/DDL/PRAGMA');
  }
  // 去掉末尾单个分号与空白后，若仍含分号说明存在多语句拼接 → 拒绝。
  const withoutTrailing = cleaned.replace(/;+\s*$/, '');
  if (withoutTrailing.includes(';')) {
    throw new ReadonlySqlError('multi_statement', '拒绝多语句拼接（检测到额外的分号分隔语句）');
  }
  return withoutTrailing.trim();
}

/** 异步查询执行器接口（运行时由 expo-sqlite getAllAsync 提供，测试可注入 node:sqlite 包装）。 */
export type QueryAll = <T>(sql: string, params: unknown[]) => Promise<T[]>;

/**
 * 只读 SELECT 执行包装：先过 assertReadonlySelect 守卫，再交给执行器。
 * 个人表 student_id 强隔离由调用方（executor）保证绑定 currentActiveStudentId()。
 */
export async function runReadonlySelect<T>(
  queryAll: QueryAll,
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const safeSql = assertReadonlySelect(sql);
  return queryAll<T>(safeSql, params);
}