/**
 * 自带 API 网关（BYO-API）手机直连（T-020 / R-28、AC-28，PRD 02 F-27 / 1.7.0）。
 *
 * 用户自填网关 Base URL/API Key/模型；Key 只存 expo-secure-store，绝不进 SQLite/AsyncStorage/云端。
 * 保存前探活校验，失败保留旧配置并返回具体中文原因；
 * 对话由手机直连用户网关真流式调用（OpenAI 标准 SSE + 自定义事件兼容），出站过 PII 脱敏。
 * Android React Native 原生 fetch 不支持 ReadableStream.getReader()，故原生环境改用 XHR onprogress 增量读取。
 */
import { scrubAny } from '../privacy/piiScrub';
import { SseStreamParser } from './sseStreamParser';

export const BYO_CONFIG_KEY = 'campus_byo_config';
export const BYO_API_KEY = 'campus_byo_api_key';

export interface ByoConfig {
  baseUrl: string;
  model: string;
  fallbackModel?: string;
}

export interface SecureStorePort {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

export interface ProbeDetailedResult {
  ok: boolean;
  status?: number;
  latencyMs?: number;
  errorMessage?: string;
}

export interface OpenAIStreamCallbacks {
  onDelta: (chunk: string) => void;
  onReasoning?: () => void;
}

export interface OpenAIStreamOptions {
  fetchImpl?: FetchImpl;
  signal?: AbortSignal;
  timeoutMs?: number;
  temperature?: number;
  piiCtx?: { name?: string | null; studentNo?: string | null };
  useXhr?: boolean;
}

export interface OpenAIStreamResult {
  ok: boolean;
  text: string;
  aborted: boolean;
  status?: number;
  errorMessage?: string;
}

export interface ParsedSseDelta {
  delta?: string;
  reasoning?: boolean;
  done?: boolean;
}

export interface BundledEnvGateway {
  baseUrl: string;
  apiKey: string;
  model: string;
  fallbackModel?: string;
}

/** 读取打包时由本地 gitignored `.env.local` 注入的个人网关配置（必须直接引用 process.env.EXPO_PUBLIC_* 以便 Metro 静态内联）。 */
export function getBundledEnvGateway(): BundledEnvGateway | null {
  const baseUrl = (process.env.EXPO_PUBLIC_GATEWAY_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.EXPO_PUBLIC_GATEWAY_API_KEY ?? '').trim();
  const model = (process.env.EXPO_PUBLIC_GATEWAY_MODEL ?? '').trim();
  const fallbackModel = (process.env.EXPO_PUBLIC_GATEWAY_FALLBACK_MODEL ?? '').trim();
  if (!baseUrl || !apiKey || !model) {
    return null;
  }
  return {
    baseUrl,
    apiKey,
    model,
    fallbackModel: fallbackModel || undefined,
  };
}

function isReactNativeRuntime(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof (navigator as { product?: string }).product === 'string' &&
    (navigator as { product?: string }).product === 'ReactNative'
  );
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function formatHttpError(status: number, bodySnippet = ''): string {
  const cleanSnippet = bodySnippet.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (status === 401 || status === 403) {
    return `HTTP ${status}：API Key 无效、已过期或无访问权限`;
  }
  if (status === 404) {
    return `HTTP 404：接口路径不存在，请检查地址末尾是否需要加上 /v1`;
  }
  if (status === 429) {
    return `HTTP 429：请求过于频繁或账户额度不足`;
  }
  if (status >= 500) {
    return `HTTP ${status}：模型服务端异常，请稍后重试`;
  }
  return cleanSnippet ? `HTTP ${status}：${cleanSnippet}` : `HTTP ${status}：请求失败`;
}

function formatNetworkError(err: unknown, timeoutMs: number): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (err instanceof Error && err.name === 'AbortError') {
    return `连接超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络或接口地址`;
  }
  if (/cleartext/i.test(msg)) {
    return '系统拦截了非加密 HTTP 请求，请改用 https:// 开头的接口地址';
  }
  if (/network request failed|failed to fetch|load failed/i.test(msg)) {
    return '网络不可达，请检查手机网络、代理设置或接口地址是否正确';
  }
  return msg ? `连接失败：${msg.slice(0, 100)}` : '连接失败，请检查网络与接口地址';
}

