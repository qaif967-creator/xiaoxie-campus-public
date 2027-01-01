import { describe, expect, it } from 'vitest';
import { buildBridgeResponse, defaultBridgeData, type BridgeData, type JwxtModuleKey } from '../../src/jwxt/bridgeProtocol';
import {
  DEFAULT_SYNC_CONFIG,
  SYNC_MODULE_ORDER,
  checkAutoTriggerGate,
  runBaselineBatch,
  type SyncPorts,
  type SyncState,
} from '../../src/jwxt/syncScheduler';
import { toLocalISO } from '../../src/jwxt/riskGuard';

const NOW = new Date(2026, 11, 28, 10, 0, 0).getTime();

function state(over: Partial<SyncState> = {}): SyncState {
  return {
    consecutiveFailCount: 0, riskEventLog: [], cooldownUntil: null, needLoginAt: null,
    riskQueuePaused: false, casRenewCountInBatch: 0, inManualLoginWebView: false,
    firstBaselineDone: false, ...over,
  };
}

function resp(ok: boolean, http: number, error: string | null, data: Partial<BridgeData> = {}) {
  return buildBridgeResponse({
    type: 'jwxt_fetch_result', request_id: 'req0000000000000000000000000001',
    module_key: 'grades', ok, http_status: http, error_code: error,
    fetched_at: toLocalISO(NOW), data: { ...defaultBridgeData(), ...data },
  });
}

const okPrecheck = () => resp(true, 200, null, { has_menu_anchor: true });
const okModule = () => resp(true, 200, null, { tables: [[['课程', '成绩'], ['高数', '88']]] });
const offsite = () => resp(false, 200, 'need_login', { risk_hint: 'offsite_redirect', has_menu_anchor: false });
const passwordForm = () => resp(false, 200, 'need_login', { is_password_form: true, risk_hint: 'password_form' });

/** 构造注入 ports：记录并发峰值、请求数、续期次数、停顿；send 由 responder 决定回包。 */
function makePorts(responder: (cmd: Record<string, unknown>, callIndex: number) => ReturnType<typeof resp>, renewResult: boolean[] = []) {
  let active = 0;
  let maxActive = 0;
  let callIndex = 0;
  let renewCount = 0;
  const sleeps: number[] = [];
  const ports: SyncPorts = {
    now: () => NOW,
    sleep: async (ms) => { sleeps.push(ms); },
    randomInt: (min) => min,
    renewSilently: async () => {
      const r = renewResult[renewCount] ?? true;
      renewCount += 1;
      return r;
    },
    send: async (cmd) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Promise.resolve();
      const r = responder(cmd, callIndex);
      callIndex += 1;
      active -= 1;
      return r;
    },
  };
  return { ports, sleeps, get maxActive() { return maxActive; }, get renewCount() { return renewCount; }, get callIndex() { return callIndex; } };
}

describe('首次基线串行调度（AC-04 / AC-06）', () => {
  it('首次基线按 8 模块串行且并发峰值为 1', async () => {
    const harness = makePorts((cmd) => {
      if (cmd.action === 'precheck_session') return okPrecheck();
      return okModule();
    });
    const st = state();
    const result = await runBaselineBatch({ ports: harness.ports, state: st, trigger: 'first_baseline' });

    expect(harness.maxActive).toBe(1); // 严格串行，并发峰值 1
    expect(result.requestsSent).toBe(9); // 1 预检 + 8 模块
    expect(result.outcomes.map((o) => o.module_key)).toEqual([...SYNC_MODULE_ORDER]);
    expect(result.outcomes.length).toBe(8);
    expect(result.finalStatus).toBe('success');
    expect(result.aborted).toBe(false);
    expect(st.firstBaselineDone).toBe(true);
    // 8 模块之间有 7 次模块间停顿（RISK-02），每次 >= 5000ms
    expect(harness.sleeps.length).toBe(7);
    for (const ms of harness.sleeps) expect(ms).toBeGreaterThanOrEqual(DEFAULT_SYNC_CONFIG.modulePauseMinMs);
  });

  it('CAS 302 静默续期成功并限制在 RISK-10 次数内', async () => {
    // 场景 A：首次预检离站失效 → 静默续期 1 次成功 → 第二次预检通过
    let precheckCalls = 0;
    const harnessA = makePorts((cmd) => {
      if (cmd.action === 'precheck_session') {
        precheckCalls += 1;
        return precheckCalls === 1 ? offsite() : okPrecheck();
      }
      return okModule();
    }, [true]);
    const resA = await runBaselineBatch({ ports: harnessA.ports, state: state(), trigger: 'first_baseline' });
    expect(resA.renewCount).toBe(1);
    expect(harnessA.renewCount).toBe(1);
    expect(resA.finalStatus).toBe('success');
    expect(resA.renewCount).toBeLessThanOrEqual(DEFAULT_SYNC_CONFIG.silentRenewMax);

    // 场景 B：续期始终无法恢复 → 最多 2 次后转 need_login（session_expired_no_tgt），绝不第 3 次
    const harnessB = makePorts((cmd) => {
      if (cmd.action === 'precheck_session') return offsite();
      return okModule();
    }, [true, true, true]);
    const resB = await runBaselineBatch({ ports: harnessB.ports, state: state(), trigger: 'first_baseline' });
    expect(resB.renewCount).toBe(2); // 恰好 RISK-10 上限
    expect(harnessB.renewCount).toBe(2);
    expect(resB.finalStatus).toBe('need_login');
    expect(resB.aborted).toBe(true);
    expect(resB.requestsSent).toBe(3); // 3 次预检（首发 + 2 次续期后重试），0 模块
  });

  it('CAS 密码表单转 need_login 且抑制期零自动请求', async () => {
    const harness = makePorts((cmd) => {
      if (cmd.action === 'precheck_session') return passwordForm();
      return okModule();
    });
    const st = state();
    const result = await runBaselineBatch({ ports: harness.ports, state: st, trigger: 'first_baseline' });
    expect(result.finalStatus).toBe('need_login');
    expect(result.aborted).toBe(true);
    expect(result.requestsSent).toBe(1); // 仅预检，密码框立即中止，0 模块请求
    expect(result.needLoginAt).toBe(toLocalISO(NOW));
    expect(st.needLoginAt).toBe(toLocalISO(NOW));

    // 抑制期内（30 分钟）自动触发（app_open/pre_ask/background）一律 0 教务请求
    for (const trigger of ['app_open', 'pre_ask', 'background'] as const) {
      const gate = checkAutoTriggerGate(st, NOW + 5 * 60000, trigger);
      expect(gate.allowed).toBe(false);
      expect(gate.reason).toBe('need_login_suppress');
      const auto = await runBaselineBatch({ ports: harness.ports, state: st, trigger });
      expect(auto.requestsSent).toBe(0);
    }

    // 用户主动手动触发不受抑制窗口拦截（但仍会再次遇到密码框）
    const manualGate = checkAutoTriggerGate(st, NOW + 5 * 60000, 'manual');
    expect(manualGate.allowed).toBe(true);

    // 抑制窗口到期后自动触发门禁放行
    const expiredGate = checkAutoTriggerGate(st, NOW + 31 * 60000, 'app_open');
    expect(expiredGate.allowed).toBe(true);
  });
});