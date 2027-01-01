/**
 * 官方制度库离线向量化混合检索引擎（v2.5.0 / R-33）。
 *
 * - 纯 TypeScript、Hermes 零依赖（手写轻量 Base64 -> Int8Array 解码，不依赖 Buffer/atob）；
 * - 加载预计算的 client/assets/official_vectors.json（96 维 SVD/LSA Int8 量化 + 66 组西政同义词表）；
 * - 双通道 RRF 融合：
 *   1) 稠密向量余弦相似度（qVec · docVec / 127）；
 *   2) 西政同义词扩展 BM25（k1=1.5, b=0.75）+ 标题/条号加权；
 * - 全程离线、毫秒级、零网络与 API 费用。
 */
import officialPackJson from '../../assets/official_pack.json';
import officialVectorsJson from '../../assets/official_vectors.json';

export interface OfficialHybridHit {
  docId: string;
  title: string;
  articleNo: string;
  text: string;
  score: number;
  vectorScore: number;
  lexicalScore: number;
  matchSource: 'hybrid' | 'semantic' | 'keyword';
}

export interface LibraryServiceHit {
  id: string;
  name: string;
  category: string;
  description: string;
  entryUrl: string;
}

export interface LibraryNoticeHit {
  id: string;
  title: string;
  source: string;
  published: string;
  summary: string;
}

export interface LibrarySearchResult {
  docs: OfficialHybridHit[];
  services: LibraryServiceHit[];
  notices: LibraryNoticeHit[];
  matchedGroups: string[];
}

interface VectorAsset {
  version: number;
  dim: number;
  quantization: string;
  model: string;
  chunkCount: number;
  vocab: string[];
  idf: number[];
  projScales: number[];
  projB64: string;
  items: Array<{ id: string; docId: string; vecB64: string }>;
  synonyms: Record<string, string[]>;
}

interface RawPackDoc {
  id: number | string;
  title: string;
}

interface RawPackChunk {
  id: number | string;
  document_id: number | string;
  article_no?: string | null;
  chapter?: string | null;
  text: string;
}

interface RawPackService {
  id: number | string;
  name: string;
  category?: string | null;
  entry_url?: string | null;
  description?: string | null;
}

interface RawPackNotice {
  id: number | string;
  title: string;
  source?: string | null;
  published?: string | null;
  summary?: string | null;
}

interface RawPack {
  tables: {
    documents: RawPackDoc[];
    doc_chunks: RawPackChunk[];
    campus_services: RawPackService[];
    notices: RawPackNotice[];
  };
}

const STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个',
  '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好',
  '自己', '这', '那', '什么', '怎么', '如何', '请问', '帮我', '一下', '关于', '总结',
  '西南', '南政', '政法', '法大', '大学', '西南政法大学', '学校', '我校', '本办',
  '办法', '规定', '实施', '细则', '管理', '工作', '有关', '相关', '以及', '或者',
  '应当', '可以', '不得', '根据', '制定', '执行', '进行', '情况', '要求', '条件',
  '是否', '能否', '能拿', '会有', '会被', '需要', '申请', '办理', '多少', '怎样',
  '吗', '呢', '啊', '吧', '哦', '嘛',
]);

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i += 1) {
  B64_LUT[B64_CHARS.charCodeAt(i)] = i;
}

/** 轻量纯 JS Base64 → Int8Array（Hermes/Web 通用，不依赖 Node Buffer 或 atob）。 */
function decodeBase64ToInt8(b64: string): Int8Array {
  const clean = b64.replace(/=+$/, '');
  const len = clean.length;
  const outLen = (len * 3) >> 2;
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = B64_LUT[clean.charCodeAt(i)];
    const b = i + 1 < len ? B64_LUT[clean.charCodeAt(i + 1)] : 0;
    const c = i + 2 < len ? B64_LUT[clean.charCodeAt(i + 2)] : 0;
    const d = i + 3 < len ? B64_LUT[clean.charCodeAt(i + 3)] : 0;
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < outLen) out[p++] = (triple >> 16) & 0xff;
    if (p < outLen) out[p++] = (triple >> 8) & 0xff;
    if (p < outLen) out[p++] = triple & 0xff;
  }
  return new Int8Array(out.buffer, out.byteOffset, out.byteLength);
}

