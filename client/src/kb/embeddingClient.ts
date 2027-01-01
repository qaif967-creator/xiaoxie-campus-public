/**
 * 在线 Embedding 双轨客户端（v2.5.0 / R-33）。
 *
 * - 支持任意 OpenAI 兼容 POST {baseUrl}/embeddings 接口（出站经 PII 脱敏）；
 * - 若网关不支持 /embeddings（如 DeepSeek 返回 400/404/405/501）或网络异常：
 *   按 baseUrl 做会话级缓存并静默返回 null，自动降级离线向量混合检索，绝不弹窗报错。
 */
import { scrubAny } from '../privacy/piiScrub';
import { searchOfficialHybrid, type OfficialHybridHit } from './hybridSearch';

export type EmbeddingFetchImpl = (url: string, init?: RequestInit) => Promise<Response>;

const unsupportedBaseUrls = new Set<string>();

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl || '').trim().replace(/\/+$/, '');
}

export function clearEmbeddingUnsupportedCache(): void {
  unsupportedBaseUrls.clear();
}

export function isEmbeddingUnsupportedFor(baseUrl: string): boolean {
  return unsupportedBaseUrls.has(normalizeBaseUrl(baseUrl));
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-12 ? dot / denom : 0;
}

export interface RemoteEmbeddingOptions {
  fetchImpl?: EmbeddingFetchImpl;
  timeoutMs?: number;
  piiCtx?: { name?: string | null; studentNo?: string | null };
}

/** 请求 OpenAI 兼容 /embeddings 接口；不支持或失败时静默返回 null。 */
export async function fetchRemoteEmbeddings(
  baseUrl: string,
  apiKey: string,
  model: string,
  inputs: string[],
  opts: RemoteEmbeddingOptions = {},
): Promise<number[][] | null> {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const cleanKey = (apiKey || '').trim();
  const cleanModel = (model || '').trim() || 'text-embedding-3-small';
  if (!cleanBase || !cleanKey || inputs.length === 0) return null;
  if (unsupportedBaseUrls.has(cleanBase)) return null;

  const scrubbedInputs = inputs.map((s) => String(scrubAny(s, opts.piiCtx)));
  const fetchFn = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 6000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchFn(`${cleanBase}/embeddings`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: cleanModel,
        input: scrubbedInputs,
      }),
      signal: controller.signal,
    });

    if (res.status === 400 || res.status === 404 || res.status === 405 || res.status === 501) {
      unsupportedBaseUrls.add(cleanBase);
      return null;
    }
    if (!res.ok) {
      return null;
    }

    const body = (await res.json()) as {
      data?: Array<{ embedding?: number[]; index?: number }>;
    };
    if (!body || !Array.isArray(body.data) || body.data.length !== scrubbedInputs.length) {
      return null;
    }

    const sorted = body.data.slice().sort((x, y) => (x.index ?? 0) - (y.index ?? 0));
    const vectors: number[][] = [];
    for (const item of sorted) {
      if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
        return null;
      }
      vectors.push(item.embedding);
    }
    return vectors;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface HybridAsyncOptions extends RemoteEmbeddingOptions {
  baseUrl?: string;
  apiKey?: string;
  embeddingModel?: string;
  limit?: number;
}

/**
 * 双轨异步官方知识库混合检索：
 * - 先通过离线 Int8 向量 + 同义词 BM25 召回候选集；
 * - 若配置了在线 embedding 网关且支持 /embeddings，用远端向量对候选集二次语义重排（RRF 融合）；
 * - 任何失败或不支持均静默返回离线混合检索结果，绝不抛错。
 */
export async function searchOfficialHybridAsync(
  query: string,
  opts: HybridAsyncOptions = {},
): Promise<OfficialHybridHit[]> {
  const limit = opts.limit ?? 6;
  const offlineCandidates = searchOfficialHybrid(query, Math.max(limit * 2, 12));
  if (offlineCandidates.length === 0) return [];

  if (!opts.baseUrl || !opts.apiKey || isEmbeddingUnsupportedFor(opts.baseUrl)) {
    return offlineCandidates.slice(0, limit);
  }

  const batchInputs = [
    query,
    ...offlineCandidates.map((h) => `${h.title} ${h.articleNo} ${h.text.slice(0, 320)}`),
  ];
  const remoteVecs = await fetchRemoteEmbeddings(
    opts.baseUrl,
    opts.apiKey,
    opts.embeddingModel ?? 'text-embedding-3-small',
    batchInputs,
    opts,
  );
  if (!remoteVecs || remoteVecs.length !== batchInputs.length) {
    return offlineCandidates.slice(0, limit);
  }

  const qVec = remoteVecs[0];
  const scored = offlineCandidates.map((hit, idx) => {
    const sim = cosineSimilarity(qVec, remoteVecs[idx + 1]);
    return { hit, idx, sim };
  });

  const remoteOrder = scored.slice().sort((a, b) => b.sim - a.sim);
  const remoteRank = new Map<number, number>();
  for (let r = 0; r < remoteOrder.length; r += 1) {
    remoteRank.set(remoteOrder[r].idx, r + 1);
  }

  const fused = scored.map(({ hit, idx, sim }) => {
    const offR = idx + 1;
    const remR = remoteRank.get(idx) ?? offlineCandidates.length;
    const rrfScore = 0.5 / (25 + offR) + 0.5 / (25 + remR);
    return {
      ...hit,
      score: Math.round(rrfScore * 10000) / 10000,
      vectorScore: Math.round(sim * 1000) / 1000,
      matchSource: 'hybrid' as const,
    };
  });

  fused.sort((a, b) => b.score - a.score);
  return fused.slice(0, limit);
}
