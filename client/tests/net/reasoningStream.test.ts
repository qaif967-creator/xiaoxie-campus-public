import { describe, expect, it, vi } from 'vitest';
import { parseOpenAISseLine, streamOpenAIChat } from '../../src/net/byoGateway';
import { askAssistantStream } from '../../src/assistant/assistantBrain';

describe('SSE 思考态与主备模型回退（v1.8.0）', () => {
  it('parseOpenAISseLine 识别 delta.reasoning 且不污染正文', () => {
    const r1 = parseOpenAISseLine(
      'data: {"choices":[{"delta":{"reasoning":"thinking..."}}]}',
    );
    expect(r1).toEqual({ reasoning: true });
    expect(r1.delta).toBeUndefined();

    const r2 = parseOpenAISseLine(
      'data: {"choices":[{"delta":{"reasoning_content":"analyzing"}}]}',
    );
    expect(r2).toEqual({ reasoning: true });

    const r3 = parseOpenAISseLine(
      'data: {"choices":[{"delta":{"content":"正常"}}]}',
    );
    expect(r3).toEqual({ delta: '正常' });
  });

  it('streamOpenAIChat 遇到 reasoning 分片触发 onReasoning 并仅拼接正文', async () => {
    const sse = [
      'data: {"choices":[{"delta":{"reasoning":"Step 1"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"世界"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    const onReasoning = vi.fn();
    const chunks: string[] = [];
    const mockFetch = async () =>
      new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });

    const res = await streamOpenAIChat(
      { baseUrl: 'https://mock.example.com/v1', model: 'deepseek-v4.1-flash' },
      'sk-test',
      [{ role: 'user', content: 'hi' }],
      { onDelta: (c) => chunks.push(c), onReasoning },
      { fetchImpl: mockFetch, useXhr: false },
    );

    expect(res.ok).toBe(true);
    expect(res.text).toBe('你好世界');
    expect(chunks.join('')).toBe('你好世界');
    expect(onReasoning).toHaveBeenCalledTimes(1);
  });

  it('askAssistantStream 主模型失败时自动回退备选模型', async () => {
    const calledModels: string[] = [];
    const mockFetch = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      calledModels.push(String(body.model));
      if (body.model === 'primary-bad') {
        return new Response('bad gateway', { status: 502 });
      }
      return new Response('data: {"choices":[{"delta":{"content":"备选回复成功"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const reply = await askAssistantStream('你好呀', {
      gateway: {
        baseUrl: 'https://mock.example.com/v1',
        apiKey: 'sk-test',
        model: 'primary-bad',
        fallbackModel: 'glm',
      },
      fetchImpl: mockFetch as typeof fetch,
      onDelta: () => {},
    });

    expect(calledModels).toEqual(['primary-bad', 'glm']);
    expect(reply.source).toBe('ai');
    expect(reply.text).toBe('备选回复成功');
  });
});
