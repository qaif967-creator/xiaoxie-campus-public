/**
 * 8 个教务同步模块解析器（T-007 / R-02、AC-02、AC-07，PRD 05 §6.6.3 / §6.5）。
 *
 * 输入是桥已提取的表格矩阵 tables: string[][][]（多表 × 行 × 列字符串，单元格空白已合并），
 * 以及 pre_text（页面正文摘要，xsxyqk 官方汇总用）。解析器是纯函数，不发网络、不读 Cookie。
 * 业务空表（无数据行）一律判 ok:true、empty:true——空态是正常成功，不算失败不算风控（AC-07）。
 */
import type { JwxtModuleKey } from './bridgeProtocol';
import { specOf, type ParserId } from './modulesSpecBuiltin';

export interface ParsedModule {
  module_key: JwxtModuleKey;
  parser_id: ParserId;
  ok: true;
  headers: string[];
  rows: string[][];
  records: Record<string, string>[];
  row_count: number;
  empty: boolean;
  pre_text: string;
}

/** 拆单表：首行为表头，其余为数据行（过滤全空行）。 */
function splitTable(table: string[][]): { headers: string[]; rows: string[][] } {
  if (!table || table.length === 0) return { headers: [], rows: [] };
  const headers = (table[0] ?? []).map((c) => c.trim());
  const rows = table
    .slice(1)
    .map((r) => r.map((c) => c.trim()))
    .filter((r) => r.some((c) => c !== ''));
  return { headers, rows };
}

function toRecords(headers: string[], rows: string[][]): Record<string, string>[] {
  return rows.map((r) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) rec[h] = r[i] ?? '';
    });
    return rec;
  });
}

/** 选取主业务表：第一张含数据行的表；若全空则取第一张（仅表头）以保留 headers。 */
function pickMainTable(tables: string[][][]): { headers: string[]; rows: string[][] } {
  if (!tables || tables.length === 0) return { headers: [], rows: [] };
  for (const t of tables) {
    const split = splitTable(t);
    if (split.rows.length > 0) return split;
  }
  return splitTable(tables[0]);
}

/**
 * 解析一个模块。tables 为空或仅表头 → 空态成功。xsxyqk 合并多分区明细表并透传 pre_text。
 * 任何结构未匹配都不抛异常、不判风控（风控由桥层 risk_hint/http_status 决定，解析器只管业务行）。
 */
export function parseModule(
  moduleKey: JwxtModuleKey,
  tables: string[][][],
  preText = ''
): ParsedModule {
  const spec = specOf(moduleKey);
  let headers: string[] = [];
  let rows: string[][] = [];

  if (spec.parser_id === 'xsxyqk_tables_and_summary') {
    // 8 分区明细表合并：逐表取数据行（各分区表头可能不同，统一按各自表头映射 records）
    const allRecords: Record<string, string>[] = [];
    for (const t of tables ?? []) {
      const split = splitTable(t);
      if (split.headers.length && headers.length === 0) headers = split.headers;
      rows.push(...split.rows);
      allRecords.push(...toRecords(split.headers, split.rows));
    }
    return {
      module_key: moduleKey, parser_id: spec.parser_id, ok: true,
      headers, rows, records: allRecords, row_count: rows.length,
      empty: rows.length === 0, pre_text: preText.slice(0, 3000),
    };
  }

  const main = pickMainTable(tables ?? []);
  headers = main.headers;
  rows = main.rows;
  return {
    module_key: moduleKey, parser_id: spec.parser_id, ok: true,
    headers, rows, records: toRecords(headers, rows), row_count: rows.length,
    empty: rows.length === 0, pre_text: preText.slice(0, 3000),
  };
}

/** 8 个 module_key 逐一解析（调度器串行调用，单模块独立事务）。 */
export function parseAllModules(
  inputs: Array<{ module_key: JwxtModuleKey; tables: string[][][]; pre_text?: string }>
): ParsedModule[] {
  return inputs.map((i) => parseModule(i.module_key, i.tables, i.pre_text ?? ''));
}