/** 与 tools/build_official_vectors.py 严格一致的中英文分词器。 */
export function tokenizeOfficialText(text: string): string[] {
  const normalized = (text || '')
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!normalized) return [];

  const tokens: string[] = [];
  const asciiMatches = normalized.match(/[a-z0-9_]{2,}/g);
  if (asciiMatches) {
    for (const w of asciiMatches) {
      if (!STOPWORDS.has(w)) tokens.push(w);
    }
  }
  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      if (run.length === 1) {
        if (!STOPWORDS.has(run)) tokens.push(run);
        continue;
      }
      for (let i = 0; i < run.length - 1; i += 1) {
        const bg = run.slice(i, i + 2);
        if (!STOPWORDS.has(bg)) tokens.push(bg);
      }
      if (run.length >= 2 && run.length <= 4 && !STOPWORDS.has(run)) {
        tokens.push(run);
      }
    }
  }
  return tokens;
}

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

function parseChineseInt(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw === '十') return 10;
  let total = 0;
  let cur = 0;
  for (const ch of raw) {
    if (ch === '百') {
      total += (cur || 1) * 100;
      cur = 0;
    } else if (ch === '十') {
      total += (cur || 1) * 10;
      cur = 0;
    } else if (ch in CN_DIGIT_MAP) {
      cur = CN_DIGIT_MAP[ch];
    } else {
      return null;
    }
  }
  return total + cur;
}

function extractArticleNumber(text: string): number | null {
  const m = text.match(/第\s*([0-9零一二两三四五六七八九十百]+)\s*条/);
  if (!m) return null;
  return parseChineseInt(m[1]);
}

interface HydratedIndex {
  dim: number;
  count: number;
  vocabIdx: Map<string, number>;
  idf: Float32Array;
  projScales: Float32Array;
  projInt8: Int8Array;
  docVecsInt8: Int8Array[];
  chunks: Array<{
    id: string;
    docId: string;
    title: string;
    titleLower: string;
    articleNo: string;
    articleNum: number | null;
    text: string;
    textLower: string;
    tf: Map<string, number>;
    dl: number;
  }>;
  df: Map<string, number>;
  avgdl: number;
  synonyms: Record<string, string[]>;
  services: RawPackService[];
  notices: RawPackNotice[];
}

let cachedIndex: HydratedIndex | null = null;

function getIndex(): HydratedIndex {
  if (cachedIndex) return cachedIndex;

  const vecAsset = officialVectorsJson as unknown as VectorAsset;
  const pack = officialPackJson as unknown as RawPack;
  const docTitleMap = new Map<string, string>();
  for (const d of pack.tables.documents) {
    docTitleMap.set(String(d.id), String(d.title ?? ''));
  }

  const vocabIdx = new Map<string, number>();
  for (let i = 0; i < vecAsset.vocab.length; i += 1) {
    vocabIdx.set(vecAsset.vocab[i], i);
  }

  const idf = Float32Array.from(vecAsset.idf);
  const projScales = Float32Array.from(vecAsset.projScales);
  const projInt8 = decodeBase64ToInt8(vecAsset.projB64);

  const vecById = new Map<string, Int8Array>();
  for (const item of vecAsset.items) {
    vecById.set(String(item.id), decodeBase64ToInt8(item.vecB64));
  }

  const chunks: HydratedIndex['chunks'] = [];
  const docVecsInt8: Int8Array[] = [];
  const df = new Map<string, number>();
  let totalLen = 0;

  for (const ch of pack.tables.doc_chunks) {
    const id = String(ch.id);
    const docId = String(ch.document_id);
    const title = docTitleMap.get(docId) ?? '未命名文档';
    const shortTitle = title.replace('西南政法大学', '');
    const articleNo = String(ch.article_no ?? '').trim();
    const text = String(ch.text ?? '').trim();
    const toks = tokenizeOfficialText(`${shortTitle} ${articleNo} ${text}`);
    const tf = new Map<string, number>();
    for (const t of toks) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    for (const t of tf.keys()) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
    const dl = Math.max(1, toks.length);
    totalLen += dl;

    chunks.push({
      id,
      docId,
      title,
      titleLower: title.toLowerCase(),
      articleNo,
      articleNum: extractArticleNumber(articleNo),
      text,
      textLower: text.toLowerCase(),
      tf,
      dl,
    });
    docVecsInt8.push(vecById.get(id) ?? new Int8Array(vecAsset.dim));
  }

  cachedIndex = {
    dim: vecAsset.dim,
    count: chunks.length,
    vocabIdx,
    idf,
    projScales,
    projInt8,
    docVecsInt8,
    chunks,
    df,
    avgdl: totalLen / Math.max(1, chunks.length),
    synonyms: vecAsset.synonyms ?? {},
    services: pack.tables.campus_services ?? [],
    notices: pack.tables.notices ?? [],
  };
  return cachedIndex;
}

