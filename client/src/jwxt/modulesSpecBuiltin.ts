/**
 * 客户端内置 8 模块采集基线（T-007 / R-02，PRD 05 §6.6.3 速查表 A 部分）。
 *
 * query_path 恒等于 '/jwglxt' + entry_path；parser_id 属 6 值闭集；mode 恒 query_readonly。
 * 同名菜单按 (gnmkdm, entry_path) 双键定位，绝不只按 menu_name（避开误配陷阱 N253520）。
 * 完整 A 组 7 子项 / B 组 8 人工入口在 T-014/T-016 扩展，本基线只含 8 个同步模块行。
 */
import type { JwxtModuleKey } from './bridgeProtocol';

export const PARSER_IDS = [
  'grades_table', 'xsxyqk_tables_and_summary', 'timetable_grid_or_list',
  'exams_table', 'simple_table', 'notice_list',
] as const;
export type ParserId = (typeof PARSER_IDS)[number];

export interface ModuleSpec {
  module_key: JwxtModuleKey;
  gnmkdm: string;
  menu_name: string;
  entry_path: string;
  query_method: 'GET' | 'POST';
  parser_id: ParserId;
  expect_min_tables: number;
  mode: 'query_readonly';
}

export const BUILTIN_MODULES_SPEC: readonly ModuleSpec[] = [
  { module_key: 'grades', gnmkdm: 'N305005', menu_name: '学生成绩查询', entry_path: '/cjcx/cjcx_cxDgXscj.html', query_method: 'POST', parser_id: 'grades_table', expect_min_tables: 1, mode: 'query_readonly' },
  { module_key: 'xsxyqk', gnmkdm: 'N105515', menu_name: '学生学业情况查询', entry_path: '/xsxy/xsxyqk_cxXsxyqkIndex.html', query_method: 'GET', parser_id: 'xsxyqk_tables_and_summary', expect_min_tables: 1, mode: 'query_readonly' },
  { module_key: 'plan_courses', gnmkdm: 'N153540', menu_name: '教学执行计划查看', entry_path: '/jxzxjhgl/jxzxjhck_cxJxzxjhckIndex.html', query_method: 'GET', parser_id: 'simple_table', expect_min_tables: 0, mode: 'query_readonly' },
  { module_key: 'timetable', gnmkdm: 'N253508', menu_name: '个人课表查询', entry_path: '/kbcx/xskbcx_cxXskbcxIndex.html', query_method: 'POST', parser_id: 'timetable_grid_or_list', expect_min_tables: 0, mode: 'query_readonly' },
  { module_key: 'exams', gnmkdm: 'N358105', menu_name: '考试信息查询', entry_path: '/kwgl/kscx_cxXsksxxIndex.html', query_method: 'POST', parser_id: 'exams_table', expect_min_tables: 1, mode: 'query_readonly' },
  { module_key: 'warning', gnmkdm: 'N305516', menu_name: '学业预警处理查询', entry_path: '/xyyjjk/xyyjclcx_cxXyyjclcxxsIndex.html', query_method: 'POST', parser_id: 'simple_table', expect_min_tables: 0, mode: 'query_readonly' },
  { module_key: 'biz_status', gnmkdm: 'N100801', menu_name: '学籍及扩展业务状态（A组只读集合）', entry_path: '/xsxxxggl/xsgrxxwh_cxXsgrxx.html', query_method: 'GET', parser_id: 'simple_table', expect_min_tables: 0, mode: 'query_readonly' },
  { module_key: 'notices', gnmkdm: '', menu_name: '教务系统内通知列表', entry_path: '/xtgl/login_slogin.html', query_method: 'GET', parser_id: 'notice_list', expect_min_tables: 0, mode: 'query_readonly' },
];

export function queryPathOf(spec: ModuleSpec): string {
  return `/jwglxt${spec.entry_path}`;
}

export function specOf(moduleKey: JwxtModuleKey): ModuleSpec {
  const found = BUILTIN_MODULES_SPEC.find((s) => s.module_key === moduleKey);
  if (!found) throw new Error(`未知 module_key: ${moduleKey}`);
  return found;
}

export interface MenuItem {
  gnmkdm: string;
  menu_name: string;
  entry_path: string;
}

/**
 * 同名菜单双键定位：必须 gnmkdm 与 entry_path 同时匹配才命中（PRD §6.6.3 避开 N253520 误配陷阱）。
 * 仅 menu_name 相同不构成命中；gnmkdm 相同但 path 不同也不命中。
 */
export function locateMenu(items: readonly MenuItem[], gnmkdm: string, entryPath: string): MenuItem | null {
  return items.find((it) => it.gnmkdm === gnmkdm && it.entry_path === entryPath) ?? null;
}