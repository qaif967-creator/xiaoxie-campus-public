import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRichSystemPrompt } from '../src/assistant/assistantBrain';
import { answerLocal } from '../src/assistant/localAnswer';
import {
  clearEmbeddingUnsupportedCache,
  cosineSimilarity,
  fetchRemoteEmbeddings,
  isEmbeddingUnsupportedFor,
  searchOfficialHybridAsync,
} from '../src/kb/embeddingClient';
import {
  embedQueryOffline,
  expandQueryWithSynonyms,
  getOfficialVectorMeta,
  searchLibraryAll,
  searchOfficialHybrid,
} from '../src/kb/hybridSearch';

const CLIENT_ROOT = path.resolve(__dirname, '..');

describe('v2.5.0 路线 A 精简与官方知识库向量化混合检索', () => {
  it('official_vectors.json 体积 < 500 KB、维度 96 且覆盖全部 664 条官方条款', () => {
    const vecPath = path.join(CLIENT_ROOT, 'assets', 'official_vectors.json');
    const stat = fs.statSync(vecPath);
    expect(stat.size).toBeLessThan(500 * 1024);

    const meta = getOfficialVectorMeta();
    expect(meta.dim).toBe(96);
    expect(meta.quantization).toBe('int8');
    expect(meta.chunkCount).toBe(664);
    expect(meta.synonymGroups).toBeGreaterThanOrEqual(60);

    const qVec = embedQueryOffline('挂科几门会被退学');
    expect(qVec).not.toBeNull();
    expect(qVec!.length).toBe(96);
  });

  it('西政口语化查询通过向量 + 同义词 BM25 混合检索高准确率命中 Top-3', () => {
    const cases: Array<{ q: string; expectSub: string[] }> = [
      { q: '挂科几门会被退学', expectSub: ['学籍管理办法'] },
      { q: '保研需要什么条件', expectSub: ['推荐优秀应届本科毕业生免试攻读硕士学位'] },
      { q: '四六级没过能拿学位证吗', expectSub: ['学士学位授予', '以考代修'] },
      { q: '生病考不了试怎么办', expectSub: ['考试管理办法', '学籍管理办法'] },
      { q: '大一转专业条件', expectSub: ['转学、转专业管理办法'] },
      { q: '毕业论文查重', expectSub: ['毕业论文', '学位论文作假行为处理'] },
      { q: '考试作弊怎么处分', expectSub: ['考试违规处理办法'] },
    ];

    for (const c of cases) {
      const hits = searchOfficialHybrid(c.q, 3);
      expect(hits.length, `查询「${c.q}」应有命中`).toBeGreaterThan(0);
      expect(hits[0].vectorScore, `查询「${c.q}」应包含向量分数`).toBeGreaterThan(0);
      const matched = hits.some((h) => c.expectSub.some((sub) => h.title.includes(sub)));
      expect(matched, `查询「${c.q}」Top-3 应命中 ${c.expectSub.join('/')}, 实际: ${hits.map((h) => h.title).join(' | ')}`).toBe(true);
    }

    const exp = expandQueryWithSynonyms('挂科太多要重修吗');
    expect(exp.matchedGroups).toContain('挂科');
    expect(exp.matchedGroups).toContain('重修');

    const local = answerLocal('挂科几门会被退学');
    expect(local.handled).toBe(true);
    expect(local.card?.type).toBe('kb');

    const libAll = searchLibraryAll('教务');
    expect(libAll.services.length + libAll.docs.length).toBeGreaterThan(0);
  });

  it('在线 /embeddings 不支持或异常时静默降级并缓存，不抛错不影响检索结果', async () => {
    clearEmbeddingUnsupportedCache();
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);

    let callCount = 0;
    const fake404Fetch = async () => {
      callCount += 1;
      return new Response('not found', { status: 404 });
    };

    const baseUrl = 'https://api.deepseek.example/v1';
    const first = await fetchRemoteEmbeddings(
      baseUrl,
      'sk-test',
      'text-embedding-3-small',
      ['挂科退学'],
      { fetchImpl: fake404Fetch as unknown as typeof fetch },
    );
    expect(first).toBeNull();
    expect(isEmbeddingUnsupportedFor(baseUrl)).toBe(true);
    expect(callCount).toBe(1);

    // 第二次直接命中不支持缓存，不再发网络请求
    const second = await fetchRemoteEmbeddings(
      baseUrl,
      'sk-test',
      'text-embedding-3-small',
      ['保研条件'],
      { fetchImpl: fake404Fetch as unknown as typeof fetch },
    );
    expect(second).toBeNull();
    expect(callCount).toBe(1);

    // 双轨检索静默降级返回离线结果
    const hits = await searchOfficialHybridAsync('保研需要什么条件', {
      baseUrl,
      apiKey: 'sk-test',
      limit: 3,
      fetchImpl: fake404Fetch as unknown as typeof fetch,
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].title).toContain('免试攻读硕士学位');

    // 支持 /embeddings 时可正常融合重排
    const okBase = 'https://api.embed-ok.example/v1';
    const fakeOkFetch = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { input?: string[] };
      const count = body.input?.length ?? 0;
      const data = Array.from({ length: count }, (_, idx) => ({
        index: idx,
        embedding: idx === 0 ? [1, 0, 0] : idx === 2 ? [1, 0, 0] : [0.1, 0.9, 0],
      }));
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const reranked = await searchOfficialHybridAsync('挂科退学', {
      baseUrl: okBase,
      apiKey: 'sk-ok',
      limit: 3,
      fetchImpl: fakeOkFetch as unknown as typeof fetch,
    });
    expect(reranked.length).toBe(3);
    expect(reranked[0].matchSource).toBe('hybrid');
  });

  it('buildRichSystemPrompt 通过向量混合检索注入官方条文且不含学习资料片段', () => {
    const prompt = buildRichSystemPrompt('挂科太多会被退学吗');
    expect(prompt).toContain('学籍管理办法');
    expect(prompt).not.toContain('已导入学习资料');
  });

  it('源码守卫：已彻底移除学习资料 3 个页面、路由、上传按钮与 AI 引用', () => {
    expect(fs.existsSync(path.join(CLIENT_ROOT, 'src/screens/StudyDocDetailScreen.tsx'))).toBe(false);
    expect(fs.existsSync(path.join(CLIENT_ROOT, 'src/screens/StudyQuizScreen.tsx'))).toBe(false);
    expect(fs.existsSync(path.join(CLIENT_ROOT, 'src/screens/StudySummaryScreen.tsx'))).toBe(false);

    const targets = [
      'src/navigation/RootNavigator.tsx',
      'src/screens/LibraryScreen.tsx',
      'src/screens/AssistantScreen.tsx',
      'src/assistant/assistantBrain.ts',
    ];
    const forbidden = [
      'StudyDocDetailScreen',
      'StudyQuizScreen',
      'StudySummaryScreen',
      'pickAndImportStudyFiles',
      'getStudyStore',
    ];
    for (const rel of targets) {
      const code = fs.readFileSync(path.join(CLIENT_ROOT, rel), 'utf8');
      for (const token of forbidden) {
        expect(code, `${rel} 不应再引用 ${token}`).not.toContain(token);
      }
    }
  });
});
