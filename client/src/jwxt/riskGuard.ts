/**
 * 教务风控分类器纯函数（T-009 / R-07、AC-07，PRD 05 §6.7.4 + 06 RISK-07/10/11/12/13）。
 *
 * evaluateBridgeResult / checkCooldownGate 内部零 Date.now()、零数据库、零网络、零副作用，
 * 所有时间与计数由入参注入，100% 可在 Node/vitest 无 WebView 无真机测试。
 * 业务空表判成功不算风控；冷却持久化后冷启动仍 0 教务请求；不破解验证码/滑块/瑞数。
 */
import type { BridgeResponse } from './bridgeProtocol';

export interface RiskEventEntry { ts: string; manual_reason: string }

export interface RiskGuardState {
  consecutiveFailCount: number;
  riskEventLog: RiskEventEntry[];
  cooldownUntil: string | null;
  needLoginAt: string | null;
  riskQueuePaused: boolean;
  casRenewCountInBatch: number;
  inManualLoginWebView?: boolean;
}

export interface RiskGuardInput {
  bridgeResult: BridgeResponse;
  moduleKey: string;
  itemKey?: string;
  action: 'fetch_query' | 'precheck_session' | 'read_current_dom_tables';
  nowMs: number;
  transportTimeout?: boolean;
  parseFailed?: boolean;
  isPrecheck: boolean;
  committedModuleCount?: number;
  state: RiskGuardState;
}

export interface RiskGuardDecision {
  shouldRenewSessionSilently: boolean;
  manual_reason: string | null;
  risk_action: string[];
  task_status: string;
  cooldown_minutes: number;
  next_cooldown_until: string | null;
  next_need_login_at: string | null;
  error_code: string | null;
  next_consecutive_fail_count: number;
  next_risk_event_log: RiskEventEntry[];
  set_risk_queue_paused: boolean | null;
  biz_item_outcome: 'success' | 'empty_success' | 'skip_item' | 'not_applicable';
}

export const RISK_412_COOLDOWN_MIN = 60;        // RISK-12
export const CAPTCHA_COOLDOWN_MIN = 120;       // RISK-13
export const HTTP_403_429_COOLDOWN_MIN = 120;  // RISK-13
export const ESCALATION_PAUSE_MIN = 1440;      // RISK-13 24h
export const ESCALATION_THRESHOLD = 3;         // RISK-13
export const ESCALATION_WINDOW_MS = 7 * 24 * 3600 * 1000;
export const CONSECUTIVE_FAIL_LIMIT = 2;       // RISK-07
export const SILENT_RENEW_MAX = 2;             // RISK-10