export async function getByoConfig(store: SecureStorePort): Promise<ByoConfig | null> {
  const raw = await store.getItemAsync(BYO_CONFIG_KEY);
  if (!raw) return null;
  try {
    const cfg = JSON.parse(raw);
    if (typeof cfg.baseUrl === 'string' && typeof cfg.model === 'string') return cfg as ByoConfig;
    return null;
  } catch {
    return null;
  }
}

export async function getByoApiKey(store: SecureStorePort): Promise<string | null> {
  return store.getItemAsync(BYO_API_KEY);
}

/** 探活：GET {baseUrl}/models 带 Bearer，2xx 即通。 */
export async function probeGateway(
  baseUrl: string,
  apiKey: string,
  fetchImpl: FetchImpl
): Promise<boolean> {
  try {
    const resp = await fetchImpl(normalizeBaseUrl(baseUrl) + '/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    return resp.status >= 200 && resp.status < 300;
  } catch {
    return false;
  }
}

/**
 * 详细探活：先 GET /models；若遇 404/405 且提供了模型名，回退一次最小 POST /chat/completions。
 * 失败时返回明确中文原因供设置页展示。
 */
export async function probeGatewayDetailed(
  baseUrl: string,
  apiKey: string,
  model: string,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 10000
): Promise<ProbeDetailedResult> {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetchImpl(`${cleanBase}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;

    if (resp.status >= 200 && resp.status < 300) {
      return { ok: true, status: resp.status, latencyMs };
    }

    if ((resp.status === 404 || resp.status === 405) && model.trim().length > 0) {
      const chatResp = await fetchImpl(`${cleanBase}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: model.trim(),
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
          stream: false,
        }),
        signal: controller.signal,
      });
      const totalLatency = Date.now() - start;
      if (chatResp.status >= 200 && chatResp.status < 300) {
        return { ok: true, status: chatResp.status, latencyMs: totalLatency };
      }
      const errBody = await chatResp.text().catch(() => '');
      return {
        ok: false,
        status: chatResp.status,
        latencyMs: totalLatency,
        errorMessage: formatHttpError(chatResp.status, errBody),
      };
    }

    const errBody = await resp.text().catch(() => '');
    return {
      ok: false,
      status: resp.status,
      latencyMs,
      errorMessage: formatHttpError(resp.status, errBody),
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      errorMessage: formatNetworkError(err, timeoutMs),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 保存 BYO 配置：先探活，成功才写 SecureStore（config + key）；失败保留旧配置不覆盖。
 * Key 与 config 只写 SecureStore，绝不写 SQLite/云端。
 */
export async function saveByoConfig(
  store: SecureStorePort,
  cfg: ByoConfig,
  apiKey: string,
  fetchImpl: FetchImpl
): Promise<{ ok: boolean; keptOld: boolean; errorMessage?: string; latencyMs?: number }> {
  const probe = await probeGatewayDetailed(cfg.baseUrl, apiKey, cfg.model, fetchImpl);
  if (!probe.ok) {
    return {
      ok: false,
      keptOld: true,
      errorMessage: probe.errorMessage,
      latencyMs: probe.latencyMs,
    };
  }
  await store.setItemAsync(BYO_CONFIG_KEY, JSON.stringify(cfg));
  await store.setItemAsync(BYO_API_KEY, apiKey);
  return { ok: true, keptOld: false, latencyMs: probe.latencyMs };
}

export async function clearByoConfig(store: SecureStorePort): Promise<void> {
  await store.deleteItemAsync(BYO_CONFIG_KEY);
  await store.deleteItemAsync(BYO_API_KEY);
}

export interface ByoChatRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** 构造手机直连用户网关的 chat 请求（出站 messages 过 PII 脱敏；URL 只指向用户网关）。 */
export function buildByoChatRequest(
  cfg: ByoConfig,
  apiKey: string,
  messages: Array<{ role: string; content: string }>,
  piiCtx: { name?: string | null; studentNo?: string | null } = {},
  temperature = 0.3
): ByoChatRequest {
  const scrubbed = scrubAny(messages, piiCtx);
  return {
    url: normalizeBaseUrl(cfg.baseUrl) + '/chat/completions',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ model: cfg.model, messages: scrubbed, stream: true, temperature }),
  };
}

