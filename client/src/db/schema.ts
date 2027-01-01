/**
 * 手机本地 campus_local.db 结构契约（T-006 / R-03、R-09，PRD 05 §1.3/§2）。
 *
 * 17 张基线表直接执行受保护文件 app/schema.sql 原文（baseline_schema.sql 为其逐字节副本，
 * 一字不改）；10 张本地新增表 DDL 来自 PRD 05 §2.2（local_extra_schema.sql），另追加 1 张 planned 空教室只读缓存表。
 * 个人学业表与本地状态表只存在于手机，按 student_id 隔离，永不上云；不调用 app/seeding.py 演示种子。
 */
import { BASELINE_SQL, EXTRA_SQL } from './schemaSqlText';

export { BASELINE_SQL, EXTRA_SQL };

/** 17 张基线表（与 app/schema.sql 的 CREATE TABLE 顺序一致，含 doc_fts 虚表）。 */
export const BASELINE_TABLES = [
  'students',
  'sources',
  'sync_logs',
  'terms',
  'courses',
  'sessions',
  'grades',
  'grad_requirements',
  'plan_courses',
  'student_facts',
  'exams',
  'ddl_items',
  'documents',
  'doc_chunks',
  'doc_fts',
  'notices',
  'campus_services',
] as const;

/** 10 张本地新增表（PRD 05 §2.2，按外键依赖顺序）。 */
export const EXTRA_TABLES = [
  'meta_kv',
  'jwxt_module_status',
  'sync_diff_events',
  'personal_todo_status',
  'local_credentials_optin',
  'biz_status_items',
  'time_windows',
  'calendar_events',
  'chat_conversations',
  'chat_messages',
] as const;

/** 1 张预留的 planned 只读空教室缓存表（无真实教务导入前为空） */
export const PLANNED_EXTRA_TABLES = ['empty_room_cache'] as const;

/** 全部 28 张本地表（17 基线 + 10 本地新增 + 1 planned 空教室缓存）。 */
export const ALL_LOCAL_TABLES = [
  ...BASELINE_TABLES,
  ...EXTRA_TABLES,
  ...PLANNED_EXTRA_TABLES,
] as const;

/**
 * 直接以 student_id 外键关联 students(id) 的个人表（PRD §2.1/§2.2 字段表声明 REFERENCES students）。
 * 说明：students 为根表；sessions 经 course_id 关联 courses；sync_logs 为追加日志（带 student_id 但
 * 受保护 schema 未加 FK）；grad_requirements 按年级+专业共享；chat_messages 经 conversation_id 关联。
 * 这些表不属于「直接 student_id 外键」集合，故不在此列。
 */
export const PERSONAL_FK_TABLES = [
  'sources',
  'courses',
  'grades',
  'plan_courses',
  'student_facts',
  'exams',
  'ddl_items',
  'jwxt_module_status',
  'sync_diff_events',
  'personal_todo_status',
  'biz_status_items',
  'chat_conversations',
] as const;

/**
 * 一键清除个人数据须清空的 17 张表（PRD 05 §4.4 清除后精确验收不变量，line 1004）。
 * 供 T-015 数据导出/清除使用；公开缓存表（documents/doc_chunks/doc_fts/campus_services/notices 等）默认保留。
 */
export const PERSONAL_WIPE_TABLES = [
  'students',
  'sources',
  'sync_logs',
  'sessions',
  'courses',
  'grades',
  'plan_courses',
  'student_facts',
  'exams',
  'ddl_items',
  'grad_requirements',
  'personal_todo_status',
  'jwxt_module_status',
  'sync_diff_events',
  'biz_status_items',
  'chat_messages',
  'chat_conversations',
] as const;

/** 启动幂等建表用的完整 SQL（先 17 基线表，后 10 新增表，满足外键依赖）。 */
export const LOCAL_SCHEMA_SQL = `${BASELINE_SQL}\n${EXTRA_SQL}`;

/** 8 个教务同步模块键（固定顺序，PRD 05 §6.4.7）。 */
export const JWXT_MODULE_KEYS = [
  'grades',
  'xsxyqk',
  'plan_courses',
  'timetable',
  'exams',
  'warning',
  'biz_status',
  'notices',
] as const;

/**
 * 在给定同步执行器上幂等初始化本地 28 表（含 planned empty_room_cache，运行时传 expo-sqlite 的 execSync 包装，
 * 测试传 node:sqlite DatabaseSync.exec）。先开外键再建表。
 */
export function initLocalSchema(exec: (sql: string) => void): void {
  exec('PRAGMA foreign_keys = ON;');
  exec(BASELINE_SQL);
  exec(EXTRA_SQL);
}