/**
 * 首次全量基线串行调度器（T-010 / R-04、R-06，PRD 02 §4 + 06 RISK-01/02/10/11）。
 *
 * 8 模块严格串行（并发峰值 1），请求间隔 RISK-01 3~10s、模块间停顿 RISK-02 5~15s；
 * CAS 静默续期每轮最多 2 次（RISK-10）；密码框转 need_login 并 30 分钟抑制自动请求（RISK-11）。
 * 所有时间/网络/随机由 ports 注入，可在 Node/vitest 无 WebView 无真机测试；风控判定复用 riskGuard。
 */
import { JWXT_MODULE_KEYS, type BridgeResponse, type JwxtModuleKey } from './bridgeProtocol';
import { BUILTIN_MODULES_SPEC, queryPathOf, specOf } from './modulesSpecBuiltin';
import {
  checkCooldownGate,
  evaluateBridgeResult,
  toLocalISO,
  parseLocalISO,
  SILENT_RENEW_MAX,
  type RiskGuardDecision,
  type RiskGuardState,
} from './riskGuard';

export const SYNC_MODULE_ORDER: readonly JwxtModuleKey[] = JWXT_MODULE_KEYS;

export interface SyncConfig {
  requestIntervalMinMs: number;   // RISK-01 3000
  requestIntervalMaxMs: number;   // RISK-01 10000
  modulePauseMinMs: number;       // RISK-02 5000
  modulePauseMaxMs: number;       // RISK-02 15000
  needLoginSuppressMs: number;    // RISK-11 30min
  silentRenewMax: number;         // RISK-10 2
}

export const DEFAULT_SYNC_CONFIG: SyncConfig = {
  requestIntervalMinMs: 3000,
  requestIntervalMaxMs: 10000,
  modulePauseMinMs: 5000,
  modulePauseMaxMs: 15000,
  needLoginSuppressMs: 30 * 60000,
  silentRenewMax: SILENT_RENEW_MAX,
};

export type SyncTrigger = 'first_baseline' | 'manual' | 'app_open' | 'pre_ask' | 'resume_after_login' | 'background';

export interface SyncPorts {
  now(): number;
  sleep(ms: number): Promise<void>;
  send(cmd: Record<string, unknown>): Promise<BridgeResponse>;
  renewSilently(): Promise<boolean>;
  randomInt(min: number, max: number): number;
}

export interface SyncState extends RiskGuardState {
  firstBaselineDone: boolean;
}

export interface ModuleOutcome {
  module_key: JwxtModuleKey;
  decision: RiskGuardDecision;
}

export interface BatchResult {
  outcomes: ModuleOutcome[];
  renewCount: number;
  requestsSent: number;
  finalStatus: string;
  aborted: boolean;
  needLoginAt: string | null;
}

/** 自动触发门禁：冷却/暂停队列/need_login 抑制期内非用户主动行为一律 0 教务请求。 */
export function checkAutoTriggerGate(
  state: SyncState,
  nowMs: number,
  trigger: SyncTrigger,
  config: SyncConfig = DEFAULT_SYNC_CONFIG
): { allowed: boolean; reason: string } {
  const gate = checkCooldownGate(state, nowMs);
  if (gate.blocked) return { allowed: false, reason: 'cooldown_or_paused' };
  const userInitiated = trigger === 'manual' || trigger === 'resume_after_login' || trigger === 'first_baseline';
  if (!userInitiated && state.needLoginAt) {
    const since = parseLocalISO(state.needLoginAt);
    if (Number.isFinite(since) && nowMs - since < config.needLoginSuppressMs) {
      return { allowed: false, reason: 'need_login_suppress' };
    }
  }
  return { allowed: true, reason: '' };
}

function precheckCmd(requestId: string): Record<string, unknown> {
  return {
    type: 'jwxt_command',
    action: 'precheck_session',
    request_id: requestId,
    module_key: 'grades',
    payload: {
      url_path: '/jwglxt/xtgl/index_initMenu.html',
      method: 'GET',
      query_params: { echarts: '1' },
      body: null,
      timeout_ms: 15000,
      gnmkdm: '',
    },
  };
}

function fetchCmd(moduleKey: JwxtModuleKey, requestId: string): Record<string, unknown> {
  const spec = specOf(moduleKey);
  return {
    type: 'jwxt_command',
    action: 'fetch_query',
    request_id: requestId,
    module_key: moduleKey,
    payload: {
      url_path: queryPathOf(spec),
      method: spec.query_method,
      query_params: {},
      body: spec.query_method === 'POST' ? 'doType=list' : null,
      timeout_ms: 90000,
      gnmkdm: spec.gnmkdm,
    },
  };
}