/**
 * 解析单行 OpenAI SSE 文本，同时兼容自定义事件（{"type":"delta","text":"..."}）。
 */
export function parseOpenAISseLine(rawLine: string): ParsedSseDelta {
  const line = rawLine.trim();
  if (!line || line.startsWith(':') || line.startsWith('event:') || line.startsWith('id:') || line.startsWith('retry:')) {
    return {};
  }
  if (!line.startsWith('data:')) {
    return {};
  }
  const payload = line.slice(5).trim();
  if (!payload) return {};
  if (payload === '[DONE]') {
    return { done: true };
  }
  try {
    const json = JSON.parse(payload) as {
      type?: unknown;
      text?: unknown;
      choices?: Array<{
        delta?: {
          content?: unknown;
          reasoning?: unknown;
          reasoning_content?: unknown;
        };
        message?: { content?: unknown };
        finish_reason?: unknown;
      }>;
    };
    const deltaObj = json?.choices?.[0]?.delta;
    const deltaContent = deltaObj?.content;
    if (typeof deltaContent === 'string' && deltaContent.length > 0) {
      return { delta: deltaContent };
    }
    if (
      (typeof deltaObj?.reasoning === 'string' && deltaObj.reasoning.length > 0) ||
      (typeof deltaObj?.reasoning_content === 'string' && deltaObj.reasoning_content.length > 0)
    ) {
      return { reasoning: true };
    }
    if (json?.type === 'delta' && typeof json.text === 'string' && json.text.length > 0) {
      return { delta: json.text };
    }
    if (json?.type === 'done') {
      return { done: true };
    }
    const msgContent = json?.choices?.[0]?.message?.content;
    if (typeof msgContent === 'string' && msgContent.length > 0) {
      return { delta: msgContent, done: true };
    }
    if (json?.choices?.[0]?.finish_reason === 'stop') {
      return { done: true };
    }
    return {};
  } catch {
    return {};
  }
}

function extractWholeJsonReply(rawText: string): string | null {
  try {
    const json = JSON.parse(rawText) as {
      choices?: Array<{ message?: { content?: unknown }; delta?: { content?: unknown } }>;
    };
    const content = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.delta?.content;
    return typeof content === 'string' && content.trim().length > 0 ? content : null;
  } catch {
    return null;
  }
}

