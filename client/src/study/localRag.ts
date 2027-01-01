/**
 * 本地离线分块 BM25 RAG 检索引擎（零外部依赖、零网络、毫秒级响应）。
 * - 将导入的学习资料按 ~420 字重叠分块，保留段落边界与文档溯源；
 * - 使用中英文混合分词（CJK 二元切词 + 英文/数字词元 + 停用词过滤）；
 * - 按 BM25（k1=1.5, b=0.75）+ 标题加权 + 短语精确命中排序返回 Top-K 切片。
 */
import type { StudyStoreApi } from './studyBackend';

export interface RagChunk {
  id: string;
  docId: number;
  docTitle: string;
  chunkIndex: number;
  text: string;
  tokens: string[];
}

export interface RagHit {
  chunk: RagChunk;
  score: number;
}

const STOPWORDS = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个',
  '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好',
  '自己', '这', '那', '什么', '怎么', '如何', '请问', '帮我', '一下', '关于', '总结',
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were',
]);

/** 中英文混合分词：中文生成 2-gram（短词补 1-gram），英文/数字提取完整小写词元。 */
export function tokenizeForRag(input: string): string[] {
  const normalized = (input || '')
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!normalized) return [];

  const tokens: string[] = [];

  // 1. 英文/数字词元（>=2 字符）
  const asciiMatches = normalized.match(/[a-z0-9_]{2,}/g);
  if (asciiMatches) {
    for (const w of asciiMatches) {
      if (!STOPWORDS.has(w)) tokens.push(w);
    }
  }

  // 2. 连续中文段落切 2-gram（单字词仅在无 2-gram 时保留）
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
      if (run.length <= 4 && !STOPWORDS.has(run)) {
        tokens.push(run);
      }
    }
  }

  return tokens;
}

/** 将长文本按段落与句末标点切分为 ~chunkSize 字的重叠块，避免硬截断句子。 */
export function chunkDocumentText(
  rawText: string,
  opts: {
    docId?: number;
    docTitle?: string;
    chunkSize?: number;
    overlap?: number;
    maxChunks?: number;
  } = {},
): RagChunk[] {
  const docId = opts.docId ?? 0;
  const docTitle = opts.docTitle ?? '未命名资料';
  const chunkSize = Math.max(160, opts.chunkSize ?? 420);
  const overlap = Math.min(Math.floor(chunkSize / 3), Math.max(0, opts.overlap ?? 80));
  const maxChunks = opts.maxChunks ?? 240;

  const cleaned = (rawText || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return [];

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const chunks: RagChunk[] = [];
  let buf = '';

  const flushChunk = (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 12) return;
    if (chunks.length >= maxChunks) return;
    const idx = chunks.length;
    chunks.push({
      id: `${docId}-${idx}`,
      docId,
      docTitle,
      chunkIndex: idx,
      text: trimmed,
      tokens: tokenizeForRag(trimmed),
    });
  };

  for (const para of paragraphs) {
    if (chunks.length >= maxChunks) break;
    if (buf.length === 0) {
      if (para.length <= chunkSize) {
        buf = para;
      } else {
        // 长段落按句号/换行/定长滑窗切分
        let cursor = 0;
        while (cursor < para.length && chunks.length < maxChunks) {
          let end = Math.min(para.length, cursor + chunkSize);
          if (end < para.length) {
            const slice = para.slice(cursor, end);
            const lastPunct = Math.max(
              slice.lastIndexOf('。'),
              slice.lastIndexOf('；'),
              slice.lastIndexOf('！'),
              slice.lastIndexOf('？'),
              slice.lastIndexOf('\n'),
              slice.lastIndexOf('. '),
            );
            if (lastPunct > chunkSize * 0.55) {
              end = cursor + lastPunct + 1;
            }
          }
          flushChunk(para.slice(cursor, end));
          if (end >= para.length) break;
          cursor = Math.max(cursor + 1, end - overlap);
        }
      }
      continue;
    }

    if (buf.length + 1 + para.length <= chunkSize) {
      buf = `${buf}\n${para}`;
    } else {
      flushChunk(buf);
      const tail = overlap > 0 ? buf.slice(-overlap).trim() : '';
      if (para.length <= chunkSize) {
        buf = tail ? `${tail}\n${para}` : para;
      } else {
        buf = '';
        let cursor = 0;
        while (cursor < para.length && chunks.length < maxChunks) {
          const end = Math.min(para.length, cursor + chunkSize);
          flushChunk(para.slice(cursor, end));
          if (end >= para.length) break;
          cursor = Math.max(cursor + 1, end - overlap);
        }
      }
    }
  }

  if (buf.trim().length > 0 && chunks.length < maxChunks) {
    flushChunk(buf);
  }

  return chunks;
}

