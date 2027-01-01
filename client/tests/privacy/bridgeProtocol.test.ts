import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_CMD_KEYS,
  BRIDGE_DATA_KEYS,
  BRIDGE_RESPONSE_KEYS,
  buildBridgeResponse,
  defaultBridgeData,
  detectPasswordForm,
  validateBridgeCommand,
} from '../../src/jwxt/bridgeProtocol';

const FIXTURES = path.resolve(__dirname, '../../../tests/fixtures/jwxt_html');

const VALID_CMD = {
  type: 'jwxt_command',
  action: 'fetch_query',
  request_id: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6',
  module_key: 'grades',
  payload: {
    url_path: '/jwglxt/cjcx/cjcx_cxDgXscj.html',
    method: 'POST',
    query_params: {},
    body: 'doType=list&xnm=2026&xqm=1',
    timeout_ms: 90000,
    gnmkdm: 'N305005',
  },
};

describe('桥协议字段严格限定（AC-02 静态契约）', () => {
  it('桥协议字段严格限定且不读取密码输入框值', () => {
    // 顶层响应精确 8 键（排序后逐字相等）
    expect([...BRIDGE_RESPONSE_KEYS].sort()).toEqual([
      'data', 'error_code', 'fetched_at', 'http_status', 'module_key', 'ok', 'request_id', 'type',
    ]);
    expect(BRIDGE_RESPONSE_KEYS.length).toBe(8);

    // data 精确 12 键
    expect(BRIDGE_DATA_KEYS.length).toBe(12);
    expect(new Set(BRIDGE_DATA_KEYS)).toEqual(new Set([
      'final_url', 'risk_hint', 'error_message', 'reason_code', 'is_password_form', 'has_slider',
      'is_short_script', 'has_menu_anchor', 'tables', 'pre_text', 'json_text', 'form_defaults',
    ]));

    // 指令顶层精确 5 键
    expect([...BRIDGE_CMD_KEYS].sort()).toEqual(['action', 'module_key', 'payload', 'request_id', 'type']);

    // 组装响应：顶层恰好 8 键、data 恰好 12 键，夹带的多余键被丢弃
    const resp = buildBridgeResponse({
      type: 'jwxt_fetch_result',
      request_id: VALID_CMD.request_id,
      module_key: 'grades',
      ok: true,
      http_status: 200,
      error_code: null,
      fetched_at: '2026-12-28T10:00:00',
      data: { ...defaultBridgeData(), tables: [[['x']]], password_value: 'SHOULD_BE_DROPPED' } as never,
    });
    expect(Object.keys(resp).sort()).toEqual([...BRIDGE_RESPONSE_KEYS].sort());
    expect(Object.keys(resp.data).length).toBe(12);
    expect(Object.keys(resp.data).sort()).toEqual([...BRIDGE_DATA_KEYS].sort());
    expect(JSON.stringify(resp)).not.toContain('SHOULD_BE_DROPPED');
    expect(resp.data.form_defaults).toEqual({ xnm: '', xqm: '' });

    // 指令校验：合法放行；多余键/非法枚举/越权 item_key/GET 带 body 一律拒
    expect(validateBridgeCommand(VALID_CMD).ok).toBe(true);
    expect(validateBridgeCommand({ ...VALID_CMD, extra_key: 1 }).ok).toBe(false);
    expect(validateBridgeCommand({ ...VALID_CMD, payload: { ...VALID_CMD.payload, evil: 1 } }).ok).toBe(false);
    expect(validateBridgeCommand({ ...VALID_CMD, module_key: 'not_a_module' }).ok).toBe(false);
    expect(validateBridgeCommand({ ...VALID_CMD, action: 'drop_table' }).ok).toBe(false);
    // 非 biz_status 禁止 item_key
    expect(validateBridgeCommand({ ...VALID_CMD, payload: { ...VALID_CMD.payload, item_key: 'xkmd' } }).ok).toBe(false);
    // GET 时 body 必须 null
    expect(validateBridgeCommand({ ...VALID_CMD, payload: { ...VALID_CMD.payload, method: 'GET' } }).ok).toBe(false);
    // biz_status 允许合法 item_key
    expect(validateBridgeCommand({
      ...VALID_CMD, module_key: 'biz_status',
      payload: { ...VALID_CMD.payload, method: 'GET', body: null, item_key: 'xkmd' },
    }).ok).toBe(true);

    // 密码框只判存在、绝不读 value：夹具含明文密码值，检测只返回布尔，响应里绝不出现该值
    const passwordHtml = fs.readFileSync(path.join(FIXTURES, 'password_form.html'), 'utf8');
    expect(passwordHtml).toContain('SUPERSECRET_NEVER_LEAK');
    const isPassword = detectPasswordForm(passwordHtml);
    expect(typeof isPassword).toBe('boolean');
    expect(isPassword).toBe(true);
    const passwordResp = buildBridgeResponse({
      type: 'jwxt_fetch_result',
      request_id: VALID_CMD.request_id,
      module_key: 'grades',
      ok: false,
      http_status: 200,
      error_code: 'need_login',
      fetched_at: '2026-12-28T10:00:00',
      data: { ...defaultBridgeData(), is_password_form: isPassword, risk_hint: 'password_form' },
    });
    expect(passwordResp.data.is_password_form).toBe(true);
    expect(JSON.stringify(passwordResp)).not.toContain('SUPERSECRET_NEVER_LEAK');
    // data 12 键里没有任何承载密码值的键
    expect(Object.keys(passwordResp.data)).not.toContain('password');
    expect(Object.keys(passwordResp.data)).not.toContain('password_value');
  });
});