function streamViaXhr(
  req: ByoChatRequest,
  callbacks: OpenAIStreamCallbacks,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<OpenAIStreamResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let consumed = 0;
    let lineBuf = '';
    let fullText = '';
    let settled = false;
    let sawSseData = false;
    let aborted = false;

    const finish = (result: OpenAIStreamResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve(result);
    };

    const consumeIncremental = (flush = false) => {
      const responseText = xhr.responseText || '';
      if (responseText.length > consumed) {
        lineBuf += responseText.slice(consumed);
        consumed = responseText.length;
      }
      const lines = lineBuf.split('\n');
      lineBuf = flush ? '' : lines.pop() ?? '';
      for (const rawLine of lines) {
        const trimmed = rawLine.replace(/\r$/, '');
        if (trimmed.trim().startsWith('data:')) {
          sawSseData = true;
        }
        const parsed = parseOpenAISseLine(trimmed);
        if (parsed.reasoning) {
          callbacks.onReasoning?.();
        }
        if (parsed.delta) {
          fullText += parsed.delta;
          callbacks.onDelta(parsed.delta);
        }
      }
    };

    const onAbort = signal
      ? () => {
          aborted = true;
          try {
            xhr.abort();
          } catch {
            // 忽略重复 abort
          }
          finish({ ok: false, text: fullText, aborted: true });
        }
      : null;

    if (signal?.aborted) {
      finish({ ok: false, text: '', aborted: true });
      return;
    }
    if (signal && onAbort) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      try {
        xhr.abort();
      } catch {
        // 忽略
      }
      finish({
        ok: false,
        text: fullText,
        aborted: false,
        errorMessage: `回复超时（${Math.round(timeoutMs / 1000)} 秒），请稍后重试`,
      });
    }, timeoutMs);

    xhr.open('POST', req.url, true);
    for (const [key, val] of Object.entries(req.headers)) {
      xhr.setRequestHeader(key, val);
    }

    xhr.onprogress = () => {
      if (aborted || xhr.status < 200 || xhr.status >= 300) return;
      consumeIncremental(false);
    };

    xhr.onload = () => {
      if (aborted) return;
      if (xhr.status < 200 || xhr.status >= 300) {
        finish({
          ok: false,
          text: fullText,
          aborted: false,
          status: xhr.status,
          errorMessage: formatHttpError(xhr.status, xhr.responseText || ''),
        });
        return;
      }
      consumeIncremental(true);
      if (!fullText && !sawSseData) {
        const whole = extractWholeJsonReply(xhr.responseText || '');
        if (whole) {
          fullText = whole;
          callbacks.onDelta(whole);
        }
      }
      if (!fullText) {
        finish({
          ok: false,
          text: '',
          aborted: false,
          status: xhr.status,
          errorMessage: '模型返回了空内容，请检查模型名称或稍后重试',
        });
        return;
      }
      finish({ ok: true, text: fullText, aborted: false, status: xhr.status });
    };

    xhr.onerror = () => {
      if (aborted) return;
      finish({
        ok: false,
        text: fullText,
        aborted: false,
        errorMessage: '网络不可达，请检查手机网络或 API 地址',
      });
    };

    xhr.onabort = () => {
      if (aborted) {
        finish({ ok: false, text: fullText, aborted: true });
      }
    };

    xhr.send(req.body);
  });
}

/**
 * 手机直连 OpenAI 兼容 API 真流式对话：
 * - React Native 原生环境（Android/iOS）自动走 XHR onprogress 增量解析，绕开 Hermes fetch 无 getReader() 的限制；
 * - Web 浏览器与注入 fetchImpl 的测试走 ReadableStream / 整包兜底。
 */
