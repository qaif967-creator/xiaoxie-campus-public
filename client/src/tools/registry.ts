/**
 * 9 个只读工具白名单与输入 JSON Schema（T-006 / R-09、R-24，PRD 05 §6.1/§6.3/§6.4）。
 *
 * 名称集合与顺序与 docs/prd/00_manifest.json 的 enums.tool_names 完全相等；
 * 与 cloud/model_gateway.py 的 TOOL_DEFINITIONS 共用同一组名称与输入 Schema。
 * 所有输入 Schema 一律 additionalProperties:false（关键字闭集，R-24）。
 */

export const REGISTERED_TOOL_NAMES = [
  'get_timetable',
  'get_exams',
  'get_grades',
  'get_credits_progress',
  'get_graduation_check',
  'get_ddl_list',
  'get_jwxt_status',
  'search_local_kb',
  'search_cloud_kb',
] as const;

export type ToolName = (typeof REGISTERED_TOOL_NAMES)[number];

export type ToolSourceLayer = 'personal_local' | 'public_local_cache' | 'public_cloud';

/** 固定来源层映射：7 个个人工具=personal_local；search_local_kb=public_local_cache；search_cloud_kb=public_cloud。 */
export const TOOL_SOURCE_LAYER: Record<ToolName, ToolSourceLayer> = {
  get_timetable: 'personal_local',
  get_exams: 'personal_local',
  get_grades: 'personal_local',
  get_credits_progress: 'personal_local',
  get_graduation_check: 'personal_local',
  get_ddl_list: 'personal_local',
  get_jwxt_status: 'personal_local',
  search_local_kb: 'public_local_cache',
  search_cloud_kb: 'public_cloud',
};

const KB_INPUT_SCHEMA = {
  type: 'object',
  required: ['q'],
  additionalProperties: false,
  properties: {
    q: { type: 'string', minLength: 1, maxLength: 200, description: '制度检索关键词或短句，1..200 字' },
    limit: { type: 'integer', minimum: 1, maximum: 5, default: 5, description: '返回条数上限，工具层硬上限 5（RISK-18）' },
  },
} as const;

/** 9 个工具的输入 JSON Schema（PRD 05 §6.4 原样深拷贝）。 */
export const TOOL_INPUT_SCHEMAS: Record<ToolName, Record<string, unknown>> = {
  get_timetable: {
    type: 'object',
    additionalProperties: false,
    properties: {
      term: { type: ['string', 'null'], minLength: 1, maxLength: 20, description: '学期字符串如 2026-2027-1；省略或 null 时用 term_week 当前学期' },
      week: { type: 'integer', minimum: 1, maximum: 30, description: '教学周次；省略时用当前日期对应周次' },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: '可选日期 YYYY-MM-DD' },
      weekday: { type: 'integer', minimum: 1, maximum: 7, description: '可选星期过滤 1=周一..7=周日' },
      view: { type: 'string', enum: ['sessions', 'summary'], default: 'sessions' },
    },
  },
  get_exams: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit_days: { type: 'integer', minimum: 1, maximum: 365, default: 60, description: '只返回 days_left <= limit_days 的 upcoming 考试' },
      keyword: { type: 'string', minLength: 1, maxLength: 50, description: '课程名或考试类型子串过滤' },
    },
  },
  get_grades: {
    type: 'object',
    additionalProperties: false,
    properties: {
      term: { type: 'string', minLength: 1, maxLength: 20, description: '按学期精确筛选' },
      course_keyword: { type: 'string', minLength: 1, maxLength: 50, description: '课程名称子串筛选' },
      only_failed: { type: 'boolean', default: false, description: 'true 时 items 改用 failed_courses 的 6 键结构' },
    },
  },
  get_credits_progress: {
    type: 'object',
    additionalProperties: false,
    properties: {
      include_modules: { type: 'boolean', default: true, description: 'false 时 modules 返回 []' },
    },
  },
  get_graduation_check: {
    type: 'object',
    additionalProperties: false,
    properties: {
      include_plan_todos: { type: 'boolean', default: true },
      include_other_courses: { type: 'boolean', default: false },
    },
  },
  get_ddl_list: {
    type: 'object',
    additionalProperties: false,
    properties: {
      include_done: { type: 'boolean', default: false },
      level: { type: 'string', enum: ['overdue', 'urgent', 'soon', 'normal', 'done'], description: '可选紧急等级筛选' },
    },
  },
  get_jwxt_status: {
    type: 'object',
    additionalProperties: false,
    properties: {
      module_key: { type: 'string', enum: ['grades', 'xsxyqk', 'plan_courses', 'timetable', 'exams', 'warning', 'biz_status', 'notices'] },
      item_key: { type: 'string', enum: ['xkmd', 'yxkc_filter_result', 'textbook_detail', 'textbook_fee', 'xyyj', 'person_info', 'thesis_grade'], description: '只筛 biz_items' },
      include_biz_items: { type: 'boolean', default: true },
    },
  },
  search_local_kb: KB_INPUT_SCHEMA,
  search_cloud_kb: KB_INPUT_SCHEMA,
};

/** 工具中文说明（与云端 TOOL_DEFINITIONS description 同义）。 */
export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  get_timetable: '查询个人学期/周/日课表节次',
  get_exams: '查询个人近期考试安排与倒计时',
  get_grades: '查询个人成绩明细与 GPA 概览',
  get_credits_progress: '查询各模块已通过/在修/缺口学分进度概览',
  get_graduation_check: '查询完整毕业要求核对结果',
  get_ddl_list: '查询个人 DDL 待办列表与紧急程度分级',
  get_jwxt_status: '查询 8 个教务同步模块状态、数据新鲜度与 A 组业务只读状态摘要',
  search_local_kb: '检索手机本地已缓存公开制度知识库（断网可用）',
  search_cloud_kb: '检索云端最新公开制度知识库',
};

/** 发往上游模型的 tools 参数定义（长度恰好 9，顺序与 manifest 一致，PRD §6.1 第 6 条）。 */
export const TOOL_DEFINITIONS = REGISTERED_TOOL_NAMES.map((name) => ({
  type: 'function' as const,
  function: {
    name,
    description: TOOL_DESCRIPTIONS[name],
    parameters: TOOL_INPUT_SCHEMAS[name],
  },
}));

export function isRegisteredToolName(name: string): name is ToolName {
  return (REGISTERED_TOOL_NAMES as readonly string[]).includes(name);
}