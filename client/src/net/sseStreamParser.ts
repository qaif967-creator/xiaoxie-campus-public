/**
 * SSE 字节流纯函数解析器（T-013 / R-09、AC-09，PRD 05 §5.2 第 9 条）。
 *
 * 零网络依赖，可直接 vitest 单测：pushBytes(Uint8Array) / finish()。
 * 内部纯 TS 流式 UTF-8 解码（pendingBytes 缓冲不完整多字节尾字节，绝不在半个多字节序列上产生 U+FFFD）；
 * 行缓冲按 \n 切行，event:/data: 组帧，空行派发；JSON.parse 失败/类型不一致/缺 type 记 malformed 并跳过；
 * 连续 3 帧解析失败主动终止流（防恶意字节流刷屏）；finish() 丢弃残缺尾巴记 truncated_tail。
 */

export const SSE_EVENTS = [
  'meta', 'refresh_notice', 'auth_required', 'delta', 'tool_call', 'tool_result', 'done', 'error',
] as const;
export type SseEventType = (typeof SSE_EVENTS)[number];

export const MAX_TOOL_ROUNDS = 4; // RISK-14

export interface SseEvent {
  type: string;
  data: Record<string, unknown>;
}

export interface SseStats {
  emittedByType: Record<string, number>;
  malformed_count: number;
  consecutive_malformed_count: number;
  unknown_event_count: number;
  replacement_char_count: number;
  truncated_tail: boolean;
}

export function isToolRoundAllowed(roundIndex: number): boolean {
  return Number.isInteger(roundIndex) && roundIndex >= 1 && roundIndex <= MAX_TOOL_ROUNDS;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 首字节 → UTF-8 序列期望长度；非法首字节返回 0。 */
function leadByteLen(b: number): number {
  if (b <= 0x7f) return 1;
  if (b >= 0xc2 && b <= 0xdf) return 2;
  if (b >= 0xe0 && b <= 0xef) return 3;
  if (b >= 0xf0 && b <= 0xf4) return 4;
  return 0;
}

const REPLACEMENT_BYTES = [0xef, 0xbf, 0xbd]; // U+FFFD 的 UTF-8

export class SseStreamParser {
  private pendingBytes: number[] = [];
  private lineBuf = '';
  private eventType: string | null = null;
  private dataLines: string[] = [];
  private terminated = false;

  emittedByType: Record<string, number> = {};
  malformed_count = 0;
  consecutive_malformed_count = 0;
  unknown_event_count = 0;
  replacement_char_count = 0;
  truncated_tail = false;

  get stats(): SseStats {
    return {
      emittedByType: { ...this.emittedByType },
      malformed_count: this.malformed_count,
      consecutive_malformed_count: this.consecutive_malformed_count,
      unknown_event_count: this.unknown_event_count,
      replacement_char_count: this.replacement_char_count,
      truncated_tail: this.truncated_tail,
    };
  }

  get isTerminated(): boolean {
    return this.terminated;
  }

  pushBytes(chunk: Uint8Array): SseEvent[] {
    if (this.terminated) return [];
    const bytes = this.pendingBytes.concat(Array.from(chunk));
    this.pendingBytes = [];
    const complete: number[] = [];
    let i = 0;
    while (i < bytes.length) {
      const len = leadByteLen(bytes[i]);
      if (len === 0) {
        complete.push(...REPLACEMENT_BYTES);
        i += 1;
        continue;
      }
      if (i + len > bytes.length) {
        break; // 不完整多字节尾字节，留待下一片
      }
      let ok = true;
      for (let k = 1; k < len; k += 1) {
        if ((bytes[i + k] & 0xc0) !== 0x80) {
          ok = false;
          break;
        }
      }
      if (!ok) {
        complete.push(...REPLACEMENT_BYTES);
        i += 1;
        continue;
      }
      for (let k = 0; k < len; k += 1) complete.push(bytes[i + k]);
      i += len;
    }
    this.pendingBytes = bytes.slice(i);
    const text = new TextDecoder('utf-8').decode(Uint8Array.from(complete));
    for (const ch of text) {
      if (ch === '\ufffd') this.replacement_char_count += 1;
    }
    return this.feedChars(text);
  }

  finish(): SseEvent[] {
    if (this.pendingBytes.length > 0) {
      this.truncated_tail = true;
      this.pendingBytes = [];
    }
    if (this.lineBuf !== '' || this.dataLines.length > 0) {
      this.truncated_tail = true;
      this.lineBuf = '';
      this.dataLines = [];
      this.eventType = null;
    }
    return [];
  }

  private feedChars(text: string): SseEvent[] {
    this.lineBuf += text;
    const out: SseEvent[] = [];
    let idx = this.lineBuf.indexOf('\n');
    while (idx >= 0) {
      const line = this.lineBuf.slice(0, idx).replace(/\r$/, '');
      this.lineBuf = this.lineBuf.slice(idx + 1);
      this.processLine(line, out);
      if (this.terminated) break;
      idx = this.lineBuf.indexOf('\n');
    }
    return out;
  }

  private processLine(line: string, out: SseEvent[]): void {
    if (line === '') {
      this.dispatchFrame(out);
      return;
    }
    if (line.startsWith(':')) return; // 注释/心跳 ping
    if (line.startsWith('event:')) {
      this.eventType = line.slice(6).trim();
      return;
    }
    if (line.startsWith('data:')) {
      this.dataLines.push(line.slice(5).trim());
      return;
    }
    // id:/retry: 等其它字段忽略
  }

  private markMalformed(): void {
    this.malformed_count += 1;
    this.consecutive_malformed_count += 1;
    if (this.consecutive_malformed_count >= 3) this.terminated = true;
  }

  private dispatchFrame(out: SseEvent[]): void {
    if (this.dataLines.length === 0) {
      this.eventType = null;
      return;
    }
    const dataStr = this.dataLines.join('\n');
    this.dataLines = [];
    const evType = this.eventType;
    this.eventType = null;

    let obj: unknown;
    try {
      obj = JSON.parse(dataStr);
    } catch {
      this.markMalformed();
      return;
    }
    if (!isPlainObject(obj) || typeof obj.type !== 'string') {
      this.markMalformed();
      return;
    }
    if (evType && evType !== obj.type) {
      this.markMalformed();
      return;
    }
    if (!(SSE_EVENTS as readonly string[]).includes(obj.type)) {
      this.unknown_event_count += 1;
    }
    this.emittedByType[obj.type] = (this.emittedByType[obj.type] ?? 0) + 1;
    this.consecutive_malformed_count = 0;
    out.push({ type: obj.type, data: obj });
  }
}