export async function streamOpenAIChat(
  cfg: ByoConfig,
  apiKey: string,
  messages: Array<{ role: string; content: string }>,
  callbacks: OpenAIStreamCallbacks,
  opts: OpenAIStreamOptions = {}
): Promise<OpenAIStreamResult> {
  const timeoutMs = opts.timeoutMs ?? 45000;
  const req = buildByoChatRequest(cfg, apiKey, messages, opts.piiCtx, opts.temperature ?? 0.3);

  const shouldUseXhr =
    opts.useXhr ?? (!opts.fetchImpl && isReactNativeRuntime() && typeof XMLHttpRequest !== 'undefined');
  if (shouldUseXhr) {
    return streamViaXhr(req, callbacks, timeoutMs, opts.signal);
  }

  const fetchFn = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  let userAborted = false;
  const onExternalAbort = () => {
    userAborted = true;
    controller.abort();
  };
  if (opts.signal) {
    if (opts.signal.aborted) {
      return { ok: false, text: '', aborted: true };
    }
    opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let fullText = '';
  let sawSseData = false;

  try {
    const resp = await fetchFn(req.url, {
      method: 'POST',
      headers: req.headers,
      body: req.body,
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        text: '',
        aborted: false,
        status: resp.status,
        errorMessage: formatHttpError(resp.status, errText),
      };
    }

    const reader = resp.body && typeof resp.body.getReader === 'function' ? resp.body.getReader() : null;
    if (!reader) {
      const rawText = await resp.text();
      const lines = rawText.split('\n');
      for (const line of lines) {
        if (line.trim().startsWith('data:')) sawSseData = true;
        const parsed = parseOpenAISseLine(line);
        if (parsed.reasoning) {
          callbacks.onReasoning?.();
        }
        if (parsed.delta) {
          fullText += parsed.delta;
          callbacks.onDelta(parsed.delta);
        }
      }
      if (!fullText && !sawSseData) {
        const whole = extractWholeJsonReply(rawText);
        if (whole) {
          fullText = whole;
          callbacks.onDelta(whole);
        }
      }
    } else {
      const decoder = new TextDecoder('utf-8');
      let lineBuf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          lineBuf += decoder.decode(value, { stream: true });
          const lines = lineBuf.split('\n');
          lineBuf = lines.pop() ?? '';
          for (const rawLine of lines) {
            const trimmed = rawLine.replace(/\r$/, '');
            if (trimmed.trim().startsWith('data:')) sawSseData = true;
            const parsed = parseOpenAISseLine(trimmed);
            if (parsed.reasoning) {
              callbacks.onReasoning?.();
            }
            if (parsed.delta) {
              fullText += parsed.delta;
              callbacks.onDelta(parsed.delta);
            }
          }
        }
      }
      lineBuf += decoder.decode();
      if (lineBuf.trim().length > 0) {
        const trimmed = lineBuf.replace(/\r$/, '');
        if (trimmed.trim().startsWith('data:')) sawSseData = true;
        const parsed = parseOpenAISseLine(trimmed);
        if (parsed.reasoning) {
          callbacks.onReasoning?.();
        }
        if (parsed.delta) {
          fullText += parsed.delta;
          callbacks.onDelta(parsed.delta);
        }
      }
    }

    if (!fullText) {
      return {
        ok: false,
        text: '',
        aborted: false,
        status: resp.status,
        errorMessage: '模型返回了空内容，请检查模型名称或稍后重试',
      };
    }
    return { ok: true, text: fullText, aborted: false, status: resp.status };
  } catch (err) {
    if (userAborted) {
      return { ok: false, text: fullText, aborted: true };
    }
    return {
      ok: false,
      text: fullText,
      aborted: false,
      errorMessage: formatNetworkError(err, timeoutMs),
    };
  } finally {
    clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * 手机直连用户网关流式对话（保留旧签名供自定义 8 事件 SSE 单测兼容）。
 */
export async function byoChatStream(
  cfg: ByoConfig,
  apiKey: string,
  messages: Array<{ role: string; content: string }>,
  fetchImpl: FetchImpl,
  onEvent: (type: string, data: Record<string, unknown>) => void,
  piiCtx: { name?: string | null; studentNo?: string | null } = {}
): Promise<{ events: number; terminated: boolean }> {
  const req = buildByoChatRequest(cfg, apiKey, messages, piiCtx);
  const resp = await fetchImpl(req.url, { method: 'POST', headers: req.headers, body: req.body });
  if (!resp.ok || !resp.body) {
    return { events: 0, terminated: true };
  }
  const parser = new SseStreamParser();
  const reader = resp.body.getReader();
  let count = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const evs = parser.pushBytes(value);
    for (const e of evs) {
      count += 1;
      onEvent(e.type, e.data);
    }
    if (parser.isTerminated) break;
  }
  for (const e of parser.finish()) {
    count += 1;
    onEvent(e.type, e.data);
  }
  return { events: count, terminated: parser.isTerminated };
}

export interface FetchModelsResult {
  ok: boolean;
  models: string[];
  errorMessage?: string;
}

/**
 * 拉取 OpenAI 兼容接口的可用模型列表（GET ${baseUrl}/models），
 * 让用户直接点选模型名称，避免手打拼写错误。
 */
