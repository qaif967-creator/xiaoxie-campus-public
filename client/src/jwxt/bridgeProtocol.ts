/**
 * 教务常驻桥协议契约（T-007 / R-02、AC-02，PRD 05 §6.7.1/§6.7.2）。
 *
 * 顶层响应精确 8 键、data 精确 12 键、指令顶层 5 键（additionalProperties:false）。
 * 密码框只判「是否存在 input[type=password]」，绝不读取其 value、绝不读 document.cookie。
 * 本模块是纯函数契约层（RN 与注入脚本共用），不发起网络、不触碰 Cookie。
 */

export const BRIDGE_RESPONSE_KEYS = [
  'data', 'error_code', 'fetched_at', 'http_status', 'module_key', 'ok', 'request_id', 'type',
] as const;

export const BRIDGE_DATA_KEYS = [
  'final_url', 'risk_hint', 'error_message', 'reason_code', 'is_password_form', 'has_slider',
  'is_short_script', 'has_menu_anchor', 'tables', 'pre_text', 'json_text', 'form_defaults',
] as const;

export const BRIDGE_CMD_KEYS = ['type', 'action', 'request_id', 'module_key', 'payload'] as const;

export const BRIDGE_PAYLOAD_KEYS = [
  'url_path', 'method', 'query_params', 'body', 'timeout_ms', 'gnmkdm', 'item_key',
] as const;

export const JWXT_MODULE_KEYS = [
  'grades', 'xsxyqk', 'plan_courses', 'timetable', 'exams', 'warning', 'biz_status', 'notices',
] as const;
export type JwxtModuleKey = (typeof JWXT_MODULE_KEYS)[number];

export const BRIDGE_ACTIONS = ['fetch_query', 'precheck_session', 'read_current_dom_tables'] as const;
export type BridgeAction = (typeof BRIDGE_ACTIONS)[number];

export const BRIDGE_RESPONSE_TYPES = ['jwxt_fetch_result', 'jwxt_probe_result', 'jwxt_dom_result'] as const;
export type BridgeResponseType = (typeof BRIDGE_RESPONSE_TYPES)[number];

export const RISK_HINTS = ['', 'ruishu_412', 'http_403_429', 'slider', 'password_form', 'offsite_redirect'] as const;
export type RiskHint = (typeof RISK_HINTS)[number];

export const BIZ_ITEM_KEYS = [
  'xkmd', 'yxkc_filter_result', 'textbook_detail', 'textbook_fee', 'xyyj', 'person_info', 'thesis_grade',
] as const;

export const ORIGIN_WHITELIST = ['https://njwxt.swupl.edu.cn', 'https://dc.swupl.edu.cn'] as const;
export const NJWXT_HOST = 'njwxt.swupl.edu.cn';
export const BRIDGE_ANCHOR_URL = 'https://njwxt.swupl.edu.cn/jwglxt/xtgl/login_slogin.html';
export const PRECHECK_PATH = '/jwglxt/xtgl/index_initMenu.html';

export interface FormDefaults { xnm: string; xqm: string }

export interface BridgeData {
  final_url: string;
  risk_hint: RiskHint;
  error_message: string;
  reason_code: string;
  is_password_form: boolean;
  has_slider: boolean;
  is_short_script: boolean;
  has_menu_anchor: boolean;
  tables: string[][][];
  pre_text: string;
  json_text: string;
  form_defaults: FormDefaults;
}

export interface BridgeResponse {
  type: BridgeResponseType;
  request_id: string;
  module_key: JwxtModuleKey;
  ok: boolean;
  http_status: number;
  data: BridgeData;
  error_code: string | null;
  fetched_at: string;
}

export function defaultBridgeData(): BridgeData {
  return {
    final_url: '',
    risk_hint: '',
    error_message: '',
    reason_code: '',
    is_password_form: false,
    has_slider: false,
    is_short_script: false,
    has_menu_anchor: false,
    tables: [],
    pre_text: '',
    json_text: '',
    form_defaults: { xnm: '', xqm: '' },
  };
}

