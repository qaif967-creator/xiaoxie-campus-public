import { describe, expect, it } from 'vitest';
import { buildBridgeResponse, defaultBridgeData, type BridgeData } from '../../src/jwxt/bridgeProtocol';
import {
  checkCooldownGate,
  evaluateBridgeResult,
  parseLocalISO,
  toLocalISO,
  type RiskGuardInput,
  type RiskGuardState,
} from '../../src/jwxt/riskGuard';

const NOW = new Date(2026, 11, 28, 10, 0, 0).getTime();

function state(over: Partial<RiskGuardState> = {}): RiskGuardState {
  return {
    consecutiveFailCount: 0,
    riskEventLog: [],
    cooldownUntil: null,
    needLoginAt: null,
    riskQueuePaused: false,
    casRenewCountInBatch: 0,
    inManualLoginWebView: false,
    ...over,
  };
}

function resp(ok: boolean, http: number, error: string | null, data: Partial<BridgeData> = {}) {
  return buildBridgeResponse({
    type: 'jwxt_fetch_result',
    request_id: 'req0000000000000000000000000001',
    module_key: 'grades',
    ok,
    http_status: http,
    error_code: error,
    fetched_at: toLocalISO(NOW),
    data: { ...defaultBridgeData(), ...data },
  });
}

function input(bridgeResult: ReturnType<typeof resp>, over: Partial<RiskGuardInput> = {}): RiskGuardInput {
  return {
    bridgeResult,
    moduleKey: 'grades',
    action: 'fetch_query',
    nowMs: NOW,
    isPrecheck: false,
    state: state(),
    ...over,
  };
}

describe('riskGuard 风控分类器（AC-07）', () => {
  it('6 类风控样本分类准确率 100%', () => {
    const samples: Array<{ name: string; inp: RiskGuardInput; reason: string | null; status: string; cooldown: number }> = [
      {
        name: '密码框掉登录',
        inp: input(resp(false, 200, 'need_login', { is_password_form: true, risk_hint: 'password_form' })),
        reason: 'cas_password_form', status: 'need_login', cooldown: 0,
      },
      {
        name: '会话失效续期达上限',
        inp: input(resp(false, 200, 'need_login', { risk_hint: 'offsite_redirect' }), { state: state({ casRenewCountInBatch: 2 }) }),
        reason: 'session_expired_no_tgt', status: 'need_login', cooldown: 0,
      },
      {
        name: '瑞数 412',
        inp: input(resp(false, 412, 'risk_cooldown', { risk_hint: 'ruishu_412' })),
        reason: 'risk_412', status: 'paused_risk', cooldown: 60,
      },
      {
        name: '滑块挑战',
        inp: input(resp(false, 200, 'risk_cooldown', { has_slider: true, risk_hint: 'slider' })),
        reason: 'captcha_slider', status: 'paused_risk', cooldown: 120,
      },
      {
        name: 'HTTP 403',
        inp: input(resp(false, 403, 'risk_cooldown', { risk_hint: 'http_403_429' })),
        reason: 'http_403_429', status: 'paused_risk', cooldown: 120,
      },
      {
        name: '业务空表正常成功',
        inp: input(resp(true, 200, null, { tables: [] })),
        reason: null, status: 'success', cooldown: 0,
      },
    ];

    let correct = 0;
    for (const s of samples) {
      const dec = evaluateBridgeResult(s.inp);
      const ok = dec.manual_reason === s.reason && dec.task_status === s.status && dec.cooldown_minutes === s.cooldown;
      if (ok) correct += 1;
      expect(dec.manual_reason, `${s.name} manual_reason`).toBe(s.reason);
      expect(dec.task_status, `${s.name} task_status`).toBe(s.status);
      expect(dec.cooldown_minutes, `${s.name} cooldown`).toBe(s.cooldown);
    }
    expect(correct).toBe(samples.length); // 100%
    expect(correct / samples.length).toBe(1);
  });

  it('冷却期重启后仍生效且教务请求数为 0', () => {
    // 模拟已持久化到 meta_kv 的未来冷却截止（重启后从存储恢复）
    const cooldownUntil = toLocalISO(NOW + 30 * 60000);
    const persisted = state({ cooldownUntil, riskEventLog: [{ ts: toLocalISO(NOW - 60000), manual_reason: 'risk_412' }] });

    let requestsSent = 0;
    // 冷启动第一步：前置门禁拦截，绝不发教务请求
    const gate1 = checkCooldownGate(persisted, NOW);
    if (!gate1.blocked) requestsSent += 1;
    expect(gate1.blocked).toBe(true);
    expect(gate1.task_status).toBe('paused_risk');
    expect(gate1.error_code).toBe('risk_cooldown');
    expect(requestsSent).toBe(0);

    // 冷却不延长、风控日志不追加、连续失败计数不恶化（AC-07）
    expect(gate1.next_cooldown_until).toBe(cooldownUntil);
    expect(gate1.cooldown_minutes).toBe(0);
    expect(gate1.next_risk_event_log.length).toBe(1);
    expect(gate1.next_consecutive_fail_count).toBe(0);

    // 模拟重启：再次从同一持久化冷却读取，仍拦截、仍 0 请求
    const gate2 = checkCooldownGate(persisted, NOW + 1000);
    if (!gate2.blocked) requestsSent += 1;
    expect(gate2.blocked).toBe(true);
    expect(requestsSent).toBe(0);
    expect(gate2.next_cooldown_until).toBe(cooldownUntil);

    // 冷却到期后门禁放行（但仍不自动发请求，由调度器下次触发决定）
    const gateExpired = checkCooldownGate(persisted, NOW + 31 * 60000);
    expect(gateExpired.blocked).toBe(false);

    // 暂停队列标记同样拦截，且程序从不自动解除
    const pausedGate = checkCooldownGate(state({ riskQueuePaused: true }), NOW);
    expect(pausedGate.blocked).toBe(true);
    expect(pausedGate.set_risk_queue_paused).toBeNull();
  });

  it('不把业务真空表误判为风控', () => {
    // 完全无表
    const empty = evaluateBridgeResult(input(resp(true, 200, null, { tables: [] })));
    expect(empty.task_status).toBe('success');
    expect(empty.biz_item_outcome).toBe('empty_success');
    expect(empty.risk_action).toEqual([]);
    expect(empty.manual_reason).toBeNull();
    expect(empty.cooldown_minutes).toBe(0);
    expect(empty.next_cooldown_until).toBeNull();

    // 仅表头无数据行（最大数据行数 0）
    const headerOnly = evaluateBridgeResult(input(resp(true, 200, null, { tables: [[['课程', '成绩']]] })));
    expect(headerOnly.task_status).toBe('success');
    expect(headerOnly.biz_item_outcome).toBe('empty_success');
    expect(headerOnly.risk_action).toEqual([]);

    // 有数据行 → 正常成功（非空态）
    const withData = evaluateBridgeResult(input(resp(true, 200, null, { tables: [[['课程', '成绩'], ['高数', '88']]] })));
    expect(withData.task_status).toBe('success');
    expect(withData.biz_item_outcome).toBe('success');
    expect(withData.risk_action).toEqual([]);
    expect(withData.next_consecutive_fail_count).toBe(0);

    // 时间工具往返一致
    expect(parseLocalISO(toLocalISO(NOW))).toBe(NOW);
  });
});