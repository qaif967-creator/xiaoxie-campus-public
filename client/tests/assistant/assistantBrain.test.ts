import { describe, expect, it, vi } from 'vitest';
import { askAssistant, buildSystemPrompt } from '../../src/assistant/assistantBrain';

describe('assistantBrain', () => {
  it('本地意图优先直答且不走网络：学分/课表/空教室', async () => {
    const fetchImpl = vi.fn(() => {
      throw new Error('不应调用网络');
    });

    const creditReply = await askAssistant('我还差多少学分毕业', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(creditReply.source).toBe('local');
    expect(creditReply.text).toContain('150.5');
    expect(creditReply.text).toContain('163');
    expect(creditReply.text).toContain('13.5');
    expect(creditReply.card?.type).toBe('credit');

    const timetableReply = await askAssistant('我这周有哪些课', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(timetableReply.source).toBe('local');
    expect(timetableReply.card?.type).toBe('timetable');

    const roomReply = await askAssistant('三教有哪些空教室', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(roomReply.source).toBe('local');
    expect(roomReply.text).toContain('毓秀楼');
    expect(roomReply.card?.type).toBe('empty_room');

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('开放问题走电脑 new-api 网关并在失败时本地兜底', async () => {
    const gateway = {
      baseUrl: 'https://gateway.test/v1',
      apiKey: 'test-key',
      model: 'deepseek-v4.1-flash',
    };

    const okFetch = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '模拟AI回答：选课请先看培养方案。' } }],
      }),
    }));

    const aiReply = await askAssistant('图书馆附近有什么好吃的', {
      gateway,
      fetchImpl: okFetch as unknown as typeof fetch,
    });
    expect(aiReply.source).toBe('ai');
    expect(aiReply.text).toContain('模拟AI回答');
    expect(okFetch).toHaveBeenCalledTimes(1);

    const [calledUrl, calledInit] = okFetch.mock.calls[0] ?? [];
    expect(calledUrl).toBe('https://gateway.test/v1/chat/completions');
    expect((calledInit?.headers as Record<string, string> | undefined)?.Authorization).toBe(
      'Bearer test-key',
    );
    expect(String(calledInit?.body ?? '')).toContain('messages');

    const failFetch = vi.fn(async () => {
      throw new Error('network error');
    });

    const fallbackReply = await askAssistant('随便问个开放问题', {
      gateway,
      fetchImpl: failFetch as unknown as typeof fetch,
    });
    expect(fallbackReply.source).toBe('fallback');
    expect(fallbackReply.text).toContain('可以问');
  });

  it('构建系统提示包含本地摘要且未配置网关时直接兜底', async () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain('小獬');
    expect(prompt).toContain('本地数据 JSON =');
    expect(prompt).toContain('制度规定问题以官方条文为准');

    const noGatewayReply = await askAssistant('随便问个开放问题', {
      gateway: { baseUrl: '', apiKey: '' },
    });
    expect(noGatewayReply.source).toBe('fallback');
    expect(noGatewayReply.text).toContain('可以问');
  });
});