export function getOfficialVectorMeta(): {
  model: string;
  dim: number;
  chunkCount: number;
  synonymGroups: number;
  quantization: string;
} {
  const vecAsset = officialVectorsJson as unknown as VectorAsset;
  return {
    model: vecAsset.model,
    dim: vecAsset.dim,
    chunkCount: vecAsset.chunkCount,
    synonymGroups: Object.keys(vecAsset.synonyms ?? {}).length,
    quantization: vecAsset.quantization,
  };
}

/** 识别查询命中的西政校园同义词概念组并扩展词元。 */
export function expandQueryWithSynonyms(query: string): {
  originalTokens: string[];
  expandedTokens: string[];
  matchedGroups: string[];
} {
  const idx = getIndex();
  const low = (query || '').toLowerCase();
  const originalTokens = tokenizeOfficialText(query);
  const matchedGroups: string[] = [];
  const extraTerms: string[] = [];

  for (const [groupKey, terms] of Object.entries(idx.synonyms)) {
    if (terms.some((t) => low.includes(t.toLowerCase()))) {
      matchedGroups.push(groupKey);
      extraTerms.push(groupKey, ...terms);
    }
  }

  const expandedTokens = extraTerms.length > 0 ? tokenizeOfficialText(extraTerms.join(' ')) : [];
  return { originalTokens, expandedTokens, matchedGroups };
}

/** 将用户自然语言查询投影到预计算 96 维 SVD 语义空间并 L2 归一化（离线、耗时 < 1ms）。 */
export function embedQueryOffline(query: string): Float32Array | null {
  const idx = getIndex();
  const { originalTokens, expandedTokens } = expandQueryWithSynonyms(query);
  if (originalTokens.length === 0 && expandedTokens.length === 0) return null;

  const origSet = new Set(originalTokens);
  const weights = new Map<string, number>();
  for (const t of originalTokens) {
    weights.set(t, (weights.get(t) ?? 0) + 1.0);
  }
  for (const t of expandedTokens) {
    if (!origSet.has(t) && !weights.has(t)) {
      weights.set(t, 0.45);
    }
  }

  const dim = idx.dim;
  const out = new Float32Array(dim);
  for (const [tok, w] of weights.entries()) {
    const j = idx.vocabIdx.get(tok);
    if (j === undefined) continue;
    const factor = (w * idx.idf[j] * idx.projScales[j]) / 127.0;
    const base = j * dim;
    for (let d = 0; d < dim; d += 1) {
      out[d] += factor * idx.projInt8[base + d];
    }
  }

  let sq = 0;
  for (let d = 0; d < dim; d += 1) sq += out[d] * out[d];
  if (sq < 1e-12) return null;
  const inv = 1.0 / Math.sqrt(sq);
  for (let d = 0; d < dim; d += 1) out[d] *= inv;
  return out;
}

