import { describe, expect, it } from 'vitest';
import { fallbackForError, localTemplateAnswer, type FallbackScenario } from '../../src/engine/agentFallback';

describe('离线/故障本地模板降级（R-14）', () => {
  it('断网、超配额与模型故障 4 类场景全部降级本地模板', () => {
    const scenarios: Array<{ s: FallbackScenario; label: string }> = [
      { s: 'offline', label: '离线·本地作答' },
      { s: 'quota_exceeded', label: '额度用尽·本地作答' },
      { s: 'model_unavailable', label: 'AI 暂不可用·本地作答' },
      { s: 'credential_blocked', label: 'AI 暂不可用·本地作答' },
    ];
    for (const { s, label } of scenarios) {
      const r = localTemplateAnswer(s, { dataAsOf: '2026-12-28 10:00', localSummary: '本机已有高数 88 分。' });
      expect(r.text.length, `${s} 应有本地答案`).toBeGreaterThan(0);
      expect(r.mode_label).toBe(label);
      expect(r.subtitle.length).toBeGreaterThan(0);
      expect(r.text).toContain('本机已有高数 88 分');
      expect(r.text).toContain('数据截至 2026-12-28 10:00');
    }

    // 错误映射：断网 / 超配额 / 凭证拦截 / 模型故障
    expect(fallbackForError({ networkError: true }).scenario).toBe('offline');
    expect(fallbackForError({ code: 'quota_exceeded', httpStatus: 429 }).scenario).toBe('quota_exceeded');
    expect(fallbackForError({ code: 'invalid_params', reason: 'credential_detected' }).scenario).toBe('credential_blocked');
    expect(fallbackForError({ code: 'invalid_params', reason: 'forbidden_key' }).scenario).toBe('credential_blocked');
    expect(fallbackForError({ code: 'model_unavailable' }).scenario).toBe('model_unavailable');
    // 凭证拦截副标题
    expect(fallbackForError({ reason: 'forbidden_key' }).subtitle).toContain('隐私');
  });
});