export async function fetchByoModels(
  baseUrl: string,
  apiKey: string,
  fetchImpl: FetchImpl = fetch,
  timeoutMs = 12000,
): Promise<FetchModelsResult> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanKey = apiKey.trim();
  if (!/^https?:\/\//i.test(cleanBase)) {
    return { ok: false, models: [], errorMessage: '请先填写以 http:// 或 https:// 开头的 API 地址' };
  }
  if (!cleanKey) {
    return { ok: false, models: [], errorMessage: '请先填写 API Key' };
  }
  const url = `${cleanBase}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        ok: false,
        models: [],
        errorMessage: formatHttpError(resp.status, errText),
      };
    }
    const raw = await resp.text();
    const parsed = JSON.parse(raw) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string; name?: string } | string>;
    };
    const ids: string[] = [];
    if (Array.isArray(parsed.data)) {
      for (const item of parsed.data) {
        if (item && typeof item.id === 'string' && item.id.trim()) {
          ids.push(item.id.trim());
        }
      }
    } else if (Array.isArray(parsed.models)) {
      for (const item of parsed.models) {
        if (typeof item === 'string' && item.trim()) {
          ids.push(item.trim());
        } else if (item && typeof item === 'object') {
          const id = (item.id || item.name || '').trim();
          if (id) ids.push(id);
        }
      }
    }
    const unique = Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
    if (unique.length === 0) {
      return {
        ok: false,
        models: [],
        errorMessage: '该接口未返回模型列表，可直接点选下方常用模型或手动输入',
      };
    }
    return { ok: true, models: unique };
  } catch (err) {
    return {
      ok: false,
      models: [],
      errorMessage: formatNetworkError(err, timeoutMs),
    };
  } finally {
    clearTimeout(timer);
  }
}

const NON_CHAT_MODEL_RE = /(embedding|embed|rerank|whisper|tts|dall-e|image|vision-preview|moderation|audio|realtime|bge-|text-embedding)/i;
const PREFERRED_CHAT_MODELS = [
  'deepseek-chat',
  'deepseek-v3',
  'qwen-plus',
  'qwen-turbo',
  'glm-4-flash',
  'glm-4-air',
  'gpt-4o-mini',
  'gpt-4o',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
  'moonshot-v1-8k',
  'kimi-k2',
];

/** 根据常见服务商域名推断默认对话模型名称，用户只需填 API 地址 + Key 即可直接开用。 */
export function inferDefaultModelFromBaseUrl(baseUrl: string): string {
  const lower = (baseUrl || '').trim().toLowerCase();
  if (lower.includes('deepseek')) return 'deepseek-chat';
  if (lower.includes('dashscope.aliyuncs.com')) return 'qwen-plus';
  if (lower.includes('bigmodel.cn')) return 'glm-4-flash';
  if (lower.includes('moonshot.cn')) return 'moonshot-v1-8k';
  if (lower.includes('siliconflow')) return 'deepseek-ai/DeepSeek-V3';
  if (lower.includes('generativelanguage.googleapis.com')) return 'gemini-2.0-flash';
  if (lower.includes('openrouter.ai')) return 'deepseek/deepseek-chat';
  if (lower.includes('volces.com') || lower.includes('ark.cn-beijing')) return 'doubao-1-5-pro-32k-250115';
  return 'gpt-4o-mini';
}

/**
 * 自动解析最适合的模型名称：
 * 1) 若用户手填了模型名，直接采用；
 * 2) 若留空，先尝试拉取 /models 并按主流对话模型优先级自动挑选；
 * 3) 若服务商不支持 /models，按域名智能推断默认对话模型。
 */
export async function resolveBestModelForGateway(
  baseUrl: string,
  apiKey: string,
  explicitModel = '',
  fetchImpl: FetchImpl = fetch,
): Promise<{ model: string; availableModels: string[]; autoDetected: boolean }> {
  const trimmed = explicitModel.trim();
  if (trimmed) {
    return { model: trimmed, availableModels: [], autoDetected: false };
  }
  const fetched = await fetchByoModels(baseUrl, apiKey, fetchImpl, 8000);
  if (fetched.ok && fetched.models.length > 0) {
    const chatCandidates = fetched.models.filter((m) => !NON_CHAT_MODEL_RE.test(m));
    const pool = chatCandidates.length > 0 ? chatCandidates : fetched.models;
    for (const pref of PREFERRED_CHAT_MODELS) {
      const exact = pool.find((m) => m.toLowerCase() === pref);
      if (exact) return { model: exact, availableModels: fetched.models, autoDetected: true };
    }
    for (const pref of PREFERRED_CHAT_MODELS) {
      const partial = pool.find((m) => m.toLowerCase().includes(pref));
      if (partial) return { model: partial, availableModels: fetched.models, autoDetected: true };
    }
    return { model: pool[0], availableModels: fetched.models, autoDetected: true };
  }
  return {
    model: inferDefaultModelFromBaseUrl(baseUrl),
    availableModels: [],
    autoDetected: true,
  };
}