/** 计算给定归一化查询向量与所有官方条文 Int8 向量的余弦相似度。 */
export function computeOfflineVectorScores(queryVec: Float32Array): Float32Array {
  const idx = getIndex();
  const scores = new Float32Array(idx.count);
  const dim = idx.dim;
  const inv127 = 1.0 / 127.0;
  for (let i = 0; i < idx.count; i += 1) {
    const v = idx.docVecsInt8[i];
    let dot = 0;
    for (let d = 0; d < dim; d += 1) {
      dot += queryVec[d] * v[d];
    }
    scores[i] = dot * inv127;
  }
  return scores;
}

/**
 * 双通道 RRF 混合检索官方制度条文：
 * 0.55 / (30 + vecRank) + 0.45 / (30 + bm25Rank) + 精确短语/条号加成。
 */
export function searchOfficialHybrid(query: string, limit = 6): OfficialHybridHit[] {
  const raw = typeof query === 'string' ? query.trim() : '';
  if (!raw || limit <= 0) return [];

  const idx = getIndex();
  const n = idx.count;
  const qLower = raw.toLowerCase();
  const { originalTokens, expandedTokens } = expandQueryWithSynonyms(raw);
  const origSet = new Set(originalTokens);
  const queryArticleNum = extractArticleNumber(raw);

  // 通道 1：稠密向量余弦相似度
  const qVec = embedQueryOffline(raw);
  const vecScores = qVec ? computeOfflineVectorScores(qVec) : new Float32Array(n);

  // 通道 2：同义词扩展 BM25 + 标题/条号/短语加权
  const bm25Scores = new Float32Array(n);
  const queryTerms = new Map<string, number>();
  for (const t of originalTokens) {
    if (!queryTerms.has(t)) queryTerms.set(t, 1.0);
  }
  for (const t of expandedTokens) {
    if (!queryTerms.has(t)) queryTerms.set(t, 0.55);
  }

  const k1 = 1.5;
  const b = 0.75;
  for (const [qt, boost] of queryTerms.entries()) {
    const dfT = idx.df.get(qt) ?? 0;
    if (dfT === 0) continue;
    const idfT = Math.log(1.0 + (n - dfT + 0.5) / (dfT + 0.5));
    for (let i = 0; i < n; i += 1) {
      const ch = idx.chunks[i];
      const f = ch.tf.get(qt) ?? 0;
      if (f > 0) {
        bm25Scores[i] +=
          boost * idfT * ((f * (k1 + 1.0)) / (f + k1 * (1.0 - b + (b * ch.dl) / idx.avgdl)));
      }
      if (ch.titleLower.includes(qt)) {
        bm25Scores[i] += boost * 0.45;
      }
    }
  }

  // 精确短语、标题直击与条号精确命中加成
  let singleExactTitleDocId: string | null = null;
  const exactTitleDocIds = new Set<string>();
  for (let i = 0; i < n; i += 1) {
    const ch = idx.chunks[i];
    if (qLower.length >= 2) {
      if (ch.titleLower.includes(qLower)) {
        bm25Scores[i] += 2.5;
        exactTitleDocIds.add(ch.docId);
      }
      if (ch.textLower.includes(qLower)) {
        bm25Scores[i] += 1.6;
      }
    }
    if (queryArticleNum !== null && ch.articleNum === queryArticleNum) {
      bm25Scores[i] += origSet.size > 0 ? 4.0 : 2.5;
    }
  }
  if (exactTitleDocIds.size === 1) {
    singleExactTitleDocId = Array.from(exactTitleDocIds)[0];
  }

  // 排名（RRF 融合）
  const indices = new Array<number>(n);
  for (let i = 0; i < n; i += 1) indices[i] = i;

  const vecOrder = indices.slice().sort((a, bIdx) => vecScores[bIdx] - vecScores[a]);
  const bm25Order = indices.slice().sort((a, bIdx) => bm25Scores[bIdx] - bm25Scores[a]);

  const vecRank = new Int32Array(n);
  const bm25Rank = new Int32Array(n);
  for (let r = 0; r < n; r += 1) {
    vecRank[vecOrder[r]] = r + 1;
    bm25Rank[bm25Order[r]] = r + 1;
  }

  const maxVec = vecOrder.length > 0 ? vecScores[vecOrder[0]] : 0;
  const maxBm25 = bm25Order.length > 0 ? bm25Scores[bm25Order[0]] : 0;
  // 若两者完全无信号，直接返回空数组，避免无关问题乱召回
  if (maxBm25 <= 0 && maxVec < 0.25) return [];

  const fused = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    // 若没有任何词法命中且向量相似度很低，不让噪声排前
    const baseRrf = 0.55 / (30 + vecRank[i]) + 0.45 / (30 + bm25Rank[i]);
    const exactBonus =
      (qLower.length >= 2 && idx.chunks[i].textLower.includes(qLower) ? 0.008 : 0) +
      (qLower.length >= 2 && idx.chunks[i].titleLower.includes(qLower) ? 0.01 : 0) +
      (queryArticleNum !== null && idx.chunks[i].articleNum === queryArticleNum ? 0.015 : 0);
    fused[i] = baseRrf + exactBonus;
  }

  const ranked = indices.sort((a, bIdx) => fused[bIdx] - fused[a]);
  const results: OfficialHybridHit[] = [];
  const docCount = new Map<string, number>();

  for (const i of ranked) {
    if (results.length >= limit) break;
    const ch = idx.chunks[i];
    const vScore = vecScores[i];
    const lScore = bm25Scores[i];
    if (lScore <= 0 && vScore < 0.3) continue;

    const maxPerDoc = singleExactTitleDocId === ch.docId ? limit : 3;
    const used = docCount.get(ch.docId) ?? 0;
    if (used >= maxPerDoc) continue;
    docCount.set(ch.docId, used + 1);

    const hasLex = lScore >= 0.45;
    const hasVec = vScore >= 0.22;
    const hasExact = qLower.length >= 2 && (ch.textLower.includes(qLower) || ch.titleLower.includes(qLower));
    const matchSource: OfficialHybridHit['matchSource'] =
      hasExact && hasVec
        ? 'hybrid'
        : hasExact || (hasLex && !hasVec)
          ? 'keyword'
          : 'semantic';

    results.push({
      docId: ch.docId,
      title: ch.title,
      articleNo: ch.articleNo,
      text: ch.text,
      score: Math.round(fused[i] * 10000) / 10000,
      vectorScore: Math.round(vScore * 1000) / 1000,
      lexicalScore: Math.round(lScore * 1000) / 1000,
      matchSource,
    });
  }

  return results;
}

