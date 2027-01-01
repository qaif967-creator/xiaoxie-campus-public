import { describe, expect, it } from 'vitest';
import {
  parseOpenAISseLine,
  probeGatewayDetailed,
  streamOpenAIChat,
} from '../../src/net/byoGateway';
import {
  askAssistantStream,
  buildRichSystemPrompt,
} from '../../src/assistant/assistantBrain';

function chunkedSseResponse(chunks: string[]): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(enc.encode(c));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('OpenAI 标准 SSE 真流式与动态本地检索（PRD 1.7.0 / R-28）', () => {
  it('解析 OpenAI delta、自定义 delta、[DONE] 与非流式整包', () => {
    expect(
      parseOpenAISseLine('data: {"choices":[{"delta":{"content":"你好"}}]}'),
    ).toEqual({ delta: '你好' });
    expect(
      parseOpenAISseLine('data: {"type":"delta","text":"世界"}'),
    ).toEqual({ delta: '世界' });
    expect(parseOpenAISseLine('data: [DONE]')).toEqual({ done: true });
    expect(parseOpenAISseLine(': keep-alive')).toEqual({});
    expect(parseOpenAISseLine('data: invalid-json')).toEqual({});
  });

  it('探活 /models 返回 404 时回退最小 chat 请求，401 返回可读中文原因', async () => {
    const called: string[] = [];
    const fallbackFetch: any = async (url: string) => {
      called.push(url);
      if (url.endsWith('/models')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
      });
    };
    const okRes = await probeGatewayDetailed(
      'https://gw.example.com/v1',
      'sk-test',
      'demo-model',
      fallbackFetch,
    );
    expect(okRes.ok).toBe(true);
    expect(called).toEqual([
      'https://gw.example.com/v1/models',
      'https://gw.example.com/v1/chat/completions',
    ]);

    const authFailFetch: any = async () => new Response('unauthorized', { status: 401 });
    const failRes = await probeGatewayDetailed(
      'https://gw.example.com/v1',
      'sk-bad',
      'demo-model',
      authFailFetch,
    );
    expect(failRes.ok).toBe(false);
    expect(failRes.errorMessage).toContain('401');
    expect(failRes.errorMessage).toContain('API Key');
  });

  it('streamOpenAIChat 逐块推送并支持 abort 停止保留已输出内容', async () => {
    const chunks: string[] = [];
    const mockFetch: any = async () =>
      chunkedSseResponse([
        'data: {"choices":[{"delta":{"content":"第一段"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"第二段"}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    const res = await streamOpenAIChat(
      { baseUrl: 'https://gw.example.com/v1', model: 'demo-model' },
      'sk-test',
      [{ role: 'user', content: '你好' }],
      { onDelta: (c) => chunks.push(c) },
      { fetchImpl: mockFetch, useXhr: false },
    );
    expect(res.ok).toBe(true);
    expect(chunks).toEqual(['第一段', '第二段']);
    expect(res.text).toBe('第一段第二段');

    const controller = new AbortController();
    const abortChunks: string[] = [];
    const slowFetch: any = async (_url: string, init?: RequestInit) => {
      const enc = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(streamCtrl) {
          streamCtrl.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"先出来"}}]}\n\n'));
          init?.signal?.addEventListener('abort', () => {
            streamCtrl.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          });
        },
      });
      return new Response(stream, { status: 200 });
    };
    const promise = streamOpenAIChat(
      { baseUrl: 'https://gw.example.com/v1', model: 'demo-model' },
      'sk-test',
      [{ role: 'user', content: '长回复' }],
      {
        onDelta: (c) => {
          abortChunks.push(c);
          controller.abort();
        },
      },
      { fetchImpl: slowFetch, signal: controller.signal, useXhr: false },
    );
    const abortRes = await promise;
    expect(abortRes.aborted).toBe(true);
    expect(abortChunks).toEqual(['先出来']);
    expect(abortRes.text).toBe('先出来');
  });

  it('askAssistantStream 动态检索官方制度并喂给模型（去身份 PII）', async () => {
    const prompt = buildRichSystemPrompt('转专业需要什么条件？');
    expect(prompt).toContain('官方制度条文');
    expect(prompt).not.toContain('2023107023');

    let capturedBody = '';
    const mockFetch: any = async (_url: string, init?: RequestInit) => {
      capturedBody = String(init?.body ?? '');
      return chunkedSseResponse([
        'data: {"choices":[{"delta":{"content":"根据学校规定，"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"可申请转专业。"}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    };

    const deltas: string[] = [];
    const reply = await askAssistantStream('转专业需要什么条件？', {
      gateway: {
        baseUrl: 'https://gw.example.com/v1',
        apiKey: 'sk-test',
        model: 'demo-model',
      },
      fetchImpl: mockFetch,
      onDelta: (c) => deltas.push(c),
    });

    expect(reply.source).toBe('ai');
    expect(reply.text).toBe('根据学校规定，可申请转专业。');
    expect(deltas.length).toBe(2);
    expect(capturedBody).toContain('官方制度条文');
    expect(capturedBody).not.toContain('2023107023');
  });
});
