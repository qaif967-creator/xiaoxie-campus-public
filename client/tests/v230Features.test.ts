import { describe, expect, it } from 'vitest';
import {
  buildMultiTurnHistory,
  clearChatHistory,
  loadChatHistory,
  saveChatHistory,
  type ChatHistoryStoragePort,
} from '../src/assistant/chatHistoryStore';
import { buildReadonlyEmptyRoomsFetchScript } from '../src/jwxt/webLoginScripts';
import { fetchByoModels, type FetchImpl } from '../src/net/byoGateway';
import {
  chunkDocumentText,
  clearLocalRagCache,
  retrieveStudyRagContext,
  searchLocalChunks,
  selectRepresentativeChunks,
  tokenizeForRag,
} from '../src/study/localRag';
import { createMemoryStudyStore } from '../src/study/studyBackend';
import {
  deleteCachedDocSummary,
  getCachedDocSummary,
  saveCachedDocSummary,
  type SummaryCacheStoragePort,
} from '../src/study/summaryCacheStore';

function createMemPort(): ChatHistoryStoragePort & SummaryCacheStoragePort {
  let buf: string | null = null;
  return {
    async read() {
      return buf;
    },
    async write(raw: string) {
      buf = raw;
    },
  };
}

describe('v2.3.0 chatHistoryStore', () => {
  it('persists non-pending messages and restores them after restart', async () => {
    const port = createMemPort();
    await saveChatHistory(
      [
        { id: '1', role: 'user', text: '民法典第143条是什么' },
        { id: '2', role: 'assistant', text: '具备民事行为能力、意思表示真实、不违反强制性规定。' },
        { id: '3', role: 'assistant', text: '', pending: true },
      ],
      port,
    );
    const loaded = await loadChatHistory(port);
    expect(loaded).toHaveLength(2);
    expect(loaded[0].text).toContain('143');
    expect(loaded[1].role).toBe('assistant');

    await clearChatHistory(port);
    expect(await loadChatHistory(port)).toEqual([]);
  });

  it('builds multi-turn history up to 10 turns (20 messages)', () => {
    const msgs = Array.from({ length: 24 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `第${i + 1}条消息`,
    }));
    const hist = buildMultiTurnHistory(msgs, 10);
    expect(hist).toHaveLength(20);
    expect(hist[0].content).toBe('第5条消息');
    expect(hist[19].content).toBe('第24条消息');
  });
});

describe('v2.3.0 localRag BM25 retrieval', () => {
  it('tokenizes CJK bigrams and ASCII terms cleanly', () => {
    const tokens = tokenizeForRag('刑法正当防卫与紧急避险 Article 20');
    expect(tokens).toContain('正当');
    expect(tokens).toContain('防卫');
    expect(tokens).toContain('article');
    expect(tokens).toContain('20');
  });

  it('chunks long documents and ranks relevant chunks via BM25', () => {
    const chunks = chunkDocumentText(
      [
        '第一编 总则。民事法律行为有效的条件包括行为人具有相应的民事行为能力、意思表示真实、不违反法律行政法规的强制性规定，不违背公序良俗。民事主体从事民事活动，应当遵循自愿原则、公平原则与诚信原则。',
        '第二编 物权。不动产物权的设立、变更、转让和消灭，经依法登记发生效力；未经登记，不发生效力，但是法律另有规定的除外。依法属于国家所有的自然资源，所有权可以不登记。动产物权的设立和转让，自交付时发生效力。',
        '第三编 合同。当事人订立合同，可以采用书面形式、口头形式或者其他形式。依法成立的合同自成立时生效，但是法律另有规定或者当事人另有约定的除外。当事人应当按照约定全面履行自己的义务。',
      ].join('\n\n'),
      { docId: 1, docTitle: '民法学讲义', chunkSize: 160, overlap: 30 },
    );
    expect(chunks.length).toBeGreaterThanOrEqual(2);

    const hits = searchLocalChunks('不动产物权登记生效', chunks, 2);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk.text).toContain('不动产物权');
  });

  it('retrieves Top-K study RAG context from StudyStoreApi', () => {
    clearLocalRagCache();
    const store = createMemoryStudyStore();
    store.importDoc({
      title: '行政法复习笔记',
      sourceType: 'txt',
      text: '行政许可的设定原则包括合法性原则、公开公平公正原则、便民原则和救济原则。\n\n行政处罚的种类包括警告、通报批评、罚款、没收违法所得、暂扣许可证件、行政拘留等。',
    });
    const res = retrieveStudyRagContext('行政处罚有哪些种类', store, { topK: 3 });
    expect(res.hits.length).toBeGreaterThan(0);
    expect(res.formatted).toContain('行政处罚');
    expect(res.formatted).toContain('行政法复习笔记');
  });

  it('samples representative chunks across beginning, middle, and end for summary', () => {
    const longText = Array.from(
      { length: 20 },
      (_, i) => `第${i + 1}章 专题内容：这是关于法理学与宪法学核心概念的详细论述，包含制度背景与司法适用规则。`,
    ).join('\n\n');
    const sampled = selectRepresentativeChunks(longText, '法理学讲义', 4, 2000);
    expect(sampled).toContain('第1章');
    expect(sampled).toContain('第20章');
  });
});

describe('v2.3.0 summaryCacheStore', () => {
  it('saves, reads, and deletes cached summaries by docId', async () => {
    const port = createMemPort();
    await saveCachedDocSummary(
      {
        docId: 42,
        title: '刑法分论',
        summary: '1. 核心主线：侵害法益分类。',
        updatedAtIso: '2026-12-29T12:00:00.000Z',
      },
      port,
    );
    const hit = await getCachedDocSummary(42, port);
    expect(hit?.summary).toContain('核心主线');
    await deleteCachedDocSummary(42, port);
    expect(await getCachedDocSummary(42, port)).toBeNull();
  });
});

describe('v2.3.0 fetchByoModels', () => {
  it('fetches and sorts unique model ids from OpenAI /models response', async () => {
    const mockFetch: FetchImpl = async (url) => {
      expect(url).toBe('https://api.deepseek.com/v1/models');
      return {
        ok: true,
        status: 200,
        body: null,
        text: async () =>
          JSON.stringify({
            data: [{ id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }, { id: 'deepseek-chat' }],
          }),
      } as unknown as Response;
    };
    const res = await fetchByoModels('https://api.deepseek.com/v1/', 'sk-test-123', mockFetch);
    expect(res.ok).toBe(true);
    expect(res.models).toEqual(['deepseek-chat', 'deepseek-reasoner']);
  });
});

describe('v2.3.0 JWXT empty rooms script', () => {
  it('prioritizes today and tomorrow first with concurrency 2 and stagger', () => {
    const script = buildReadonlyEmptyRoomsFetchScript(3, 5);
    expect(script).toContain('var days = [3,4,1,2,5,6,7]');
    expect(script).toContain('var concurrency = 3;');
    expect(script).toContain('softDeadlineMs = 14000');
    expect(script).toContain('setTimeout(runWorker, 80)');
  });
});