let reqSeq = 0;
function nextRequestId(): string {
  reqSeq += 1;
  return `req${String(reqSeq).padStart(29, '0')}`;
}

/**
 * 跑一次基线串行批次。先预检（含静默续期循环），再按 8 模块顺序串行采集。
 * 任一模块 risk_action 含 abort_round 立即中止剩余模块；need_login 写 needLoginAt 并中止。
 */
export async function runBaselineBatch(opts: {
  ports: SyncPorts;
  state: SyncState;
  trigger: SyncTrigger;
  config?: SyncConfig;
  modules?: readonly JwxtModuleKey[];
}): Promise<BatchResult> {
  const { ports, state, trigger } = opts;
  const config = opts.config ?? DEFAULT_SYNC_CONFIG;
  const modules = opts.modules ?? SYNC_MODULE_ORDER;
  const result: BatchResult = {
    outcomes: [], renewCount: state.casRenewCountInBatch, requestsSent: 0,
    finalStatus: 'success', aborted: false, needLoginAt: state.needLoginAt,
  };

  const gate = checkAutoTriggerGate(state, ports.now(), trigger, config);
  if (!gate.allowed) {
    result.finalStatus = gate.reason === 'need_login_suppress' ? 'need_login' : 'paused_risk';
    return result; // 0 教务请求
  }

  // ---- 预检 + CAS 静默续期循环（RISK-10 上限 2）----
  let precheckDec: RiskGuardDecision | null = null;
  while (true) {
    const resp = await ports.send(precheckCmd(nextRequestId()));
    result.requestsSent += 1;
    const dec = evaluateBridgeResult({
      bridgeResult: resp, moduleKey: 'grades', action: 'precheck_session',
      nowMs: ports.now(), isPrecheck: true,
      state: { ...state, casRenewCountInBatch: result.renewCount },
    });
    if (dec.shouldRenewSessionSilently && result.renewCount < config.silentRenewMax) {
      await ports.renewSilently();
      result.renewCount += 1;
      await ports.sleep(ports.randomInt(config.requestIntervalMinMs, config.requestIntervalMaxMs));
      continue;
    }
    precheckDec = dec;
    break;
  }

  if (precheckDec.task_status === 'need_login') {
    result.needLoginAt = precheckDec.next_need_login_at ?? toLocalISO(ports.now());
    state.needLoginAt = result.needLoginAt;
    result.finalStatus = 'need_login';
    result.aborted = true;
    return result;
  }
  if (precheckDec.task_status === 'paused_risk') {
    state.cooldownUntil = precheckDec.next_cooldown_until;
    result.finalStatus = 'paused_risk';
    result.aborted = true;
    return result;
  }

  // ---- 8 模块串行采集（并发峰值 1）----
  let committed = 0;
  for (let i = 0; i < modules.length; i += 1) {
    const moduleKey = modules[i];
    const resp = await ports.send(fetchCmd(moduleKey, nextRequestId()));
    result.requestsSent += 1;
    const dec = evaluateBridgeResult({
      bridgeResult: resp, moduleKey, action: 'fetch_query', nowMs: ports.now(),
      isPrecheck: false, committedModuleCount: committed,
      state: { ...state, casRenewCountInBatch: result.renewCount },
    });
    result.outcomes.push({ module_key: moduleKey, decision: dec });

    // 应用决策到状态（调度器只负责写回，判定全在 riskGuard）
    state.consecutiveFailCount = dec.next_consecutive_fail_count;
    state.riskEventLog = dec.next_risk_event_log;
    if (dec.next_cooldown_until) state.cooldownUntil = dec.next_cooldown_until;
    if (dec.set_risk_queue_paused === true) state.riskQueuePaused = true;
    if (dec.task_status === 'need_login') {
      state.needLoginAt = dec.next_need_login_at ?? toLocalISO(ports.now());
      result.needLoginAt = state.needLoginAt;
    }
    if (dec.task_status === 'success') {
      committed += 1;
      state.firstBaselineDone = true;
    }

    if (dec.risk_action.includes('abort_round') || dec.task_status === 'need_login' || dec.task_status === 'paused_risk') {
      result.aborted = true;
      result.finalStatus = dec.task_status === 'success' ? 'partial_done' : dec.task_status;
      return result;
    }

    // 模块间停顿（RISK-02）+ 请求间隔（RISK-01），最后一个模块后不再停顿
    if (i < modules.length - 1) {
      await ports.sleep(ports.randomInt(config.modulePauseMinMs, config.modulePauseMaxMs));
    }
  }

  result.finalStatus = committed === modules.length ? 'success' : (committed > 0 ? 'partial_done' : 'failed');
  return result;
}

export { BUILTIN_MODULES_SPEC };