/** 组装响应：强制顶层恰好 8 键、data 恰好 12 键（多余键丢弃、缺失键补默认，null 键也保留）。 */
export function buildBridgeResponse(input: {
  type: BridgeResponseType;
  request_id: string;
  module_key: JwxtModuleKey;
  ok: boolean;
  http_status: number;
  error_code: string | null;
  fetched_at: string;
  data?: Partial<BridgeData>;
}): BridgeResponse {
  const data: BridgeData = { ...defaultBridgeData(), ...(input.data ?? {}) };
  // 只保留 12 个固定键，杜绝夹带（如密码值、Cookie）
  const cleanData = Object.fromEntries(BRIDGE_DATA_KEYS.map((k) => [k, data[k]])) as unknown as BridgeData;
  cleanData.form_defaults = {
    xnm: String(data.form_defaults?.xnm ?? ''),
    xqm: String(data.form_defaults?.xqm ?? ''),
  };
  return {
    type: input.type,
    request_id: input.request_id,
    module_key: input.module_key,
    ok: input.ok,
    http_status: input.http_status,
    data: cleanData,
    error_code: input.error_code,
    fetched_at: input.fetched_at,
  };
}

export type CommandValidation =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; code: string; message: string };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 指令 Schema 校验（顶层 5 键 + payload 7 键闭集 + action 专属规则，先于执行）。 */
export function validateBridgeCommand(cmd: unknown): CommandValidation {
  if (!isPlainObject(cmd)) return { ok: false, code: 'invalid_params', message: '指令必须为对象' };
  const extra = Object.keys(cmd).filter((k) => !(BRIDGE_CMD_KEYS as readonly string[]).includes(k));
  if (extra.length) return { ok: false, code: 'invalid_params', message: `指令含未声明键 ${extra.join(',')}` };
  for (const k of BRIDGE_CMD_KEYS) {
    if (!(k in cmd)) return { ok: false, code: 'invalid_params', message: `指令缺少键 ${k}` };
  }
  if (cmd.type !== 'jwxt_command') return { ok: false, code: 'invalid_params', message: 'type 必须为 jwxt_command' };
  if (!(BRIDGE_ACTIONS as readonly string[]).includes(cmd.action as string)) {
    return { ok: false, code: 'invalid_params', message: 'action 非法' };
  }
  if (typeof cmd.request_id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(cmd.request_id)) {
    return { ok: false, code: 'invalid_params', message: 'request_id 非法' };
  }
  if (!(JWXT_MODULE_KEYS as readonly string[]).includes(cmd.module_key as string)) {
    return { ok: false, code: 'invalid_params', message: 'module_key 非法' };
  }
  const payload = cmd.payload;
  if (!isPlainObject(payload)) return { ok: false, code: 'invalid_params', message: 'payload 必须为对象' };
  const pExtra = Object.keys(payload).filter((k) => !(BRIDGE_PAYLOAD_KEYS as readonly string[]).includes(k));
  if (pExtra.length) return { ok: false, code: 'invalid_params', message: `payload 含未声明键 ${pExtra.join(',')}` };
  for (const k of ['url_path', 'method', 'query_params', 'body', 'timeout_ms', 'gnmkdm']) {
    if (!(k in payload)) return { ok: false, code: 'invalid_params', message: `payload 缺少键 ${k}` };
  }
  if (typeof payload.url_path !== 'string' || payload.url_path.length > 230) {
    return { ok: false, code: 'invalid_params', message: 'url_path 非法' };
  }
  if (payload.method !== 'GET' && payload.method !== 'POST') {
    return { ok: false, code: 'invalid_params', message: 'method 必须 GET/POST' };
  }
  if (!isPlainObject(payload.query_params)) return { ok: false, code: 'invalid_params', message: 'query_params 必须为对象' };
  if (payload.body !== null && typeof payload.body !== 'string') {
    return { ok: false, code: 'invalid_params', message: 'body 必须为字符串或 null' };
  }
  if (typeof payload.body === 'string' && payload.body.length > 4000) {
    return { ok: false, code: 'invalid_params', message: 'body 超长' };
  }
  if (typeof payload.timeout_ms !== 'number' || !Number.isInteger(payload.timeout_ms) || payload.timeout_ms < 1000 || payload.timeout_ms > 90000) {
    return { ok: false, code: 'invalid_params', message: 'timeout_ms 必须 1000..90000 整数' };
  }
  if (typeof payload.gnmkdm !== 'string' || payload.gnmkdm.length > 21) {
    return { ok: false, code: 'invalid_params', message: 'gnmkdm 非法' };
  }
  // item_key 仅 biz_status 允许
  if ('item_key' in payload) {
    if (cmd.module_key !== 'biz_status') {
      return { ok: false, code: 'invalid_params', message: '非 biz_status 禁止传 item_key' };
    }
    if (!(BIZ_ITEM_KEYS as readonly string[]).includes(payload.item_key as string)) {
      return { ok: false, code: 'invalid_params', message: 'item_key 非法' };
    }
  }
  // GET 时 body 必须 null
  if (payload.method === 'GET' && payload.body !== null) {
    return { ok: false, code: 'invalid_params', message: 'GET 时 body 必须为 null' };
  }
  return { ok: true, value: cmd };
}