/** BM25（k1=1.5, b=0.75）本地切片检索，支持标题加权与原始词组精确命中加分。 */
export function searchLocalChunks(
  query: string,
  chunks: RagChunk[],
  topK = 5,
): RagHit[] {
  if (!query.trim() || chunks.length === 0) return [];
  const qTokens = Array.from(new Set(tokenizeForRag(query)));
  if (qTokens.length === 0) return [];

  const N = chunks.length;
  const k1 = 1.5;
  const b = 0.75;

  let totalLen = 0;
  const df = new Map<string, number>();
  const tfPerChunk: Array<Map<string, number>> = [];

  for (const ch of chunks) {
    const len = Math.max(1, ch.tokens.length);
    totalLen += len;
    const tf = new Map<string, number>();
    for (const t of ch.tokens) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    tfPerChunk.push(tf);
    for (const t of tf.keys()) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }

  const avgdl = Math.max(1, totalLen / N);
  const qLower = query.trim().toLowerCase();
  const hits: RagHit[] = [];

  for (let i = 0; i < N; i += 1) {
    const ch = chunks[i];
    const tf = tfPerChunk[i];
    const dl = Math.max(1, ch.tokens.length);
    let score = 0;

    for (const qt of qTokens) {
      const freq = tf.get(qt) ?? 0;
      if (freq === 0) continue;
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * dl) / avgdl)));
    }

    if (score > 0) {
      // 标题包含查询词给予轻微加权
      const titleLower = ch.docTitle.toLowerCase();
      for (const qt of qTokens) {
        if (titleLower.includes(qt)) {
          score += 0.35;
        }
      }
      // 完整短语精确命中加分
      if (qLower.length >= 2 && ch.text.toLowerCase().includes(qLower)) {
        score += 1.2;
      }
      hits.push({ chunk: ch, score });
    }
  }

  hits.sort((a, bHit) => bHit.score - a.score);
  return hits.slice(0, Math.max(1, topK));
}

// 进程内分块缓存（按 docId + charCount 失效），避免每次提问重复分词
const chunkCache = new Map<string, RagChunk[]>();

export function clearLocalRagCache(): void {
  chunkCache.clear();
}

function getChunksForDoc(
  store: StudyStoreApi,
  docId: number,
  docTitle: string,
  charCount: number,
): RagChunk[] {
  const cacheKey = `${docId}:${charCount}`;
  const cached = chunkCache.get(cacheKey);
  if (cached) return cached;

  let chunks: RagChunk[] = [];
  const detail = store.getDocDetail(docId);
  if (detail && detail.rawText && detail.rawText.trim().length > 0) {
    chunks = chunkDocumentText(detail.rawText, {
      docId,
      docTitle: detail.title || docTitle,
      chunkSize: 420,
      overlap: 80,
    });
  } else {
    const items = store.listKnowledgeByDoc(docId);
    chunks = items.slice(0, 120).map((item, idx) => {
      const text = `${item.title}：${item.body}`.trim();
      return {
        id: `${docId}-k-${idx}`,
        docId,
        docTitle,
        chunkIndex: idx,
        text,
        tokens: tokenizeForRag(text),
      };
    });
  }

  if (chunkCache.size > 40) {
    const oldest = chunkCache.keys().next().value;
    if (oldest) chunkCache.delete(oldest);
  }
  chunkCache.set(cacheKey, chunks);
  return chunks;
}

/**
 * 面向小獬问答的本地 RAG 检索入口：
 * 从已导入学习资料中按 BM25 选出 Top-K 相关切片并拼装成紧凑上下文。
 */
export function retrieveStudyRagContext(
  query: string,
  store: StudyStoreApi,
  opts: { docId?: number; topK?: number; maxChars?: number } = {},
): { hits: RagHit[]; formatted: string } {
  const topK = opts.topK ?? 5;
  const maxChars = opts.maxChars ?? 1800;

  const docs = store.listDocs();
  if (!docs || docs.length === 0) {
    return { hits: [], formatted: '' };
  }

  const targetDocs =
    typeof opts.docId === 'number' ? docs.filter((d) => d.id === opts.docId) : docs.slice(0, 12);
  if (targetDocs.length === 0) {
    return { hits: [], formatted: '' };
  }

  const allChunks: RagChunk[] = [];
  for (const doc of targetDocs) {
    const docChunks = getChunksForDoc(store, doc.id, doc.title, doc.charCount);
    for (const c of docChunks) allChunks.push(c);
  }

  const hits = searchLocalChunks(query, allChunks, topK);
  if (hits.length === 0) {
    return { hits: [], formatted: '' };
  }

  const lines: string[] = [];
  let used = 0;
  for (const h of hits) {
    const snippet = h.chunk.text.replace(/\s+/g, ' ').slice(0, 360);
    const line = `【${h.chunk.docTitle} · 片段${h.chunk.chunkIndex + 1}】${snippet}`;
    if (used + line.length > maxChars && lines.length > 0) break;
    lines.push(line);
    used += line.length + 1;
  }

  return { hits, formatted: lines.join('\n') };
}

/**
 * 为「AI 总结」均匀抽样整份资料的代表性切片（覆盖开头/中段/结尾），
 * 避免只看前几百字漏掉后半本重点。
 */
export function selectRepresentativeChunks(
  rawText: string,
  docTitle: string,
  maxChunks = 8,
  maxTotalChars = 3400,
): string {
  const chunks = chunkDocumentText(rawText, {
    docTitle,
    chunkSize: 420,
    overlap: 40,
  });
  if (chunks.length === 0) return '';

  const picked: RagChunk[] = [];
  if (chunks.length <= maxChunks) {
    picked.push(...chunks);
  } else {
    for (let i = 0; i < maxChunks; i += 1) {
      const idx = Math.round((i * (chunks.length - 1)) / (maxChunks - 1));
      const candidate = chunks[idx];
      if (candidate && !picked.some((p) => p.id === candidate.id)) {
        picked.push(candidate);
      }
    }
  }

  const out: string[] = [];
  let used = 0;
  for (const ch of picked) {
    const block = `[片段 ${ch.chunkIndex + 1}/${chunks.length}] ${ch.text.replace(/\s+/g, ' ')}`;
    if (used + block.length > maxTotalChars && out.length > 0) break;
    out.push(block);
    used += block.length + 1;
  }
  return out.join('\n\n');
}
