import { describe, expect, it } from 'vitest';
import {
  MAX_TOOL_ROUNDS,
  SSE_EVENTS,
  SseStreamParser,
  isToolRoundAllowed,
  type SseEvent,
} from '../../src/net/sseStreamParser';

function frame(type: string, obj: Record<string, unknown>): string {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function typesOf(events: SseEvent[]): string[] {
  return events.map((e) => e.type);
}

describe('SSE 字节流解析器（AC-09）', () => {
  it('200 组随机 UTF-8 字节切分零乱码且事件序列一致', () => {
    // 含汉字（3 字节）与 emoji（4 字节）的完整 SSE 报文
    const text =
      frame('meta', { turn_id: 't1', model: 'deepseek-v4.1-flash', round_index: 0 }) +
      frame('delta', { turn_id: 't1', text: '你好🌍世界，成绩已出🎉' }) +
      frame('delta', { turn_id: 't1', text: '高等数学 88 分，大学英语 92 分。' }) +
      frame('tool_call', { turn_id: 't1', round_index: 1, tool: { id: 'tc1', name: 'get_grades', arguments: {} } }) +
      frame('tool_result', { turn_id: 't1', round_index: 1, await_results: true, tool_call_ids: ['tc1'] }) +
      frame('done', { turn_id: 't1', finish_reason: 'stop', citations: [], usage: { total_tokens: 10 } });

    const bytes = new TextEncoder().encode(text);

    // 基准：整段一次性喂入
    const base = new SseStreamParser();
    const baseEvents = base.pushBytes(bytes);
    base.finish();
    expect(base.stats.replacement_char_count).toBe(0);
    expect(base.stats.truncated_tail).toBe(false);

    // 200 组随机字节切分（固定 seed），覆盖汉字/emoji 从正中劈开
    const rand = mulberry32(20261228);
    const cuts = new Set<number>();
    while (cuts.size < 199) {
      cuts.add(1 + Math.floor(rand() * (bytes.length - 1)));
    }
    const points = [0, ...[...cuts].sort((a, b) => a - b), bytes.length];
    const parser = new SseStreamParser();
    const events: SseEvent[] = [];
    for (let i = 0; i < points.length - 1; i += 1) {
      events.push(...parser.pushBytes(bytes.slice(points[i], points[i + 1])));
    }
    events.push(...parser.finish());

    expect(points.length - 1).toBe(200); // 恰好 200 组
    expect(parser.stats.replacement_char_count).toBe(0); // 零乱码
    expect(parser.stats.truncated_tail).toBe(false);
    expect(typesOf(events)).toEqual(typesOf(baseEvents)); // 事件序列与基准完全一致
    expect(events.map((e) => JSON.stringify(e.data))).toEqual(baseEvents.map((e) => JSON.stringify(e.data)));
    // delta 文本重组无 U+FFFD
    const fullText = events.filter((e) => e.type === 'delta').map((e) => e.data.text).join('');
    expect(fullText).toContain('你好🌍世界，成绩已出🎉');
    expect(fullText).not.toContain('\ufffd');
  });

  it('8 类 sse_events 解析与 4 轮工具上限正确', () => {
    const parser = new SseStreamParser();
    let text = '';
    for (const t of SSE_EVENTS) {
      text += frame(t, { turn_id: 't1', round_index: 1 });
    }
    const events = parser.pushBytes(new TextEncoder().encode(text));
    parser.finish();

    // 8 类事件全部解析派发
    expect(events.length).toBe(8);
    for (const t of SSE_EVENTS) {
      expect(parser.emittedByType[t], `应派发 ${t}`).toBeGreaterThanOrEqual(1);
    }
    expect(parser.stats.malformed_count).toBe(0);

    // 4 轮工具上限：1..4 允许，0/5 拒绝
    expect(MAX_TOOL_ROUNDS).toBe(4);
    for (const r of [1, 2, 3, 4]) expect(isToolRoundAllowed(r)).toBe(true);
    for (const r of [0, 5, 6, -1]) expect(isToolRoundAllowed(r)).toBe(false);

    // 连续 3 帧坏帧 → 主动终止流
    const bad = new SseStreamParser();
    bad.pushBytes(new TextEncoder().encode('data: {坏帧1}\n\ndata: {坏帧2}\n\ndata: {坏帧3}\n\n'));
    expect(bad.isTerminated).toBe(true);
    expect(bad.stats.malformed_count).toBe(3);
    // 终止后不再派发
    expect(bad.pushBytes(new TextEncoder().encode(frame('delta', { text: 'x' })))).toEqual([]);

    // 好帧穿插坏帧：成功派发即清零连续计数，不致误终止
    const mix = new SseStreamParser();
    mix.pushBytes(new TextEncoder().encode(
      'data: {坏}\n\n' + frame('delta', { text: 'a' }) + 'data: {坏}\n\n' + frame('delta', { text: 'b' })
    ));
    expect(mix.isTerminated).toBe(false);
    expect(mix.emittedByType.delta).toBe(2);
  });
});