/** epoch 毫秒 → 本地 ISO YYYY-MM-DDTHH:MM:SS（无 Z 无偏移）。 */
export function toLocalISO(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 本地 ISO YYYY-MM-DDTHH:MM:SS → epoch 毫秒；解析失败返回 NaN。 */
export function parseLocalISO(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(iso);
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

function trimRiskLog(log: RiskEventEntry[], nowMs: number): RiskEventEntry[] {
  return log.filter((e) => {
    const ts = parseLocalISO(e.ts);
    return Number.isFinite(ts) && ts >= nowMs - ESCALATION_WINDOW_MS;
  });
}

/** 表最大数据行数（去掉表头行）；tables 为空返回 0。 */
function maxDataRows(tables: string[][][]): number {
  let max = 0;
  for (const t of tables ?? []) {
    const dataRows = Math.max(0, (t?.length ?? 0) - 1);
    if (dataRows > max) max = dataRows;
  }
  return max;
}

export interface CooldownGate {
  blocked: boolean;
  task_status: string;
  risk_action: string[];
  error_code: string | null;
  cooldown_minutes: number;
  next_cooldown_until: string | null;
  next_consecutive_fail_count: number;
  next_risk_event_log: RiskEventEntry[];
  set_risk_queue_paused: boolean | null;
  biz_item_outcome: 'not_applicable';
}

/**
 * R0 冷却/暂停队列前置门禁（调度器发请求前调用）。冷却期重复打开 App 不延长冷却、
 * 不重复写 risk_event_log、不重复计数（AC-07 冷重启 0 请求且不恶化计数）。
 */
export function checkCooldownGate(state: RiskGuardState, nowMs: number): CooldownGate {
  const cooldownMs = state.cooldownUntil ? parseLocalISO(state.cooldownUntil) : NaN;
  const inCooldown = Number.isFinite(cooldownMs) && cooldownMs > nowMs;
  const blocked = inCooldown || state.riskQueuePaused;
  return {
    blocked,
    task_status: blocked ? 'paused_risk' : 'idle',
    risk_action: [],
    error_code: blocked ? 'risk_cooldown' : null,
    cooldown_minutes: 0,
    next_cooldown_until: state.cooldownUntil,        // 保持原未来时间不变
    next_consecutive_fail_count: state.consecutiveFailCount,
    next_risk_event_log: trimRiskLog(state.riskEventLog, nowMs), // 仅 7 天裁剪，不追加
    set_risk_queue_paused: null,                      // 保持原值，程序从不自动解除
    biz_item_outcome: 'not_applicable',
  };
}

/** R6 七天滚动升级修饰器：R3/R4/R5 命中后必跑。 */
function applyEscalation(
  base: RiskGuardDecision,
  state: RiskGuardState,
  nowMs: number,
  manualReason: string
): RiskGuardDecision {
  const trimmed = trimRiskLog(state.riskEventLog, nowMs);
  const nextLog = [...trimmed, { ts: toLocalISO(nowMs), manual_reason: manualReason }];
  const escalated = nextLog.length >= ESCALATION_THRESHOLD;
  if (escalated) {
    return {
      ...base,
      risk_action: ['pause_queue'],
      cooldown_minutes: ESCALATION_PAUSE_MIN,
      next_cooldown_until: toLocalISO(nowMs + ESCALATION_PAUSE_MIN * 60000),
      set_risk_queue_paused: true,
      next_risk_event_log: nextLog,
    };
  }
  return { ...base, next_risk_event_log: nextLog };
}

/** 风控判定优先级总表（R1→R2a/b/c→R3→R4/R4b→R5→R7a→R8a/b/c，首个命中生效）。 */
export function evaluateBridgeResult(input: RiskGuardInput): RiskGuardDecision {
  const { bridgeResult: br, moduleKey, itemKey, action, nowMs, isPrecheck, state } = input;
  const committedModuleCount = input.committedModuleCount ?? 0;
  const d = br.data;
  const http = br.http_status;
  const failCount = state.consecutiveFailCount;
  const trimmedLog = trimRiskLog(state.riskEventLog, nowMs);

  const base = (over: Partial<RiskGuardDecision>): RiskGuardDecision => ({
    shouldRenewSessionSilently: false,
    manual_reason: null,
    risk_action: [],
    task_status: 'success',
    cooldown_minutes: 0,
    next_cooldown_until: null,
    next_need_login_at: state.needLoginAt,
    error_code: null,
    next_consecutive_fail_count: failCount,
    next_risk_event_log: trimmedLog,
    set_risk_queue_paused: null,
    biz_item_outcome: 'not_applicable',
    ...over,
  });

  // R1 预取门禁硬拒绝
  if (d.reason_code === 'denied_hard') {
    return base({
      risk_action: itemKey ? ['skip_item'] : ['abort_round'],
      task_status: itemKey ? 'running' : (committedModuleCount > 0 ? 'partial_done' : 'failed'),
      error_code: 'invalid_params',
      biz_item_outcome: itemKey ? 'skip_item' : 'not_applicable',
    });
  }

  // R2a 明确密码框掉登录（立即交本人登录，不再静默跳 CAS）
  if (d.is_password_form) {
    return base({
      manual_reason: 'cas_password_form',
      risk_action: ['need_manual_login', 'abort_round'],
      task_status: 'need_login',
      next_need_login_at: state.needLoginAt ?? toLocalISO(nowMs),
      error_code: 'need_login',
    });
  }

  // R2b/R2c 无密码框会话失效
  const sessionLost =
    !d.is_password_form &&
    (br.error_code === 'need_login' ||
      d.risk_hint === 'offsite_redirect' ||
      (isPrecheck && http === 200 && !d.has_menu_anchor));
  if (sessionLost && action !== 'read_current_dom_tables' && state.casRenewCountInBatch < SILENT_RENEW_MAX) {
    return base({
      shouldRenewSessionSilently: true,
      task_status: 'running',
      error_code: null,
      next_need_login_at: state.needLoginAt,
    });
  }
  if (sessionLost && state.casRenewCountInBatch >= SILENT_RENEW_MAX) {
    return base({
      manual_reason: 'session_expired_no_tgt',
      risk_action: ['need_manual_login', 'abort_round'],
      task_status: 'need_login',
      next_need_login_at: state.needLoginAt ?? toLocalISO(nowMs),
      error_code: 'need_login',
    });
  }

  // R3 HTTP 412 / 瑞数挑战
  if (http === 412 || d.is_short_script || d.risk_hint === 'ruishu_412') {
    const dec = base({
      manual_reason: 'risk_412',
      risk_action: ['abort_round', 'cooldown'],
      task_status: 'paused_risk',
      cooldown_minutes: RISK_412_COOLDOWN_MIN,
      next_cooldown_until: toLocalISO(nowMs + RISK_412_COOLDOWN_MIN * 60000),
      error_code: 'risk_cooldown',
    });
    return applyEscalation(dec, state, nowMs, 'risk_412');
  }

  // R4 滑块/图形挑战（采集中途，非前台人工登录）
  if ((d.has_slider || d.risk_hint === 'slider') && !state.inManualLoginWebView) {
    const dec = base({
      manual_reason: 'captcha_slider',
      risk_action: ['abort_round', 'cooldown'],
      task_status: 'paused_risk',
      cooldown_minutes: CAPTCHA_COOLDOWN_MIN,
      next_cooldown_until: toLocalISO(nowMs + CAPTCHA_COOLDOWN_MIN * 60000),
      error_code: 'risk_cooldown',
    });
    return applyEscalation(dec, state, nowMs, 'captcha_slider');
  }

  // R4b 前台人工登录中的滑块（交本人手滑，程序不代滑）
  if ((d.has_slider || d.risk_hint === 'slider') && state.inManualLoginWebView && !state.cooldownUntil) {
    return base({
      manual_reason: 'captcha_slider',
      risk_action: ['need_manual_login'],
      task_status: 'need_login',
      next_need_login_at: state.needLoginAt ?? toLocalISO(nowMs),
      error_code: 'need_login',
    });
  }

  // R5 HTTP 403 / 429
  if (http === 403 || http === 429 || d.risk_hint === 'http_403_429') {
    const dec = base({
      manual_reason: 'http_403_429',
      risk_action: ['abort_round', 'cooldown'],
      task_status: 'paused_risk',
      cooldown_minutes: HTTP_403_429_COOLDOWN_MIN,
      next_cooldown_until: toLocalISO(nowMs + HTTP_403_429_COOLDOWN_MIN * 60000),
      error_code: 'risk_cooldown',
    });
    return applyEscalation(dec, state, nowMs, 'http_403_429');
  }

  // R7a 正常成功（含业务空表，AC-07 绝不判风控）
  if (br.ok && http >= 200 && http <= 299 && !d.is_password_form && !d.has_slider && (!isPrecheck || d.has_menu_anchor)) {
    const empty = maxDataRows(d.tables) <= 0;
    return base({
      task_status: 'success',
      risk_action: [],
      next_cooldown_until: null,
      next_need_login_at: null,
      error_code: null,
      next_consecutive_fail_count: 0,
      biz_item_outcome: empty ? 'empty_success' : 'success',
    });
  }

  // R8a biz_status 子项非风控失败（跳过不影响其它子项）
  if (moduleKey === 'biz_status' && itemKey) {
    return base({
      risk_action: ['skip_item'],
      task_status: 'partial_done',
      error_code: br.error_code ?? 'jwxt_upstream',
      next_consecutive_fail_count: failCount,
      biz_item_outcome: 'skip_item',
    });
  }

  // R8b/R8c 普通模块非风控失败/超时/解析失败
  const nextFail = failCount + 1;
  const aborted = nextFail >= CONSECUTIVE_FAIL_LIMIT;
  return base({
    risk_action: aborted ? ['abort_round'] : ['skip_item'],
    task_status: 'failed',
    error_code: br.error_code ?? 'jwxt_upstream',
    next_consecutive_fail_count: nextFail,
    biz_item_outcome: 'not_applicable',
  });
}