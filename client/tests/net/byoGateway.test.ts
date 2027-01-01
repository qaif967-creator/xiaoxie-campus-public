import { describe, expect, it } from 'vitest';
import {
  BYO_API_KEY,
  BYO_CONFIG_KEY,
  buildByoChatRequest,
  byoChatStream,
  clearByoConfig,
  getByoApiKey,
  getByoConfig,
  saveByoConfig,
  type ByoConfig,
  type SecureStorePort,
} from '../../src/net/byoGateway';

function fakeStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  const writes: string[] = [];
  const port: SecureStorePort = {
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => { writes.push(k); map.set(k, v); },
    deleteItemAsync: async (k) => { map.delete(k); },
  };
  return { port, writes, dump: () => Object.fromEntries(map) };
}

const CFG: ByoConfig = { baseUrl: 'https://my-gateway.example.com/v1', model: 'my-model' };
const KEY = 'sk-BYO-USER-KEY-1234567890';

function sseResponse(frames: string): Response {
  const bytes = new TextEncoder().encode(frames);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('BYO-API 手机直连网关（AC-28 / R-28）', () => {
  it('BYO Key 只存 SecureStore 不进 SQLite 与云端', async () => {
    const { port, writes, dump } = fakeStore();
    const fetchOk: any = async (url: string) => {
      expect(url).toContain('my-gateway.example.com'); // 探活只发用户网关
      return new Response('{}', { status: 200 });
    };
    const res = await saveByoConfig(port, CFG, KEY, fetchOk);
    expect(res.ok).toBe(true);
    expect(res.keptOld).toBe(false);

    // 只写了两个 SecureStore 键，绝无其它存储写入（无 SQLite/云端 sink）
    expect(writes.sort()).toEqual([BYO_API_KEY, BYO_CONFIG_KEY].sort());
    expect(await getByoApiKey(port)).toBe(KEY);
    expect(await getByoConfig(port)).toEqual(CFG);
    expect(dump()[BYO_API_KEY]).toBe(KEY);

    // 清空后 Key 与配置都没了
    await clearByoConfig(port);
    expect(await getByoApiKey(port)).toBeNull();
    expect(await getByoConfig(port)).toBeNull();
  });

  it('探活失败保留旧配置且直连只发用户网关', async () => {
    const oldCfg: ByoConfig = { baseUrl: 'https://old.example.com/v1', model: 'old-model' };
    const { port, dump } = fakeStore({ [BYO_CONFIG_KEY]: JSON.stringify(oldCfg), [BYO_API_KEY]: 'sk-OLD' });
    const fetchFail: any = async () => new Response('{}', { status: 500 });
    const res = await saveByoConfig(port, CFG, KEY, fetchFail);
    expect(res.ok).toBe(false);
    expect(res.keptOld).toBe(true);
    // 旧配置原样保留
    expect(await getByoConfig(port)).toEqual(oldCfg);
    expect(await getByoApiKey(port)).toBe('sk-OLD');
    expect(dump()[BYO_API_KEY]).toBe('sk-OLD');

    // 直连请求 URL 只指向用户网关，绝不发云端
    const req = buildByoChatRequest(CFG, KEY, [{ role: 'user', content: '你好' }]);
    expect(req.url).toBe('https://my-gateway.example.com/v1/chat/completions');
    expect(req.url).not.toContain('43.136.53.73');
    expect(req.headers.Authorization).toBe(`Bearer ${KEY}`);

    // 手机直连流式对话：fetch 只调用户网关，SSE 解析出 delta/done
    const calledUrls: string[] = [];
    const frames =
      'event: delta\ndata: {"type":"delta","text":"你好"}\n\n' +
      'event: done\ndata: {"type":"done","finish_reason":"stop"}\n\n';
    const fetchChat: any = async (url: string) => {
      calledUrls.push(url);
      return sseResponse(frames);
    };
    const seen: string[] = [];
    const result = await byoChatStream(CFG, KEY, [{ role: 'user', content: '你好' }], fetchChat, (t) => seen.push(t));
    expect(calledUrls).toEqual(['https://my-gateway.example.com/v1/chat/completions']);
    expect(result.events).toBe(2);
    expect(seen).toEqual(['delta', 'done']);
  });
});