/** 资料库顶部统一搜索：同时返回官方制度（向量混合）、校园服务、校园通知。 */
export function searchLibraryAll(query: string, limit = 8): LibrarySearchResult {
  const raw = typeof query === 'string' ? query.trim() : '';
  if (!raw) {
    return { docs: [], services: [], notices: [], matchedGroups: [] };
  }

  const idx = getIndex();
  const qLower = raw.toLowerCase();
  const { matchedGroups } = expandQueryWithSynonyms(raw);
  const docs = searchOfficialHybrid(raw, limit);

  const services: LibraryServiceHit[] = [];
  for (const s of idx.services) {
    const hay = `${s.name ?? ''} ${s.category ?? ''} ${s.description ?? ''}`.toLowerCase();
    if (hay.includes(qLower) || tokenizeOfficialText(raw).some((t) => hay.includes(t))) {
      services.push({
        id: String(s.id),
        name: String(s.name ?? ''),
        category: String(s.category ?? ''),
        description: String(s.description ?? ''),
        entryUrl: String(s.entry_url ?? ''),
      });
    }
    if (services.length >= 4) break;
  }

  const notices: LibraryNoticeHit[] = [];
  for (const nt of idx.notices) {
    const hay = `${nt.title ?? ''} ${nt.summary ?? ''}`.toLowerCase();
    if (hay.includes(qLower) || tokenizeOfficialText(raw).some((t) => hay.includes(t))) {
      notices.push({
        id: String(nt.id),
        title: String(nt.title ?? ''),
        source: String(nt.source ?? ''),
        published: String(nt.published ?? ''),
        summary: String(nt.summary ?? ''),
      });
    }
    if (notices.length >= 3) break;
  }

  return { docs, services, notices, matchedGroups };
}
