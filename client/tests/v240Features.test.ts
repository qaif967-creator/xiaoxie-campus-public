import { describe, expect, it } from 'vitest';
import {
  inferDefaultModelFromBaseUrl,
  resolveBestModelForGateway,
} from '../src/net/byoGateway';
import { getNotices, getNoticeById } from '../src/data/campusData';
import { buildReadonlyEmptyRoomsFetchScript } from '../src/jwxt/webLoginScripts';
import {
  extractReadableNoticeTextFromHtml,
  isGarbledLine,
  sanitizeStudyText,
  splitStudyIntoSlides,
} from '../src/study/docPresentation';

describe('v2.4.0 features', () => {
  it('infers default chat model from provider URL when user omits model name', () => {
    expect(inferDefaultModelFromBaseUrl('https://api.deepseek.com/v1')).toBe('deepseek-chat');
    expect(inferDefaultModelFromBaseUrl('https://api.moonshot.cn/v1')).toBe('moonshot-v1-8k');
    expect(inferDefaultModelFromBaseUrl('https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe('qwen-plus');
    expect(inferDefaultModelFromBaseUrl('https://open.bigmodel.cn/api/paas/v4')).toBe('glm-4-flash');
    expect(inferDefaultModelFromBaseUrl('https://api.openai.com/v1')).toBe('gpt-4o-mini');
  });

  it('auto-resolves best chat model via /models skipping embedding/tts models', async () => {
    const fakeFetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: 'text-embedding-3-small' },
            { id: 'whisper-1' },
            { id: 'deepseek-chat' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    const resolved = await resolveBestModelForGateway(
      'https://api.deepseek.com/v1',
      'sk-test-key',
      '',
      fakeFetch as unknown as typeof fetch,
    );
    expect(resolved.model).toBe('deepseek-chat');
    expect(resolved.autoDetected).toBe(true);
  });

  it('falls back to URL heuristic when /models fails', async () => {
    const failingFetch = async () => new Response('unauthorized', { status: 401 });
    const resolved = await resolveBestModelForGateway(
      'https://api.deepseek.com/v1',
      'sk-test-key',
      '',
      failingFetch as unknown as typeof fetch,
    );
    expect(resolved.model).toBe('deepseek-chat');
    expect(resolved.autoDetected).toBe(true);
  });

  it('serves multi-paragraph full content for built-in campus notices', () => {
    const list = getNotices(5);
    expect(list.length).toBeGreaterThan(0);
    for (const n of list) {
      expect(n.content.length).toBeGreaterThan(n.summary.length);
      expect(n.content).toContain('\n');
      const byId = getNoticeById(n.id);
      expect(byId?.content).toBe(n.content);
    }
  });

  it('extracts clean readable paragraphs from notice HTML', () => {
    const html = `
      <html><head><style>.a{color:red}</style><script>alert(1)</script></head>
      <body>
        <nav>首页</nav>
        <div class="article"><p>各学院、全体本科生：</p><p>一、考试安排&nbsp;请按时参加。</p></div>
        <footer>版权所有</footer>
      </body></html>
    `;
    const text = extractReadableNoticeTextFromHtml(html);
    expect(text).toContain('各学院、全体本科生：');
    expect(text).toContain('一、考试安排 请按时参加。');
    expect(text).not.toContain('alert(1)');
    expect(text).not.toContain('版权所有');
  });

  it('sanitizes PUA/mojibake garbled lines and splits study text into PPT slides', () => {
    const dirty = [
      '【第 1 页】',
      '刑法总论核心考点',
      '\uE001\uE002犯罪构成四要件包括主体、客体、主观方面与客观方面。',
      'Ã©Â§â€™???###@@@',
      'Page 1',
      '',
      '【第 2 页】',
      '正当防卫的成立条件',
      '1. 存在现实的不法侵害。',
      '2. 针对不法侵害人本人实施，且未明显超过必要限度。',
    ].join('\n');

    expect(isGarbledLine('Ã©Â§â€™???###@@@')).toBe(true);
    expect(isGarbledLine('Page 1')).toBe(true);
    expect(sanitizeStudyText('\uE001刑法\uFFFD总论')).toBe(' 刑法总论');

    const slides = splitStudyIntoSlides(dirty);
    expect(slides.length).toBe(2);
    expect(slides[0].heading).toBe('第 1 页');
    expect(slides[0].points.join(' ')).toContain('犯罪构成四要件');
    expect(slides[0].points.join(' ')).not.toContain('###@@@');
    expect(slides[1].heading).toBe('第 2 页');
    expect(slides[1].points.length).toBeGreaterThanOrEqual(2);
  });

  it('builds adaptive self-healing empty-room fetch script with jqGrid params and partial streaming', () => {
    const script = buildReadonlyEmptyRoomsFetchScript(3, 17);
    expect(script).toContain('queryModel.sortName=cdbh');
    expect(script).toContain('gnmkdm=N215505');
    expect(script).toContain('partial: true');
    expect(script).toContain('runProbe(0)');
  });
});
