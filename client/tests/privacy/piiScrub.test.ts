import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_KEYS,
  findForbiddenKeys,
  hasRawCredential,
  scrubAny,
  scrubText,
} from '../../src/privacy/piiScrub';

describe('手机出站 PII 脱敏（AC-13）', () => {
  it('7 条 PII 规则命中率 100% 且 10 位课程代码误伤率为 0', () => {
    const ctx = { name: '廖某某', studentNo: '2023107023' };
    const text =
      '本人廖某某，学号 2023107023，身份证 12345678901234567X，手机 13812345678，' +
      '邮箱 stu@example.com，编号 12345678901234，票据 CASTGC=ST-123456-abc，课程代码 0113510001。';
    const out = scrubText(text, ctx);

    // 7 条规则占位符全部命中
    const placeholders = ['[姓名]', '[学号]', '[证件号]', '[手机号]', '[邮箱]', '[长编号]', '[凭证已移除]'];
    let hits = 0;
    for (const p of placeholders) {
      if (out.includes(p)) hits += 1;
      expect(out, `应命中 ${p}`).toContain(p);
    }
    expect(hits / placeholders.length).toBe(1); // 100%

    // 原始敏感值全部消失
    for (const raw of ['廖某某', '2023107023', '12345678901234567X', '13812345678', 'stu@example.com', '12345678901234', 'CASTGC=ST-123456-abc']) {
      expect(out).not.toContain(raw);
    }
    // 10 位课程代码零误伤
    expect(out).toContain('0113510001');

    // 递归脱敏 tool_results 字符串值
    const obj = { data: { contact: '13999999999', note: '本人廖某某' }, items: ['邮箱 a@b.com'] };
    const scrubbed = scrubAny(obj, ctx) as typeof obj;
    expect(scrubbed.data.contact).toBe('[手机号]');
    expect(scrubbed.data.note).toContain('[姓名]');
    expect(scrubbed.items[0]).toContain('[邮箱]');

    expect(hasRawCredential('CASTGC=abc')).toBe(true);
    expect(hasRawCredential('普通文本')).toBe(false);
  });

  it('含凭证键名输入被云端拒绝率 100%', () => {
    // 5 个黑名单键 + 大小写变体 + 嵌套，全部必须被检出（与云端同集合 → 云端必拒）
    const samples: Array<{ obj: unknown; key: string }> = [
      { obj: { cookie: 'x' }, key: 'cookie' },
      { obj: { cookies: 'x' }, key: 'cookies' },
      { obj: { castgc: 'x' }, key: 'castgc' },
      { obj: { password: 'x' }, key: 'password' },
      { obj: { student_password: 'x' }, key: 'student_password' },
      { obj: { Cookie: 'x' }, key: 'Cookie' },
      { obj: { CASTGC: 'x' }, key: 'CASTGC' },
      { obj: { Password: 'x' }, key: 'Password' },
      { obj: { client_context: { password: 'x' } }, key: 'password' },
      { obj: { tool_results: [{ data: { CASTGC: 'x' } }] }, key: 'CASTGC' },
    ];
    let detected = 0;
    for (const s of samples) {
      const hits = findForbiddenKeys(s.obj);
      if (hits.length > 0) detected += 1;
      expect(hits.length, `应检出 ${s.key}`).toBeGreaterThan(0);
    }
    expect(detected / samples.length).toBe(1); // 100%
    expect(new Set(FORBIDDEN_KEYS).size).toBe(5);
    // 正常键不误报
    expect(findForbiddenKeys({ name: '课程', score: 88 })).toEqual([]);
  });
});