/** risk_hint 6 值闭集优先级公式（PRD §6.7.2，从上到下取首个命中）。 */
export function computeRiskHint(f: {
  is_password_form: boolean;
  final_url: string;
  http_status: number;
  is_short_script: boolean;
  has_slider: boolean;
}): RiskHint {
  if (f.is_password_form) return 'password_form';
  if (f.final_url && urlHost(f.final_url) !== NJWXT_HOST) return 'offsite_redirect';
  if (f.http_status === 412 || f.is_short_script) return 'ruishu_412';
  if (f.has_slider) return 'slider';
  if (f.http_status === 403 || f.http_status === 429) return 'http_403_429';
  return '';
}

export function urlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return '';
  }
}

/** 纯 origin+pathname，强制剥 search/hash（防 ticket/session 进日志）。 */
export function normalizeFinalUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname.startsWith('/') ? u.pathname : `/${u.pathname}`;
    return u.origin + path;
  } catch {
    return '';
  }
}

const PASSWORD_INPUT_RE = /<input\b[^>]*\btype\s*=\s*["']?password["']?[^>]*>/i;
const SLIDER_SELECTOR_RE =
  /id\s*=\s*["']slider["']|class\s*=\s*["'][^"']*(slider-verify|slide-verify|verify-wrap|geetest_panel|geetest_widget)[^"']*["']|id\s*=\s*["'][^"']*sliderCaptcha[^"']*["']|id\s*=\s*["']tcaptcha_transform["']/i;
const SLIDER_TEXT_RE = /拖动滑块|拖动下方滑块|完成拼图/;

/**
 * 密码框检测：只判页面是否存在 input[type=password]，绝不读取其 value、绝不读 cookie。
 * 输入为 HTML 文本（桥内由 inert Document 判定，单测用 HTML 夹具）。
 */
export function detectPasswordForm(html: string): boolean {
  return PASSWORD_INPUT_RE.test(html);
}

/** 滑块挑战检测：专用容器选择器命中，或可见文本含拖动滑块/完成拼图且含 canvas（与普通验证码框区分）。 */
export function detectSlider(html: string): boolean {
  if (SLIDER_SELECTOR_RE.test(html)) return true;
  return SLIDER_TEXT_RE.test(html) && /<canvas\b/i.test(html);
}

/** 瑞数动态挑战特征：200/412 + trim 长度<500 + 含 script 且含 r=/$_ts/arg1/location.reload 之一 + 业务表 0。 */
export function detectShortScript(html: string, httpStatus: number, tableCount: number): boolean {
  if (httpStatus !== 200 && httpStatus !== 412) return false;
  const trimmed = html.trim();
  if (trimmed.length >= 500) return false;
  if (!/<script/i.test(trimmed)) return false;
  if (!/(r=|\$_ts|arg1|location\.reload)/.test(trimmed)) return false;
  return tableCount === 0;
}