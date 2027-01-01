/**
 * 学习资料本地解析（T-027 / R-31）：PDF / PPTX / DOCX / TXT / MD 纯本地解析，0 网络、0 上传。
 * - PPTX/DOCX：JSZip 解包读取 OOXML，按页/段落保留溯源 pageRef。
 * - PDF：pdfjs-dist 逐页提取文本（动态加载，失败给出明确错误）。
 */
import JSZip from 'jszip';
import { isWebRuntime } from '../runtime/webRuntime';

export type StudyFileKind = 'pdf' | 'pptx' | 'docx' | 'txt' | 'md';

export interface ParsedPage {
  pageRef: string;
  text: string;
}

export interface ParsedStudyFile {
  fileName: string;
  kind: StudyFileKind;
  title: string;
  pages: ParsedPage[];
  text: string;
  charCount: number;
}

export function detectStudyFileKind(fileName: string): StudyFileKind | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.pptx')) return 'pptx';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.md')) return 'md';
  return null;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  try {
    return decodeURIComponent(escape(s));
  } catch {
    return s;
  }
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

const NOISE_SYMBOLS_RE = /[•·▪■◆◇➢➤►▸※★☆|_~`]+/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?<!\d)1\d{2}[-\s]?\d{4}[-\s]?\d{4}(?!\d)/g;

/** 清洗幻灯片/讲义中的单行文字：剥离装饰符号、版权页脚、孤立日期/页码。 */
export function cleanStudyLine(raw: string): string {
  let s = (raw || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\t+/g, ' ')
    .replace(/^\s*[-*•·▪■◆➢➤►]+\s*/g, '')
    .replace(NOISE_SYMBOLS_RE, ' ')
    .replace(/\*{1,3}/g, ' ')
    .replace(/©[^。\n]*/gi, '')
    .replace(/copyright[^。\n]*/gi, '')
    .replace(/all\s+rights\s+reserved[^。\n]*/gi, '')
    .replace(EMAIL_RE, '')
    .replace(PHONE_RE, '')
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '')
    .replace(/\b20\d{2}\s*[-/]\s*20\d{2,3}\b/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  // 去掉纯页码/纯数字/纯标点行
  if (!s) return '';
  if (/^\d{1,4}$/.test(s)) return '';
  if (/^第?\s*\d+\s*页(?:\s*[/／]\s*\d+)?$/.test(s)) return '';
  if (/^[\s.,;:!?()（）【】[\]—–\-/\\]+$/.test(s)) return '';
  if (/^(?:swupl|qq|wechat|微信|邮箱|电话)\s*[:：]?$/i.test(s)) return '';
  return s;
}

/** 判断一页 PPT 是否为纯目录/致谢/结束页，避免混入知识点。 */
function isLowValueSlide(lines: string[]): boolean {
  if (lines.length === 0) return true;
  const joined = lines.join(' ').replace(/\s+/g, '');
  if (lines.length <= 3 && /^(?:谢谢|感谢|thanks?|thankyou|q&a|敬请指正|欢迎提问)/i.test(joined)) {
    return true;
  }
  const first = lines[0].replace(/\s+/g, '');
  if (/^(?:目录|contents?|agenda|outline)$/i.test(first) && lines.length <= 8 && joined.length <= 120) {
    return true;
  }
  return false;
}

/** 对提取出的段落做去噪与合并（保留正常中文换行）。 */
export function cleanExtractedLines(rawText: string, filterSlideNoise = false): string[] {
  const lines = (rawText || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => cleanStudyLine(l))
    .filter(Boolean);
  if (filterSlideNoise && isLowValueSlide(lines)) {
    return [];
  }
  return lines;
}

function appendRunWithBoundary(acc: string, next: string): string {
  if (!acc) return next;
  if (!next) return acc;
  const prevChar = acc[acc.length - 1];
  const nextChar = next[0];
  if (/[A-Za-z0-9]$/.test(prevChar) && /^[A-Za-z0-9]/.test(nextChar)) {
    return `${acc} ${next}`;
  }
  return acc + next;
}

function extractOoxmlParagraphs(xml: string, tag: 'a:t' | 'w:t'): string {
  const paragraphs: string[] = [];
  const pRegex = /<(?:a|w):p[\s>][\s\S]*?<\/(?:a|w):p>/g;
  const tRegex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xml)) !== null) {
    let line = '';
    let tMatch: RegExpExecArray | null;
    tRegex.lastIndex = 0;
    while ((tMatch = tRegex.exec(pMatch[0])) !== null) {
      line = appendRunWithBoundary(line, decodeXmlEntities(tMatch[1]));
    }
    const trimmed = line.trim();
    if (trimmed) paragraphs.push(trimmed);
  }
  if (paragraphs.length === 0) {
    let fallback = '';
    let tMatch: RegExpExecArray | null;
    tRegex.lastIndex = 0;
    while ((tMatch = tRegex.exec(xml)) !== null) {
      fallback = appendRunWithBoundary(fallback, decodeXmlEntities(tMatch[1]));
    }
    if (fallback.trim()) paragraphs.push(fallback.trim());
  }
  return paragraphs.join('\n');
}

export interface ZipCdEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export function findZipEocd(tailBytes: Uint8Array, fileSize: number): { cdOffset: number; cdSize: number; eocdOffsetInFile: number } | null {
  const minScan = Math.max(0, tailBytes.byteLength - 65557);
  for (let i = tailBytes.byteLength - 22; i >= minScan; i -= 1) {
    if (
      tailBytes[i] === 0x50 &&
      tailBytes[i + 1] === 0x4b &&
      tailBytes[i + 2] === 0x05 &&
      tailBytes[i + 3] === 0x06
    ) {
      const view = new DataView(tailBytes.buffer, tailBytes.byteOffset + i, 22);
      const cdSize = view.getUint32(12, true);
      const cdOffset = view.getUint32(16, true);
      if (cdSize === 0xffffffff || cdOffset === 0xffffffff) return null; // ZIP64 fallback
      return {
        cdOffset,
        cdSize,
        eocdOffsetInFile: fileSize - tailBytes.byteLength + i,
      };
    }
  }
  return null;
}

/** 解析 ZIP 中央目录，仅筛出文字 XML 条目（跳过 ppt/media/* 图片媒体以支持超大 PPTX/DOCX）。 */
export function parseZipCentralDirectory(cdBytes: Uint8Array, nameFilter?: RegExp): ZipCdEntry[] {
  const entries: ZipCdEntry[] = [];
  const view = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
  let pos = 0;
  while (pos + 46 <= cdBytes.byteLength) {
    const sig = view.getUint32(pos, true);
    if (sig !== 0x02014b50) break;
    const compressionMethod = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    if (pos + 46 + nameLen > cdBytes.byteLength) break;
    const name = decodeUtf8(cdBytes.subarray(pos + 46, pos + 46 + nameLen));
    if (!nameFilter || nameFilter.test(name)) {
      entries.push({
        name,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** 根据已解压的 PPTX slide XML 映射构建清洗后的 ParsedStudyFile。 */
export function parsePptxXmlPages(
  fileName: string,
  slides: Array<{ index: number; xml: string }>,
): ParsedStudyFile {
  const sorted = [...slides].sort((a, b) => a.index - b.index);
  if (sorted.length === 0) {
    throw new Error('PPTX 中未找到幻灯片内容');
  }
  const pages: ParsedPage[] = [];
  for (const item of sorted) {
    const raw = extractOoxmlParagraphs(item.xml, 'a:t');
    const cleanedLines = cleanExtractedLines(raw, true);
    if (cleanedLines.length > 0) {
      pages.push({ pageRef: `第${item.index}张幻灯片`, text: cleanedLines.join('\n') });
    }
  }
  return finalize(fileName, 'pptx', pages);
}

/** 根据已解压的 DOCX document.xml 构建清洗后的 ParsedStudyFile。 */
export function parseDocxXml(fileName: string, xml: string): ParsedStudyFile {
  const raw = extractOoxmlParagraphs(xml, 'w:t');
  const paragraphs = cleanExtractedLines(raw, false);
  const pages: ParsedPage[] = paragraphs.length
    ? [{ pageRef: '文档正文', text: paragraphs.join('\n') }]
    : [];
  return finalize(fileName, 'docx', pages);
}

export async function parsePptxBytes(fileName: string, bytes: Uint8Array): Promise<ParsedStudyFile> {
  const zip = await JSZip.loadAsync(bytes);
  const slideNames = Object.keys(zip.files)
    .map((name) => ({ name, m: /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name) }))
    .filter((x) => x.m)
    .sort((a, b) => Number(a.m![1]) - Number(b.m![1]));
  if (slideNames.length === 0) {
    throw new Error('PPTX 中未找到幻灯片内容');
  }
  const slides: Array<{ index: number; xml: string }> = [];
  for (const item of slideNames) {
    const file = zip.file(item.name);
    if (!file) continue;
    const xml = await file.async('string');
    slides.push({ index: Number(item.m![1]), xml });
  }
  return parsePptxXmlPages(fileName, slides);
}

export async function parseDocxBytes(fileName: string, bytes: Uint8Array): Promise<ParsedStudyFile> {
  const zip = await JSZip.loadAsync(bytes);
  const doc = zip.file('word/document.xml');
  if (!doc) {
    throw new Error('DOCX 中未找到 word/document.xml');
  }
  const xml = await doc.async('string');
  return parseDocxXml(fileName, xml);
}

function isWebPdfRuntime(): boolean {
  // 统一走 runtime/webRuntime：RN/Hermes 里 window 也存在，只有浏览器才走 pdfjs
  return isWebRuntime();
}

const PDF_MAX_FILE_BYTES = 40 * 1024 * 1024;
const PDF_MAX_PAGES = 400;
const PDF_MAX_STREAM_BYTES = 8 * 1024 * 1024;
const PDF_MAX_TOTAL_DECOMPRESSED_BYTES = 48 * 1024 * 1024;
const PDF_MAX_TEXT_CHARS = 500_000;
const PDF_MAX_XREF_CHAIN = 20;
const PDF_MAX_FORM_DEPTH = 4;
const PDF_FALLBACK_TAIL_SCAN_BYTES = 128 * 1024;

interface PakoInflator {
  push: (data: Uint8Array, mode?: boolean | number) => boolean;
  onData: (chunk: Uint8Array) => void;
  err: number;
  msg: string;
}

interface PakoLike {
  inflate: (data: Uint8Array) => Uint8Array;
  inflateRaw?: (data: Uint8Array) => Uint8Array;
  Inflate?: new (options?: { raw?: boolean }) => PakoInflator;
}

let cachedPako: PakoLike | null | undefined;

function getPakoModule(): PakoLike | null {
  if (cachedPako !== undefined) return cachedPako;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('pako') as { default?: PakoLike } & Partial<PakoLike>;
    const candidate = (mod?.inflate ? mod : mod?.default) as PakoLike | undefined;
    cachedPako = candidate && typeof candidate.inflate === 'function' ? candidate : null;
  } catch {
    cachedPako = null;
  }
  return cachedPako;
}

function concatUint8Arrays(chunks: Uint8Array[], totalLen: number): Uint8Array {
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

function tryInflateWithLimit(
  pako: PakoLike,
  input: Uint8Array,
  raw: boolean,
  maxBytes: number,
): { data: Uint8Array | null; truncated: boolean } {
  if (input.byteLength === 0) {
    return { data: new Uint8Array(0), truncated: false };
  }
  if (typeof pako.Inflate === 'function') {
    const inflator = new pako.Inflate(raw ? { raw: true } : undefined);
    const chunks: Uint8Array[] = [];
    let total = 0;
    let exceeded = false;
    inflator.onData = (chunk: Uint8Array) => {
      if (exceeded) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        exceeded = true;
        return;
      }
      chunks.push(chunk.slice());
    };
    const pushSize = 0x4000;
    try {
      for (let i = 0; i < input.byteLength; i += pushSize) {
        const end = Math.min(i + pushSize, input.byteLength);
        inflator.push(input.subarray(i, end), end >= input.byteLength);
        if (exceeded) return { data: null, truncated: true };
        if (inflator.err) return { data: null, truncated: false };
      }
    } catch {
      return { data: null, truncated: exceeded };
    }
    return { data: concatUint8Arrays(chunks, total), truncated: false };
  }
  try {
    const res = raw && typeof pako.inflateRaw === 'function' ? pako.inflateRaw(input) : pako.inflate(input);
    if (res.byteLength > maxBytes) return { data: null, truncated: true };
    return { data: res, truncated: false };
  } catch {
    return { data: null, truncated: false };
  }
}

function inflateFlateBytes(
  input: Uint8Array,
  maxBytes: number,
): { data: Uint8Array | null; truncated: boolean; error?: string } {
  const pako = getPakoModule();
  if (!pako) {
    return { data: null, truncated: false, error: '缺失本地 Flate 解压组件 pako' };
  }
  const zlibRes = tryInflateWithLimit(pako, input, false, maxBytes);
  if (zlibRes.data || zlibRes.truncated) return zlibRes;
  const rawRes = tryInflateWithLimit(pako, input, true, maxBytes);
  return rawRes;
}

function decodeAsciiHex(input: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (let i = 0; i < input.byteLength; i += 1) {
    const b = input[i];
    if (b === 0x3e) break; // '>'
    const d = pdfHexDigit(b);
    if (d < 0) continue;
    if (hi < 0) {
      hi = d;
    } else {
      out.push((hi << 4) | d);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi << 4);
  return new Uint8Array(out);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function applyPngPredictor(
  data: Uint8Array,
  columns: number,
  colors: number,
  bpc: number,
): Uint8Array {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((columns * colors * bpc) / 8);
  const stride = rowLen + 1;
  if (data.byteLength === 0 || rowLen <= 0 || stride <= 1) return data;
  const rowCount = Math.floor(data.byteLength / stride);
  if (rowCount <= 0) return data;
  const out = new Uint8Array(rowCount * rowLen);
  for (let r = 0; r < rowCount; r += 1) {
    const srcOff = r * stride;
    const dstOff = r * rowLen;
    const filterType = data[srcOff];
    for (let x = 0; x < rowLen; x += 1) {
      const raw = data[srcOff + 1 + x];
      const left = x >= bpp ? out[dstOff + x - bpp] : 0;
      const up = r > 0 ? out[dstOff - rowLen + x] : 0;
      const upLeft = r > 0 && x >= bpp ? out[dstOff - rowLen + x - bpp] : 0;
      let val = raw;
      if (filterType === 1) {
        val = (raw + left) & 0xff;
      } else if (filterType === 2) {
        val = (raw + up) & 0xff;
      } else if (filterType === 3) {
        val = (raw + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      }
      out[dstOff + x] = val;
    }
  }
  return out;
}

type PdfVal =
  | { t: 'null' }
  | { t: 'bool'; v: boolean }
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; bytes: Uint8Array }
  | { t: 'ref'; num: number; gen: number }
  | { t: 'arr'; items: PdfVal[] }
  | { t: 'dict'; map: Map<string, PdfVal> }
  | { t: 'op'; v: string };

interface PdfIndirectObj {
  num: number;
  gen: number;
  value: PdfVal;
  streamRaw: Uint8Array | null;
}

interface PdfCompressedRef {
  streamObjNum: number;
  index: number;
}

function pdfIsWhitespace(b: number): boolean {
  return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}

function pdfIsDelimiter(b: number): boolean {
  return (
    b === 0x28 || // (
    b === 0x29 || // )
    b === 0x3c || // <
    b === 0x3e || // >
    b === 0x5b || // [
    b === 0x5d || // ]
    b === 0x7b || // {
    b === 0x7d || // }
    b === 0x2f || // /
    b === 0x25 // %
  );
}

function pdfHexDigit(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  return -1;
}

function pdfBytesToLatin1(bytes: Uint8Array, start = 0, end = bytes.byteLength): string {
  const s = Math.max(0, start);
  const e = Math.min(bytes.byteLength, end);
  if (e <= s) return '';
  const chunks: string[] = [];
  const step = 0x4000;
  for (let i = s; i < e; i += step) {
    const lim = Math.min(i + step, e);
    let part = '';
    for (let j = i; j < lim; j += 1) {
      part += String.fromCharCode(bytes[j]);
    }
    chunks.push(part);
  }
  return chunks.join('');
}

function pdfDecodeUtf16Be(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i + 1 < bytes.byteLength; i += 2) {
    const unit = (bytes[i] << 8) | bytes[i + 1];
    if (unit >= 0xd800 && unit <= 0xdbff && i + 3 < bytes.byteLength) {
      const low = (bytes[i + 2] << 8) | bytes[i + 3];
      if (low >= 0xdc00 && low <= 0xdfff) {
        const cp = 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
        out += String.fromCodePoint(cp);
        i += 2;
        continue;
      }
    }
    if (unit !== 0 && !(unit >= 0xdc00 && unit <= 0xdfff)) {
      out += String.fromCharCode(unit);
    }
  }
  return out;
}

function pdfBytesIndexOf(
  haystack: Uint8Array,
  needleAscii: string,
  from = 0,
  to = haystack.byteLength,
): number {
  const nLen = needleAscii.length;
  const end = Math.min(to, haystack.byteLength) - nLen;
  if (nLen === 0 || from > end) return -1;
  const first = needleAscii.charCodeAt(0);
  for (let i = Math.max(0, from); i <= end; i += 1) {
    if (haystack[i] !== first) continue;
    let matched = true;
    for (let j = 1; j < nLen; j += 1) {
      if (haystack[i + j] !== needleAscii.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function pdfBytesLastIndexOf(
  haystack: Uint8Array,
  needleAscii: string,
  fromStart = 0,
  endLimit = haystack.byteLength,
): number {
  const nLen = needleAscii.length;
  const minPos = Math.max(0, fromStart);
  const start = Math.min(endLimit, haystack.byteLength) - nLen;
  if (nLen === 0 || start < minPos) return -1;
  const first = needleAscii.charCodeAt(0);
  for (let i = start; i >= minPos; i -= 1) {
    if (haystack[i] !== first) continue;
    let matched = true;
    for (let j = 1; j < nLen; j += 1) {
      if (haystack[i + j] !== needleAscii.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function pdfSkipWsAndComments(data: Uint8Array, pos: number, end = data.byteLength): number {
  let i = pos;
  while (i < end) {
    const b = data[i];
    if (pdfIsWhitespace(b)) {
      i += 1;
      continue;
    }
    if (b === 0x25) {
      i += 1;
      while (i < end && data[i] !== 0x0a && data[i] !== 0x0d) i += 1;
      continue;
    }
    break;
  }
  return i;
}

function pdfMatchKeywordAt(
  data: Uint8Array,
  pos: number,
  keyword: string,
  end = data.byteLength,
): boolean {
  if (pos + keyword.length > end) return false;
  for (let i = 0; i < keyword.length; i += 1) {
    if (data[pos + i] !== keyword.charCodeAt(i)) return false;
  }
  const next = pos + keyword.length;
  if (next < end && !pdfIsWhitespace(data[next]) && !pdfIsDelimiter(data[next])) return false;
  return true;
}

function pdfParseLiteralString(
  data: Uint8Array,
  pos: number,
  end = data.byteLength,
): { bytes: Uint8Array; next: number } {
  let i = pos + 1; // skip '('
  let depth = 1;
  const out: number[] = [];
  while (i < end && depth > 0) {
    const b = data[i];
    if (b === 0x5c) {
      i += 1;
      if (i >= end) break;
      const esc = data[i];
      if (esc === 0x6e) {
        out.push(0x0a);
        i += 1;
      } else if (esc === 0x72) {
        out.push(0x0d);
        i += 1;
      } else if (esc === 0x74) {
        out.push(0x09);
        i += 1;
      } else if (esc === 0x62) {
        out.push(0x08);
        i += 1;
      } else if (esc === 0x66) {
        out.push(0x0c);
        i += 1;
      } else if (esc === 0x28 || esc === 0x29 || esc === 0x5c) {
        out.push(esc);
        i += 1;
      } else if (esc === 0x0d) {
        i += 1;
        if (i < end && data[i] === 0x0a) i += 1;
      } else if (esc === 0x0a) {
        i += 1;
      } else if (esc >= 0x30 && esc <= 0x37) {
        let oct = esc - 0x30;
        i += 1;
        for (let k = 0; k < 2 && i < end && data[i] >= 0x30 && data[i] <= 0x37; k += 1) {
          oct = (oct << 3) + (data[i] - 0x30);
          i += 1;
        }
        out.push(oct & 0xff);
      } else {
        out.push(esc);
        i += 1;
      }
      continue;
    }
    if (b === 0x28) {
      depth += 1;
      out.push(b);
      i += 1;
      continue;
    }
    if (b === 0x29) {
      depth -= 1;
      if (depth > 0) out.push(b);
      i += 1;
      continue;
    }
    if (b === 0x0d) {
      out.push(0x0a);
      i += 1;
      if (i < end && data[i] === 0x0a) i += 1;
      continue;
    }
    out.push(b);
    i += 1;
  }
  return { bytes: new Uint8Array(out), next: i };
}

function pdfParseHexString(
  data: Uint8Array,
  pos: number,
  end = data.byteLength,
): { bytes: Uint8Array; next: number } {
  let i = pos + 1; // skip '<'
  const out: number[] = [];
  let hi = -1;
  while (i < end) {
    const b = data[i];
    i += 1;
    if (b === 0x3e) break;
    const d = pdfHexDigit(b);
    if (d < 0) continue;
    if (hi < 0) {
      hi = d;
    } else {
      out.push((hi << 4) | d);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi << 4);
  return { bytes: new Uint8Array(out), next: i };
}

function pdfParseName(
  data: Uint8Array,
  pos: number,
  end = data.byteLength,
): { name: string; next: number } {
  let i = pos + 1; // skip '/'
  const out: number[] = [];
  while (i < end && !pdfIsWhitespace(data[i]) && !pdfIsDelimiter(data[i])) {
    if (data[i] === 0x23 && i + 2 < end) {
      const h1 = pdfHexDigit(data[i + 1]);
      const h2 = pdfHexDigit(data[i + 2]);
      if (h1 >= 0 && h2 >= 0) {
        out.push((h1 << 4) | h2);
        i += 3;
        continue;
      }
    }
    out.push(data[i]);
    i += 1;
  }
  return { name: pdfBytesToLatin1(new Uint8Array(out)), next: i };
}

function pdfReadWord(
  data: Uint8Array,
  pos: number,
  end = data.byteLength,
): { word: string; next: number } {
  let i = pos;
  while (i < end && !pdfIsWhitespace(data[i]) && !pdfIsDelimiter(data[i])) i += 1;
  return { word: pdfBytesToLatin1(data, pos, i), next: i };
}

function pdfTryParseNumber(word: string): number | null {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) return null;
  const n = Number(word);
  return Number.isFinite(n) ? n : null;
}

function pdfReadIntToken(
  data: Uint8Array,
  pos: number,
  end = data.byteLength,
): { num: number; next: number } | null {
  const start = pdfSkipWsAndComments(data, pos, end);
  if (start >= end) return null;
  const { word, next } = pdfReadWord(data, start, end);
  if (!/^[+-]?\d+$/.test(word)) return null;
  const num = Number(word);
  if (!Number.isSafeInteger(num)) return null;
  return { num, next };
}

function pdfParseValue(
  data: Uint8Array,
  pos: number,
  end: number,
  allowRefs: boolean,
  depth = 0,
): { value: PdfVal; next: number } | null {
  if (depth > 32) return null;
  const i = pdfSkipWsAndComments(data, pos, end);
  if (i >= end) return null;
  const b = data[i];

  if (b === 0x28) {
    const res = pdfParseLiteralString(data, i, end);
    return { value: { t: 'str', bytes: res.bytes }, next: res.next };
  }
  if (b === 0x3c) {
    if (i + 1 < end && data[i + 1] === 0x3c) {
      let cur = i + 2;
      const map = new Map<string, PdfVal>();
      while (cur < end) {
        cur = pdfSkipWsAndComments(data, cur, end);
        if (cur >= end) break;
        if (data[cur] === 0x3e && cur + 1 < end && data[cur + 1] === 0x3e) {
          return { value: { t: 'dict', map }, next: cur + 2 };
        }
        if (data[cur] !== 0x2f) {
          // 遇到异常 token 前进一位，避免死循环
          cur += 1;
          continue;
        }
        const keyRes = pdfParseName(data, cur, end);
        const valRes = pdfParseValue(data, keyRes.next, end, allowRefs, depth + 1);
        if (!valRes) break;
        map.set(keyRes.name, valRes.value);
        cur = valRes.next;
      }
      return { value: { t: 'dict', map }, next: cur };
    }
    const res = pdfParseHexString(data, i, end);
    return { value: { t: 'str', bytes: res.bytes }, next: res.next };
  }
  if (b === 0x5b) {
    let cur = i + 1;
    const items: PdfVal[] = [];
    while (cur < end) {
      cur = pdfSkipWsAndComments(data, cur, end);
      if (cur >= end) break;
      if (data[cur] === 0x5d) {
        return { value: { t: 'arr', items }, next: cur + 1 };
      }
      const elem = pdfParseValue(data, cur, end, allowRefs, depth + 1);
      if (!elem) break;
      items.push(elem.value);
      cur = elem.next;
    }
    return { value: { t: 'arr', items }, next: cur };
  }
  if (b === 0x2f) {
    const res = pdfParseName(data, i, end);
    return { value: { t: 'name', v: res.name }, next: res.next };
  }
  if (b === 0x27 || b === 0x22) {
    return { value: { t: 'op', v: String.fromCharCode(b) }, next: i + 1 };
  }
  if (b === 0x3e || b === 0x5d || b === 0x7b || b === 0x7d) {
    return { value: { t: 'op', v: String.fromCharCode(b) }, next: i + 1 };
  }

  const { word, next } = pdfReadWord(data, i, end);
  if (!word) return null;
  if (word === 'null') return { value: { t: 'null' }, next };
  if (word === 'true') return { value: { t: 'bool', v: true }, next };
  if (word === 'false') return { value: { t: 'bool', v: false }, next };

  const num = pdfTryParseNumber(word);
  if (num !== null) {
    if (allowRefs && Number.isInteger(num) && num >= 0) {
      const genTok = pdfReadIntToken(data, next, end);
      if (genTok && genTok.num >= 0) {
        const rPos = pdfSkipWsAndComments(data, genTok.next, end);
        if (pdfMatchKeywordAt(data, rPos, 'R', end)) {
          return {
            value: { t: 'ref', num, gen: genTok.num },
            next: rPos + 1,
          };
        }
      }
    }
    return { value: { t: 'num', v: num }, next };
  }
  return { value: { t: 'op', v: word }, next };
}

function pdfReadStreamSlice(
  data: Uint8Array,
  afterValPos: number,
  declaredLength: number | null,
): { streamRaw: Uint8Array | null; nextPos: number } {
  const sPos = pdfSkipWsAndComments(data, afterValPos);
  if (!pdfMatchKeywordAt(data, sPos, 'stream')) {
    return { streamRaw: null, nextPos: sPos };
  }
  let start = sPos + 6;
  if (start < data.byteLength && data[start] === 0x0d) {
    start += 1;
    if (start < data.byteLength && data[start] === 0x0a) start += 1;
  } else if (start < data.byteLength && data[start] === 0x0a) {
    start += 1;
  }

  if (declaredLength !== null && declaredLength >= 0 && start + declaredLength <= data.byteLength) {
    const checkPos = pdfSkipWsAndComments(
      data,
      start + declaredLength,
      Math.min(data.byteLength, start + declaredLength + 16),
    );
    if (pdfMatchKeywordAt(data, checkPos, 'endstream')) {
      return {
        streamRaw: data.subarray(start, start + declaredLength),
        nextPos: checkPos + 9,
      };
    }
  }

  const endIdx = pdfBytesIndexOf(data, 'endstream', start);
  if (endIdx < 0) {
    const fallbackEnd =
      declaredLength !== null && declaredLength >= 0
        ? Math.min(data.byteLength, start + declaredLength)
        : data.byteLength;
    return { streamRaw: data.subarray(start, fallbackEnd), nextPos: fallbackEnd };
  }
  let streamEnd = endIdx;
  if (streamEnd > start && data[streamEnd - 1] === 0x0a) {
    streamEnd -= 1;
    if (streamEnd > start && data[streamEnd - 1] === 0x0d) streamEnd -= 1;
  } else if (streamEnd > start && data[streamEnd - 1] === 0x0d) {
    streamEnd -= 1;
  }
  return { streamRaw: data.subarray(start, streamEnd), nextPos: endIdx + 9 };
}

function pdfReadBigEndianUint(buf: Uint8Array, pos: number, len: number): number {
  let val = 0;
  for (let i = 0; i < len; i += 1) {
    val = val * 256 + buf[pos + i];
  }
  return val;
}

function pdfBytesToUpperHex(bytes: Uint8Array): string {
  const hex = '0123456789ABCDEF';
  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i];
    out += hex[(b >> 4) & 0x0f] + hex[b & 0x0f];
  }
  return out;
}

function pdfIntToUpperHex(value: number, byteLen: number): string {
  const hex = value.toString(16).toUpperCase();
  return hex.padStart(byteLen * 2, '0');
}

interface ToUnicodeRange {
  start: number;
  end: number;
  byteLen: number;
  dstBase: Uint8Array;
}

interface ToUnicodeMap {
  codeLens: number[];
  exact: Map<string, string>;
  ranges: ToUnicodeRange[];
}

function pdfParseToUnicodeCMap(cmapBytes: Uint8Array): ToUnicodeMap | null {
  const exact = new Map<string, string>();
  const ranges: ToUnicodeRange[] = [];
  const lenSet = new Set<number>();
  let pos = 0;
  let mode: 'none' | 'codespace' | 'bfchar' | 'bfrange' = 'none';
  const end = cmapBytes.byteLength;

  while (pos < end) {
    const tok = pdfParseValue(cmapBytes, pos, end, false);
    if (!tok) break;
    pos = tok.next;

    if (tok.value.t === 'op') {
      const op = tok.value.v;
      if (op === 'begincodespacerange') mode = 'codespace';
      else if (op === 'endcodespacerange') mode = 'none';
      else if (op === 'beginbfchar') mode = 'bfchar';
      else if (op === 'endbfchar') mode = 'none';
      else if (op === 'beginbfrange') mode = 'bfrange';
      else if (op === 'endbfrange') mode = 'none';
      continue;
    }

    if (mode === 'codespace' && tok.value.t === 'str') {
      const hiTok = pdfParseValue(cmapBytes, pos, end, false);
      if (!hiTok) break;
      pos = hiTok.next;
      const len = tok.value.bytes.byteLength;
      if (len >= 1 && len <= 4) lenSet.add(len);
    } else if (mode === 'bfchar' && tok.value.t === 'str') {
      const dstTok = pdfParseValue(cmapBytes, pos, end, false);
      if (!dstTok) break;
      pos = dstTok.next;
      if (dstTok.value.t === 'str') {
        const len = tok.value.bytes.byteLength;
        if (len >= 1 && len <= 4) lenSet.add(len);
        exact.set(pdfBytesToUpperHex(tok.value.bytes), pdfDecodeUtf16Be(dstTok.value.bytes));
      }
    } else if (mode === 'bfrange' && tok.value.t === 'str') {
      const endTok = pdfParseValue(cmapBytes, pos, end, false);
      if (!endTok) break;
      pos = endTok.next;
      const dstTok = pdfParseValue(cmapBytes, pos, end, false);
      if (!dstTok) break;
      pos = dstTok.next;
      if (endTok.value.t !== 'str') continue;
      const byteLen = tok.value.bytes.byteLength;
      if (byteLen < 1 || byteLen > 4 || endTok.value.bytes.byteLength !== byteLen) continue;
      lenSet.add(byteLen);
      const startNum = pdfReadBigEndianUint(tok.value.bytes, 0, byteLen);
      const endNum = pdfReadBigEndianUint(endTok.value.bytes, 0, byteLen);
      if (endNum < startNum) continue;
      if (dstTok.value.t === 'str') {
        ranges.push({
          start: startNum,
          end: endNum,
          byteLen,
          dstBase: dstTok.value.bytes.slice(),
        });
      } else if (dstTok.value.t === 'arr') {
        const count = Math.min(dstTok.value.items.length, endNum - startNum + 1);
        for (let i = 0; i < count; i += 1) {
          const item = dstTok.value.items[i];
          if (item.t === 'str') {
            exact.set(pdfIntToUpperHex(startNum + i, byteLen), pdfDecodeUtf16Be(item.bytes));
          }
        }
      }
    }
  }

  if (exact.size === 0 && ranges.length === 0) return null;
  const codeLens = Array.from(lenSet).sort((a, b) => b - a);
  return { codeLens, exact, ranges };
}

function pdfLookupToUnicodeRange(cmap: ToUnicodeMap, codeVal: number, byteLen: number): string | null {
  for (let i = 0; i < cmap.ranges.length; i += 1) {
    const r = cmap.ranges[i];
    if (r.byteLen === byteLen && codeVal >= r.start && codeVal <= r.end) {
      const delta = codeVal - r.start;
      if (delta > 0xffff) return null;
      const out = r.dstBase.slice();
      let carry = delta;
      for (let k = out.byteLength - 1; k >= 0 && carry > 0; k -= 1) {
        const sum = out[k] + (carry & 0xff);
        out[k] = sum & 0xff;
        carry = (carry >> 8) + (sum >> 8);
      }
      return pdfDecodeUtf16Be(out);
    }
  }
  return null;
}

const WIN_ANSI_80_9F: Record<number, string> = {
  0x80: '€',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8a: 'Š',
  0x8b: '‹',
  0x8c: 'Œ',
  0x8e: 'Ž',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9a: 'š',
  0x9b: '›',
  0x9c: 'œ',
  0x9e: 'ž',
  0x9f: 'Ÿ',
};

const PDF_GLYPH_NAME_MAP: Record<string, string> = {
  space: ' ',
  hyphen: '-',
  endash: '–',
  emdash: '—',
  quoteleft: '‘',
  quoteright: '’',
  quotedblleft: '“',
  quotedblright: '”',
  bullet: '•',
  ellipsis: '…',
  euro: '€',
  Euro: '€',
  fi: 'fi',
  fl: 'fl',
  ff: 'ff',
  ffi: 'ffi',
  ffl: 'ffl',
  periodcentered: '·',
  multiply: '×',
  divide: '÷',
  degree: '°',
  plusminus: '±',
  section: '§',
  paragraph: '¶',
  copyright: '©',
  registered: '®',
  trademark: '™',
};

interface PdfFontInfo {
  isComposite: boolean;
  toUnicode: ToUnicodeMap | null;
  encoding: 'winansi' | 'macroman' | 'pdfdoc';
  differences: Map<number, string> | null;
}

function pdfDecodeSimpleByte(b: number, font: PdfFontInfo | null): string {
  if (font?.differences && font.differences.has(b)) {
    return font.differences.get(b)!;
  }
  if (b === 0x09) return ' ';
  if (b === 0x0a || b === 0x0d) return '\n';
  if (b >= 0x20 && b <= 0x7e) return String.fromCharCode(b);
  if (b >= 0x80 && b <= 0x9f) {
    if (!font || font.encoding === 'winansi') {
      return WIN_ANSI_80_9F[b] ?? '';
    }
    return '';
  }
  if (b >= 0xa0 && b <= 0xff) {
    return String.fromCharCode(b);
  }
  return '';
}

function pdfDecodeTextBytes(bytes: Uint8Array, font: PdfFontInfo | null): string {
  if (bytes.byteLength === 0) return '';
  if (font?.isComposite) {
    if (!font.toUnicode) {
      // 无 ToUnicode 的 Type0/CID 字体不强行解码，避免产生乱码
      return '';
    }
    const cmap = font.toUnicode;
    const lens = cmap.codeLens.length > 0 ? cmap.codeLens : [2];
    const fallbackStep = lens[0] ?? 2;
    let out = '';
    for (let i = 0; i < bytes.byteLength; ) {
      let matched = false;
      for (let li = 0; li < lens.length; li += 1) {
        const len = lens[li];
        if (i + len > bytes.byteLength) continue;
        const slice = bytes.subarray(i, i + len);
        const exact = cmap.exact.get(pdfBytesToUpperHex(slice));
        if (exact !== undefined) {
          out += exact;
          i += len;
          matched = true;
          break;
        }
        const ranged = pdfLookupToUnicodeRange(cmap, pdfReadBigEndianUint(slice, 0, len), len);
        if (ranged !== null) {
          out += ranged;
          i += len;
          matched = true;
          break;
        }
      }
      if (!matched) {
        i += Math.min(fallbackStep, bytes.byteLength - i);
      }
    }
    return out;
  }

  if (font?.toUnicode) {
    const cmap = font.toUnicode;
    const lens = cmap.codeLens.length > 0 ? cmap.codeLens : [1];
    let out = '';
    for (let i = 0; i < bytes.byteLength; ) {
      let matched = false;
      for (let li = 0; li < lens.length; li += 1) {
        const len = lens[li];
        if (i + len > bytes.byteLength) continue;
        const slice = bytes.subarray(i, i + len);
        const exact = cmap.exact.get(pdfBytesToUpperHex(slice));
        if (exact !== undefined) {
          out += exact;
          i += len;
          matched = true;
          break;
        }
        const ranged = pdfLookupToUnicodeRange(cmap, pdfReadBigEndianUint(slice, 0, len), len);
        if (ranged !== null) {
          out += ranged;
          i += len;
          matched = true;
          break;
        }
      }
      if (!matched) {
        out += pdfDecodeSimpleByte(bytes[i], font);
        i += 1;
      }
    }
    return out;
  }

  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += pdfDecodeSimpleByte(bytes[i], font);
  }
  return out;
}

function pdfNormalizePageText(raw: string): string {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0);
  return lines.join('\n').trim();
}

function pdfMergeResourceDict(
  doc: PdfNativeDoc,
  parent: Map<string, PdfVal> | null,
  child: Map<string, PdfVal> | null,
): Map<string, PdfVal> {
  const merged = new Map<string, PdfVal>();
  if (parent) {
    parent.forEach((v, k) => merged.set(k, v));
  }
  if (!child) return merged;
  child.forEach((v, k) => {
    if (k === 'Font' || k === 'XObject') {
      const pSub = parent ? doc.resolveDict(parent.get(k)) : null;
      const cSub = doc.resolveDict(v);
      const subMerged = new Map<string, PdfVal>();
      if (pSub) pSub.forEach((sv, sk) => subMerged.set(sk, sv));
      if (cSub) cSub.forEach((sv, sk) => subMerged.set(sk, sv));
      merged.set(k, { t: 'dict', map: subMerged });
    } else {
      merged.set(k, v);
    }
  });
  return merged;
}

interface PdfNativeDoc {
  bytes: Uint8Array;
  objOffsets: Map<number, number>;
  compressedObjs: Map<number, PdfCompressedRef>;
  objCache: Map<number, PdfIndirectObj | null>;
  objStmCache: Map<number, Map<number, PdfVal>>;
  fontCache: Map<string, PdfFontInfo>;
  sawLzw: boolean;
  budgetTruncated: boolean;
  totalDecompressedBytes: number;
  resolveDict: (val: PdfVal | undefined) => Map<string, PdfVal> | null;
  resolveObj: (refNum: number) => PdfIndirectObj | null;
  resolveVal: (val: PdfVal | undefined, depth?: number) => PdfVal | null;
  decodeStream: (obj: PdfIndirectObj) => Uint8Array | null;
  getFontInfo: (val: PdfVal | undefined, cacheKey: string) => PdfFontInfo | null;
}

function pdfCreateNativeDoc(bytes: Uint8Array): {
  doc: PdfNativeDoc;
  rootRef: number | null;
  encrypted: boolean;
} {
  const objOffsets = new Map<number, number>();
  const compressedObjs = new Map<number, PdfCompressedRef>();
  const objCache = new Map<number, PdfIndirectObj | null>();
  const objStmCache = new Map<number, Map<number, PdfVal>>();
  const fontCache = new Map<string, PdfFontInfo>();

  let rootRef: number | null = null;
  let encrypted = false;
  let doc!: PdfNativeDoc;

  const dictHasEncrypt = (dict: Map<string, PdfVal>): boolean => {
    const enc = dict.get('Encrypt');
    return enc !== undefined && enc.t !== 'null';
  };

  const getDeclaredLength = (dict: Map<string, PdfVal>, ownerNum: number): number | null => {
    const lenVal = dict.get('Length');
    if (!lenVal) return null;
    if (lenVal.t === 'num' && Number.isInteger(lenVal.v) && lenVal.v >= 0) return lenVal.v;
    if (lenVal.t === 'ref' && lenVal.num !== ownerNum) {
      const lenObj = doc.resolveObj(lenVal.num);
      if (lenObj && lenObj.value.t === 'num' && Number.isInteger(lenObj.value.v) && lenObj.value.v >= 0) {
        return lenObj.value.v;
      }
    }
    return null;
  };

  const parseObjectAtOffset = (offset: number): PdfIndirectObj | null => {
    if (offset < 0 || offset >= bytes.byteLength) return null;
    const numTok = pdfReadIntToken(bytes, offset);
    if (!numTok || numTok.num < 0) return null;
    const genTok = pdfReadIntToken(bytes, numTok.next);
    if (!genTok || genTok.num < 0) return null;
    const kwPos = pdfSkipWsAndComments(bytes, genTok.next);
    if (!pdfMatchKeywordAt(bytes, kwPos, 'obj')) return null;
    const valRes = pdfParseValue(bytes, kwPos + 3, bytes.byteLength, true);
    if (!valRes) return null;

    let streamRaw: Uint8Array | null = null;
    if (valRes.value.t === 'dict') {
      const declaredLen = getDeclaredLength(valRes.value.map, numTok.num);
      const streamRes = pdfReadStreamSlice(bytes, valRes.next, declaredLen);
      streamRaw = streamRes.streamRaw;
    }
    return { num: numTok.num, gen: genTok.num, value: valRes.value, streamRaw };
  };

  const decodeSingleFilter = (
    name: string,
    parms: Map<string, PdfVal> | null,
    data: Uint8Array,
  ): Uint8Array | null => {
    if (name === 'FlateDecode' || name === 'Fl') {
      const remain = Math.min(
        PDF_MAX_STREAM_BYTES,
        PDF_MAX_TOTAL_DECOMPRESSED_BYTES - doc.totalDecompressedBytes,
      );
      if (remain <= 0) {
        doc.budgetTruncated = true;
        return null;
      }
      const res = inflateFlateBytes(data, remain);
      if (res.truncated) {
        doc.budgetTruncated = true;
        return null;
      }
      if (!res.data) return null;
      doc.totalDecompressedBytes += res.data.byteLength;
      if (parms) {
        const predVal = doc.resolveVal(parms.get('Predictor'));
        const predictor = predVal && predVal.t === 'num' ? predVal.v : 1;
        if (predictor >= 10) {
          const colsVal = doc.resolveVal(parms.get('Columns'));
          const colorsVal = doc.resolveVal(parms.get('Colors'));
          const bpcVal = doc.resolveVal(parms.get('BitsPerComponent'));
          const columns = colsVal && colsVal.t === 'num' && colsVal.v > 0 ? colsVal.v : 1;
          const colors = colorsVal && colorsVal.t === 'num' && colorsVal.v > 0 ? colorsVal.v : 1;
          const bpc = bpcVal && bpcVal.t === 'num' && bpcVal.v > 0 ? bpcVal.v : 8;
          return applyPngPredictor(res.data, columns, colors, bpc);
        }
      }
      return res.data;
    }
    if (name === 'ASCIIHexDecode' || name === 'AHx') {
      return decodeAsciiHex(data);
    }
    if (name === 'LZWDecode' || name === 'LZW') {
      doc.sawLzw = true;
      return null;
    }
    return null;
  };

  doc = {
    bytes,
    objOffsets,
    compressedObjs,
    objCache,
    objStmCache,
    fontCache,
    sawLzw: false,
    budgetTruncated: false,
    totalDecompressedBytes: 0,
    resolveDict(val) {
      const r = doc.resolveVal(val);
      return r && r.t === 'dict' ? r.map : null;
    },
    resolveVal(val, depth = 0) {
      if (!val || depth > 8) return val ?? null;
      if (val.t === 'ref') {
        const obj = doc.resolveObj(val.num);
        return obj ? obj.value : null;
      }
      return val;
    },
    resolveObj(refNum) {
      if (objCache.has(refNum)) return objCache.get(refNum) ?? null;
      // 占位避免环状引用递归栈溢出
      objCache.set(refNum, null);
      const off = objOffsets.get(refNum);
      if (off !== undefined) {
        const parsed = parseObjectAtOffset(off);
        objCache.set(refNum, parsed);
        return parsed;
      }
      const comp = compressedObjs.get(refNum);
      if (comp) {
        let stmMap = objStmCache.get(comp.streamObjNum);
        if (!stmMap) {
          stmMap = new Map<number, PdfVal>();
          objStmCache.set(comp.streamObjNum, stmMap);
          const stmObj = doc.resolveObj(comp.streamObjNum);
          if (stmObj && stmObj.value.t === 'dict') {
            const decoded = doc.decodeStream(stmObj);
            const nVal = doc.resolveVal(stmObj.value.map.get('N'));
            const firstVal = doc.resolveVal(stmObj.value.map.get('First'));
            const n = nVal && nVal.t === 'num' ? nVal.v : 0;
            const first = firstVal && firstVal.t === 'num' ? firstVal.v : 0;
            if (decoded && n > 0 && first >= 0 && first <= decoded.byteLength) {
              const pairs: Array<{ num: number; rel: number }> = [];
              let p = 0;
              for (let i = 0; i < n; i += 1) {
                const nt = pdfReadIntToken(decoded, p, first);
                if (!nt) break;
                const rt = pdfReadIntToken(decoded, nt.next, first);
                if (!rt) break;
                pairs.push({ num: nt.num, rel: rt.num });
                p = rt.next;
              }
              for (let i = 0; i < pairs.length; i += 1) {
                const startOff = first + pairs[i].rel;
                const endOff =
                  i + 1 < pairs.length
                    ? Math.min(decoded.byteLength, first + pairs[i + 1].rel)
                    : decoded.byteLength;
                if (startOff < 0 || startOff >= decoded.byteLength) continue;
                const valRes = pdfParseValue(decoded, startOff, endOff, true);
                if (valRes) {
                  stmMap.set(pairs[i].num, valRes.value);
                }
              }
            }
          }
        }
        const innerVal = stmMap.get(refNum);
        const obj: PdfIndirectObj | null = innerVal
          ? { num: refNum, gen: 0, value: innerVal, streamRaw: null }
          : null;
        objCache.set(refNum, obj);
        return obj;
      }
      return null;
    },
    decodeStream(obj) {
      if (!obj.streamRaw || obj.value.t !== 'dict') return null;
      const dict = obj.value.map;
      const filterVal = doc.resolveVal(dict.get('Filter'));
      if (!filterVal || filterVal.t === 'null') {
        if (obj.streamRaw.byteLength > PDF_MAX_STREAM_BYTES) {
          doc.budgetTruncated = true;
          return obj.streamRaw.subarray(0, PDF_MAX_STREAM_BYTES);
        }
        return obj.streamRaw;
      }
      const filters: string[] = [];
      if (filterVal.t === 'name') {
        filters.push(filterVal.v);
      } else if (filterVal.t === 'arr') {
        for (const it of filterVal.items) {
          const rf = doc.resolveVal(it);
          if (rf && rf.t === 'name') filters.push(rf.v);
        }
      } else {
        return null;
      }
      const parmsVal = doc.resolveVal(dict.get('DecodeParms'));
      let cur: Uint8Array | null = obj.streamRaw;
      for (let i = 0; i < filters.length && cur; i += 1) {
        let pDict: Map<string, PdfVal> | null = null;
        if (parmsVal) {
          if (parmsVal.t === 'dict') pDict = parmsVal.map;
          else if (parmsVal.t === 'arr') pDict = doc.resolveDict(parmsVal.items[i]);
        }
        cur = decodeSingleFilter(filters[i], pDict, cur);
      }
      return cur;
    },
    getFontInfo(val, cacheKey) {
      if (fontCache.has(cacheKey)) return fontCache.get(cacheKey)!;
      const dict = doc.resolveDict(val);
      if (!dict) return null;
      const subVal = doc.resolveVal(dict.get('Subtype'));
      const subtype = subVal && subVal.t === 'name' ? subVal.v : '';
      const isComposite = subtype === 'Type0';

      let toUnicode: ToUnicodeMap | null = null;
      const tuRef = dict.get('ToUnicode');
      if (tuRef && tuRef.t === 'ref') {
        const tuObj = doc.resolveObj(tuRef.num);
        if (tuObj) {
          const tuBytes = doc.decodeStream(tuObj);
          if (tuBytes && tuBytes.byteLength > 0) {
            toUnicode = pdfParseToUnicodeCMap(tuBytes);
          }
        }
      }

      let encoding: 'winansi' | 'macroman' | 'pdfdoc' = 'winansi';
      let differences: Map<number, string> | null = null;
      const encRaw = dict.get('Encoding');
      const encVal = doc.resolveVal(encRaw);
      if (encVal && encVal.t === 'name') {
        if (encVal.v === 'MacRomanEncoding') encoding = 'macroman';
        else if (encVal.v === 'PDFDocEncoding') encoding = 'pdfdoc';
      } else if (encVal && encVal.t === 'dict') {
        const baseVal = doc.resolveVal(encVal.map.get('BaseEncoding'));
        if (baseVal && baseVal.t === 'name') {
          if (baseVal.v === 'MacRomanEncoding') encoding = 'macroman';
          else if (baseVal.v === 'PDFDocEncoding') encoding = 'pdfdoc';
        }
        const diffVal = doc.resolveVal(encVal.map.get('Differences'));
        if (diffVal && diffVal.t === 'arr') {
          differences = new Map<number, string>();
          let code = 0;
          for (const item of diffVal.items) {
            if (item.t === 'num' && Number.isInteger(item.v)) {
              code = item.v;
            } else if (item.t === 'name') {
              const mapped = PDF_GLYPH_NAME_MAP[item.v];
              if (mapped !== undefined) differences.set(code, mapped);
              code += 1;
            }
          }
        }
      }

      const info: PdfFontInfo = { isComposite, toUnicode, encoding, differences };
      fontCache.set(cacheKey, info);
      return info;
    },
  };

  const parseClassicXref = (startOffset: number): number | null => {
    let pos = startOffset + 4; // skip 'xref'
    while (pos < bytes.byteLength) {
      pos = pdfSkipWsAndComments(bytes, pos);
      if (pos >= bytes.byteLength) break;
      if (pdfMatchKeywordAt(bytes, pos, 'trailer')) {
        const tRes = pdfParseValue(bytes, pos + 7, bytes.byteLength, true);
        if (tRes && tRes.value.t === 'dict') {
          if (dictHasEncrypt(tRes.value.map)) encrypted = true;
          const rVal = tRes.value.map.get('Root');
          if (rootRef === null && rVal && rVal.t === 'ref') rootRef = rVal.num;
          const pVal = tRes.value.map.get('Prev');
          if (pVal && pVal.t === 'num' && Number.isInteger(pVal.v) && pVal.v >= 0) {
            return pVal.v;
          }
        }
        return null;
      }
      const firstTok = pdfReadIntToken(bytes, pos);
      if (!firstTok) break;
      const countTok = pdfReadIntToken(bytes, firstTok.next);
      if (!countTok || countTok.num < 0) break;
      pos = countTok.next;
      for (let i = 0; i < countTok.num; i += 1) {
        const offTok = pdfReadIntToken(bytes, pos);
        if (!offTok) break;
        const genTok = pdfReadIntToken(bytes, offTok.next);
        if (!genTok) break;
        const flagPos = pdfSkipWsAndComments(bytes, genTok.next);
        const flagWord = pdfReadWord(bytes, flagPos);
        pos = flagWord.next;
        const objNum = firstTok.num + i;
        if (flagWord.word === 'n' && offTok.num >= 0 && !objOffsets.has(objNum)) {
          objOffsets.set(objNum, offTok.num);
        }
      }
    }
    return null;
  };

  const parseXrefStreamAt = (offset: number): number | null => {
    const obj = parseObjectAtOffset(offset);
    if (!obj || obj.value.t !== 'dict') return null;
    const dict = obj.value.map;
    const typeVal = dict.get('Type');
    if (!typeVal || typeVal.t !== 'name' || typeVal.v !== 'XRef') return null;
    if (dictHasEncrypt(dict)) encrypted = true;
    const rVal = dict.get('Root');
    if (rootRef === null && rVal && rVal.t === 'ref') rootRef = rVal.num;

    const wVal = dict.get('W');
    const sizeVal = dict.get('Size');
    const decoded = doc.decodeStream(obj);
    if (decoded && wVal && wVal.t === 'arr' && wVal.items.length >= 3) {
      const w0 = wVal.items[0].t === 'num' ? wVal.items[0].v : 0;
      const w1 = wVal.items[1].t === 'num' ? wVal.items[1].v : 0;
      const w2 = wVal.items[2].t === 'num' ? wVal.items[2].v : 0;
      const entrySize = w0 + w1 + w2;
      if (entrySize > 0) {
        const idxArr: number[] = [];
        const rawIdx = dict.get('Index');
        if (rawIdx && rawIdx.t === 'arr' && rawIdx.items.length >= 2) {
          for (const it of rawIdx.items) {
            if (it.t === 'num') idxArr.push(it.v);
          }
        } else if (sizeVal && sizeVal.t === 'num' && sizeVal.v > 0) {
          idxArr.push(0, sizeVal.v);
        }
        let cursor = 0;
        for (let p = 0; p + 1 < idxArr.length; p += 2) {
          const first = idxArr[p];
          const count = idxArr[p + 1];
          for (let i = 0; i < count; i += 1) {
            if (cursor + entrySize > decoded.byteLength) break;
            const type = w0 === 0 ? 1 : pdfReadBigEndianUint(decoded, cursor, w0);
            const f1 = w1 === 0 ? 0 : pdfReadBigEndianUint(decoded, cursor + w0, w1);
            const f2 = w2 === 0 ? 0 : pdfReadBigEndianUint(decoded, cursor + w0 + w1, w2);
            const objNum = first + i;
            if (!objOffsets.has(objNum) && !compressedObjs.has(objNum)) {
              if (type === 1) objOffsets.set(objNum, f1);
              else if (type === 2) compressedObjs.set(objNum, { streamObjNum: f1, index: f2 });
            }
            cursor += entrySize;
          }
        }
      }
    }

    const pVal = dict.get('Prev');
    if (pVal && pVal.t === 'num' && Number.isInteger(pVal.v) && pVal.v >= 0) {
      return pVal.v;
    }
    return null;
  };

  // 1) 优先从末尾 startxref 开始解析 xref 表 / XRef 流
  const tailStart = Math.max(0, bytes.byteLength - 65536);
  let searchEnd = bytes.byteLength;
  let startXrefOffset: number | null = null;
  while (searchEnd > tailStart) {
    const idx = pdfBytesLastIndexOf(bytes, 'startxref', tailStart, searchEnd);
    if (idx < 0) break;
    if (pdfMatchKeywordAt(bytes, idx, 'startxref')) {
      const offTok = pdfReadIntToken(bytes, idx + 9);
      if (offTok && offTok.num >= 0 && offTok.num < bytes.byteLength) {
        startXrefOffset = offTok.num;
        break;
      }
    }
    searchEnd = idx;
  }

  const visitedXrefs = new Set<number>();
  let nextXref = startXrefOffset;
  let chainSteps = 0;
  while (nextXref !== null && chainSteps < PDF_MAX_XREF_CHAIN && !visitedXrefs.has(nextXref)) {
    visitedXrefs.add(nextXref);
    chainSteps += 1;
    const at = pdfSkipWsAndComments(bytes, nextXref);
    if (pdfMatchKeywordAt(bytes, at, 'xref')) {
      nextXref = parseClassicXref(at);
    } else {
      nextXref = parseXrefStreamAt(at);
    }
    if (encrypted) break;
  }

  // 2) 若 startxref 缺失或未找到 /Root，退化到扫描 obj...endobj 与末尾 trailer
  if (!encrypted && (rootRef === null || (objOffsets.size === 0 && compressedObjs.size === 0))) {
    const tailScanStart = Math.max(0, bytes.byteLength - PDF_FALLBACK_TAIL_SCAN_BYTES);
    let trPos = tailScanStart;
    while (trPos < bytes.byteLength) {
      const foundTr = pdfBytesIndexOf(bytes, 'trailer', trPos);
      if (foundTr < 0) break;
      if (pdfMatchKeywordAt(bytes, foundTr, 'trailer')) {
        const tRes = pdfParseValue(bytes, foundTr + 7, bytes.byteLength, true);
        if (tRes && tRes.value.t === 'dict') {
          if (dictHasEncrypt(tRes.value.map)) encrypted = true;
          const rVal = tRes.value.map.get('Root');
          if (rootRef === null && rVal && rVal.t === 'ref') rootRef = rVal.num;
        }
        trPos = tRes ? tRes.next : foundTr + 7;
      } else {
        trPos = foundTr + 7;
      }
    }

    const scanLimit = Math.min(bytes.byteLength, PDF_MAX_FILE_BYTES);
    let pos = 0;
    while (!encrypted && pos < scanLimit) {
      const objIdx = pdfBytesIndexOf(bytes, 'obj', pos, scanLimit);
      if (objIdx < 0) break;
      if (!pdfMatchKeywordAt(bytes, objIdx, 'obj', scanLimit)) {
        pos = objIdx + 3;
        continue;
      }
      // 向前最多 32 字节确认形如 "<num> <gen> obj"
      const backStart = Math.max(0, objIdx - 32);
      const headerStr = pdfBytesToLatin1(bytes, backStart, objIdx);
      const hdrMatch = /(?:^|[\s\r\n%])(\d{1,9})[\t ]+(\d{1,6})[\t\r\n ]+$/.exec(headerStr);
      if (!hdrMatch) {
        pos = objIdx + 3;
        continue;
      }
      const objNum = Number(hdrMatch[1]);
      const absStart = objIdx - hdrMatch[0].length + (/\s|%/.test(hdrMatch[0][0]) ? 1 : 0);
      if (!objOffsets.has(objNum)) {
        objOffsets.set(objNum, absStart);
      }
      const valRes = pdfParseValue(bytes, objIdx + 3, bytes.byteLength, true);
      if (valRes) {
        if (valRes.value.t === 'dict') {
          const tVal = valRes.value.map.get('Type');
          if (tVal && tVal.t === 'name') {
            if (tVal.v === 'Catalog' && rootRef === null) rootRef = objNum;
            if (tVal.v === 'XRef') {
              if (dictHasEncrypt(valRes.value.map)) encrypted = true;
              const rVal = valRes.value.map.get('Root');
              if (rootRef === null && rVal && rVal.t === 'ref') rootRef = rVal.num;
            }
          }
        }
        const sPos = pdfSkipWsAndComments(bytes, valRes.next);
        if (pdfMatchKeywordAt(bytes, sPos, 'stream')) {
          const endStreamIdx = pdfBytesIndexOf(bytes, 'endstream', sPos + 6);
          pos = endStreamIdx >= 0 ? endStreamIdx + 9 : sPos + 6;
          continue;
        }
        pos = valRes.next;
      } else {
        pos = objIdx + 3;
      }
    }
  }

  return { doc, rootRef, encrypted };
}

function pdfExtractContentText(
  doc: PdfNativeDoc,
  streamBytes: Uint8Array,
  resources: Map<string, PdfVal>,
  visitedForms: Set<number>,
  depth: number,
  budget: { remainingChars: number; truncated: boolean },
): string {
  const fontMap = doc.resolveDict(resources.get('Font'));
  const xObjMap = doc.resolveDict(resources.get('XObject'));
  let fontName = '';
  let fontSize = 12;
  let tx = 0;
  let ty = 0;
  let hasTextPos = false;
  const stack: Array<{ fontName: string; fontSize: number; tx: number; ty: number; hasTextPos: boolean }> = [];
  const operands: PdfVal[] = [];
  let out = '';
  let pos = 0;
  const end = streamBytes.byteLength;

  const appendText = (s: string) => {
    if (!s || budget.remainingChars <= 0) return;
    if (s.length > budget.remainingChars) {
      out += s.slice(0, budget.remainingChars);
      budget.remainingChars = 0;
      budget.truncated = true;
      return;
    }
    out += s;
    budget.remainingChars -= s.length;
  };

  const ensureBreak = (ch: '\n' | ' ') => {
    if (!out) return;
    const last = out[out.length - 1];
    if (ch === '\n') {
      if (last !== '\n') appendText('\n');
    } else if (last !== ' ' && last !== '\n' && last !== '\t') {
      appendText(' ');
    }
  };

  const resolveActiveFont = (): PdfFontInfo | null => {
    if (!fontMap || !fontName) return null;
    const fVal = fontMap.get(fontName);
    if (!fVal) return null;
    const cacheKey = fVal.t === 'ref' ? `r:${fVal.num}` : `n:${fontName}`;
    return doc.getFontInfo(fVal, cacheKey);
  };

  while (pos < end && budget.remainingChars > 0) {
    const tok = pdfParseValue(streamBytes, pos, end, false);
    if (!tok) break;
    pos = tok.next;

    if (tok.value.t !== 'op') {
      operands.push(tok.value);
      continue;
    }

    const op = tok.value.v;
    if (op === 'BI') {
      // 跳过内联图像二进制体
      const idIdx = pdfBytesIndexOf(streamBytes, 'ID', pos, end);
      if (idIdx < 0) break;
      let imgPos = idIdx + 2;
      if (imgPos < end && pdfIsWhitespace(streamBytes[imgPos])) imgPos += 1;
      let foundEi = -1;
      while (imgPos < end) {
        const eiIdx = pdfBytesIndexOf(streamBytes, 'EI', imgPos, end);
        if (eiIdx < 0) break;
        const beforeOk = eiIdx > idIdx + 2 && pdfIsWhitespace(streamBytes[eiIdx - 1]);
        const afterPos = eiIdx + 2;
        const afterOk = afterPos >= end || pdfIsWhitespace(streamBytes[afterPos]) || pdfIsDelimiter(streamBytes[afterPos]);
        if (beforeOk && afterOk) {
          foundEi = afterPos;
          break;
        }
        imgPos = eiIdx + 2;
      }
      pos = foundEi >= 0 ? foundEi : end;
      operands.length = 0;
      continue;
    }

    if (op === 'q') {
      if (stack.length < 64) {
        stack.push({ fontName, fontSize, tx, ty, hasTextPos });
      }
    } else if (op === 'Q') {
      const prev = stack.pop();
      if (prev) {
        fontName = prev.fontName;
        fontSize = prev.fontSize;
        tx = prev.tx;
        ty = prev.ty;
        hasTextPos = prev.hasTextPos;
      }
    } else if (op === 'BT') {
      tx = 0;
      ty = 0;
      hasTextPos = false;
      ensureBreak('\n');
    } else if (op === 'ET') {
      hasTextPos = false;
    } else if (op === 'Tf') {
      if (operands.length >= 2) {
        const nameOp = operands[operands.length - 2];
        const sizeOp = operands[operands.length - 1];
        if (nameOp.t === 'name') fontName = nameOp.v;
        if (sizeOp.t === 'num' && sizeOp.v !== 0) fontSize = Math.abs(sizeOp.v);
      }
    } else if (op === 'Td' || op === 'TD') {
      if (operands.length >= 2) {
        const dxOp = operands[operands.length - 2];
        const dyOp = operands[operands.length - 1];
        if (dxOp.t === 'num' && dyOp.t === 'num') {
          tx += dxOp.v;
          ty += dyOp.v;
          if (Math.abs(dyOp.v) > 1) ensureBreak('\n');
          else if (dxOp.v > fontSize * 0.2) ensureBreak(' ');
        }
      }
    } else if (op === 'T*') {
      ensureBreak('\n');
    } else if (op === 'Tm') {
      if (operands.length >= 6) {
        const nxOp = operands[operands.length - 2];
        const nyOp = operands[operands.length - 1];
        if (nxOp.t === 'num' && nyOp.t === 'num') {
          if (hasTextPos) {
            if (Math.abs(nyOp.v - ty) > Math.max(1, fontSize * 0.35)) {
              ensureBreak('\n');
            } else if (nxOp.v - tx > fontSize * 0.2) {
              ensureBreak(' ');
            }
          }
          tx = nxOp.v;
          ty = nyOp.v;
          hasTextPos = true;
        }
      }
    } else if (op === 'Tj') {
      const strOp = operands[operands.length - 1];
      if (strOp && strOp.t === 'str') {
        appendText(pdfDecodeTextBytes(strOp.bytes, resolveActiveFont()));
      }
    } else if (op === 'TJ') {
      const arrOp = operands[operands.length - 1];
      if (arrOp && arrOp.t === 'arr') {
        const activeFont = resolveActiveFont();
        for (const item of arrOp.items) {
          if (item.t === 'str') {
            appendText(pdfDecodeTextBytes(item.bytes, activeFont));
          } else if (item.t === 'num' && item.v < -120) {
            ensureBreak(' ');
          }
        }
      }
    } else if (op === "'") {
      ensureBreak('\n');
      const strOp = operands[operands.length - 1];
      if (strOp && strOp.t === 'str') {
        appendText(pdfDecodeTextBytes(strOp.bytes, resolveActiveFont()));
      }
    } else if (op === '"') {
      ensureBreak('\n');
      if (operands.length >= 3) {
        const strOp = operands[operands.length - 1];
        if (strOp && strOp.t === 'str') {
          appendText(pdfDecodeTextBytes(strOp.bytes, resolveActiveFont()));
        }
      }
    } else if (op === 'Do' && depth < PDF_MAX_FORM_DEPTH && xObjMap) {
      const nameOp = operands[operands.length - 1];
      if (nameOp && nameOp.t === 'name') {
        const xRef = xObjMap.get(nameOp.v);
        if (xRef && xRef.t === 'ref' && !visitedForms.has(xRef.num)) {
          const xObj = doc.resolveObj(xRef.num);
          if (xObj && xObj.value.t === 'dict') {
            const sub = doc.resolveVal(xObj.value.map.get('Subtype'));
            if (sub && sub.t === 'name' && sub.v === 'Form') {
              visitedForms.add(xRef.num);
              const formBytes = doc.decodeStream(xObj);
              if (formBytes && formBytes.byteLength > 0) {
                const formRes = doc.resolveDict(xObj.value.map.get('Resources'));
                const mergedRes = pdfMergeResourceDict(doc, resources, formRes);
                const formText = pdfExtractContentText(
                  doc,
                  formBytes,
                  mergedRes,
                  visitedForms,
                  depth + 1,
                  budget,
                );
                if (formText.trim()) {
                  ensureBreak('\n');
                  appendText(formText);
                }
              }
              visitedForms.delete(xRef.num);
            }
          }
        }
      }
    }
    operands.length = 0;
  }

  return out;
}

/**
 * 纯 JS PDF 文字层提取器（供 React Native / Hermes 等非 Web 环境使用）。
 * 零网络、零外部 worker、不依赖任何浏览器专属图形/流 API。
 */
export async function parsePdfBytesNative(
  fileName: string,
  bytes: Uint8Array,
): Promise<ParsedStudyFile> {
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('PDF 文件为空，无法本地提取文字');
  }
  const headerIdx = pdfBytesIndexOf(bytes, '%PDF-', 0, Math.min(bytes.byteLength, 1024));
  if (headerIdx < 0) {
    throw new Error('PDF 文件格式无效或已损坏（缺少 %PDF 文件头）');
  }

  const sizeTruncated = bytes.byteLength > PDF_MAX_FILE_BYTES;
  const { doc, rootRef, encrypted } = pdfCreateNativeDoc(bytes);
  if (encrypted) {
    throw new Error('该 PDF 已加密，无法本地提取文字');
  }
  if (doc.objOffsets.size === 0 && doc.compressedObjs.size === 0) {
    throw new Error('PDF 文件结构已损坏，无法本地提取文字');
  }

  interface CollectedPage {
    pageObj: PdfIndirectObj;
    resources: Map<string, PdfVal>;
  }
  const collected: CollectedPage[] = [];
  const visitedNodes = new Set<number>();
  let pageTruncated = false;

  const walkPageNode = (nodeNum: number, inheritedRes: Map<string, PdfVal> | null) => {
    if (visitedNodes.has(nodeNum)) return;
    if (collected.length >= PDF_MAX_PAGES) {
      pageTruncated = true;
      return;
    }
    visitedNodes.add(nodeNum);
    const obj = doc.resolveObj(nodeNum);
    if (!obj || obj.value.t !== 'dict') return;
    const dict = obj.value.map;
    const localRes = doc.resolveDict(dict.get('Resources'));
    const mergedRes = pdfMergeResourceDict(doc, inheritedRes, localRes);
    const typeVal = doc.resolveVal(dict.get('Type'));
    const typeName = typeVal && typeVal.t === 'name' ? typeVal.v : '';
    const kidsVal = doc.resolveVal(dict.get('Kids'));

    if (typeName === 'Pages' || (kidsVal && kidsVal.t === 'arr')) {
      if (kidsVal && kidsVal.t === 'arr') {
        for (const kid of kidsVal.items) {
          if (collected.length >= PDF_MAX_PAGES) {
            pageTruncated = true;
            return;
          }
          if (kid.t === 'ref') {
            walkPageNode(kid.num, mergedRes);
          }
        }
      }
      return;
    }
    if (typeName === 'Page' || dict.has('Contents')) {
      collected.push({ pageObj: obj, resources: mergedRes });
    }
  };

  if (rootRef !== null) {
    const rootObj = doc.resolveObj(rootRef);
    const rootDict = rootObj && rootObj.value.t === 'dict' ? rootObj.value.map : null;
    const pagesRef = rootDict ? rootDict.get('Pages') : undefined;
    if (pagesRef && pagesRef.t === 'ref') {
      walkPageNode(pagesRef.num, null);
    } else if (pagesRef && pagesRef.t === 'dict') {
      const kidsVal = doc.resolveVal(pagesRef.map.get('Kids'));
      const baseRes = doc.resolveDict(pagesRef.map.get('Resources'));
      if (kidsVal && kidsVal.t === 'arr') {
        for (const kid of kidsVal.items) {
          if (collected.length >= PDF_MAX_PAGES) {
            pageTruncated = true;
            break;
          }
          if (kid.t === 'ref') walkPageNode(kid.num, baseRes);
        }
      }
    }
  }

  // 若未从 Catalog/Pages 拿到页面，兜底按 /Type /Page 扫描对象（保底不空手）
  if (collected.length === 0) {
    const allNums = Array.from(doc.objOffsets.keys()).sort((a, b) => a - b);
    for (const num of allNums) {
      if (collected.length >= PDF_MAX_PAGES) {
        pageTruncated = true;
        break;
      }
      const obj = doc.resolveObj(num);
      if (!obj || obj.value.t !== 'dict') continue;
      const tVal = doc.resolveVal(obj.value.map.get('Type'));
      if (tVal && tVal.t === 'name' && tVal.v === 'Page') {
        const res = pdfMergeResourceDict(doc, null, doc.resolveDict(obj.value.map.get('Resources')));
        collected.push({ pageObj: obj, resources: res });
      }
    }
  }

  const pages: ParsedPage[] = [];
  const budget = { remainingChars: PDF_MAX_TEXT_CHARS, truncated: false };

  for (let i = 0; i < collected.length; i += 1) {
    if (budget.remainingChars <= 0) {
      budget.truncated = true;
      break;
    }
    const { pageObj, resources } = collected[i];
    const pageDict = pageObj.value.t === 'dict' ? pageObj.value.map : null;
    if (!pageDict) continue;
    const contentsVal = pageDict.get('Contents');
    if (!contentsVal) continue;

    const streamChunks: Uint8Array[] = [];
    let chunkTotal = 0;
    const pushContentObj = (obj: PdfIndirectObj | null) => {
      if (!obj) return;
      const decoded = doc.decodeStream(obj);
      if (decoded && decoded.byteLength > 0) {
        if (chunkTotal + decoded.byteLength > PDF_MAX_STREAM_BYTES * 2) {
          doc.budgetTruncated = true;
          return;
        }
        streamChunks.push(decoded);
        streamChunks.push(new Uint8Array([0x0a]));
        chunkTotal += decoded.byteLength + 1;
      }
    };

    if (contentsVal.t === 'ref') {
      const target = doc.resolveObj(contentsVal.num);
      if (target && target.value.t === 'arr') {
        for (const it of target.value.items) {
          if (it.t === 'ref') pushContentObj(doc.resolveObj(it.num));
        }
      } else {
        pushContentObj(target);
      }
    } else if (contentsVal.t === 'arr') {
      for (const it of contentsVal.items) {
        if (it.t === 'ref') pushContentObj(doc.resolveObj(it.num));
      }
    }

    if (streamChunks.length === 0) continue;
    const combined = concatUint8Arrays(streamChunks, chunkTotal);
    const rawText = pdfExtractContentText(doc, combined, resources, new Set<number>(), 0, budget);
    const normalized = pdfNormalizePageText(rawText);
    if (normalized) {
      pages.push({ pageRef: `第${i + 1}页`, text: normalized });
    }
  }

  if (pages.length === 0 && doc.sawLzw) {
    throw new Error('该 PDF 使用了 LZW 压缩，暂不支持在移动端本地提取文字');
  }

  const notices: string[] = [];
  if (sizeTruncated) notices.push('文件超过 40MB 保护上限，部分内容可能未提取');
  if (pageTruncated) notices.push(`文档超过 ${PDF_MAX_PAGES} 页上限，仅提取前 ${PDF_MAX_PAGES} 页`);
  if (doc.budgetTruncated || budget.truncated) {
    notices.push('内容体积超过保护上限，已截断后续文字');
  }
  if (notices.length > 0 && pages.length > 0) {
    const lastIdx = pages.length - 1;
    pages[lastIdx] = {
      ...pages[lastIdx],
      text: `${pages[lastIdx].text}\n（注：${notices.join('；')}）`,
    };
  }

  return finalize(fileName, 'pdf', pages);
}

interface PdfjsWorkerModule {
  WorkerMessageHandler?: unknown;
}

function unwrapPdfjsWorker(mod: unknown): PdfjsWorkerModule | null {
  if (!mod || typeof mod !== 'object') return null;
  const record = mod as { WorkerMessageHandler?: unknown; default?: unknown };
  if (record.WorkerMessageHandler) return record;
  if (record.default && typeof record.default === 'object') {
    const nested = record.default as { WorkerMessageHandler?: unknown };
    if (nested.WorkerMessageHandler) return nested;
  }
  return null;
}

export async function parsePdfBytes(fileName: string, bytes: Uint8Array): Promise<ParsedStudyFile> {
  if (!isWebPdfRuntime()) {
    return parsePdfBytesNative(fileName, bytes);
  }
  let pdfjs: {
    getDocument: (src: Record<string, unknown>) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: Array<{ str?: string }> }> }>; destroy: () => Promise<void> }> };
    GlobalWorkerOptions?: { workerSrc: string };
  };
  try {
    const globalScope = globalThis as { pdfjsWorker?: PdfjsWorkerModule };
    let workerReady = Boolean(globalScope.pdfjsWorker?.WorkerMessageHandler);
    let workerInitError = '';

    if (!workerReady) {
      try {
        // 仅在 Web 分支加载 pdf.worker.js，走主线程假 worker，避免依赖外部 workerSrc
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const loadedWorker = unwrapPdfjsWorker(require('pdfjs-dist/legacy/build/pdf.worker.js'));
        if (loadedWorker?.WorkerMessageHandler) {
          globalScope.pdfjsWorker = loadedWorker;
          workerReady = true;
        } else {
          workerInitError = 'pdf.worker.js 未导出 WorkerMessageHandler';
        }
      } catch (err) {
        workerInitError = err instanceof Error ? err.message : String(err);
      }
    }

    const mod = (await import('pdfjs-dist/legacy/build/pdf.js')) as unknown as {
      default?: typeof pdfjs;
    };
    pdfjs = (mod.default ?? mod) as unknown as typeof pdfjs;

    if (!workerReady && pdfjs.GlobalWorkerOptions) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        if (typeof require !== 'undefined' && typeof require.resolve === 'function') {
          pdfjs.GlobalWorkerOptions.workerSrc = require.resolve(
            'pdfjs-dist/legacy/build/pdf.worker.js',
          );
          workerReady = true;
        }
      } catch (err) {
        if (!workerInitError) workerInitError = err instanceof Error ? err.message : String(err);
      }
    }
    if (!workerReady) {
      throw new Error(
        `PDF 解析引擎在当前运行环境初始化失败（${workerInitError || '无法加载本地 worker 模块'}）`,
      );
    }
  } catch (e) {
    throw new Error('PDF 解析组件加载失败：' + (e as Error).message);
  }
  const safeData =
    bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes as ArrayBufferLike);
  const task = pdfjs.getDocument({
    data: safeData,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
    disableFontFace: true,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
  });
  const doc = await task.promise;
  const pages: ParsedPage[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => (typeof it.str === 'string' ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) pages.push({ pageRef: `第${i}页`, text });
    }
  } finally {
    await doc.destroy();
  }
  return finalize(fileName, 'pdf', pages);
}

function finalize(fileName: string, kind: StudyFileKind, pages: ParsedPage[]): ParsedStudyFile {
  const text = pages.map((p) => p.text).join('\n\n').trim();
  return {
    fileName,
    kind,
    title: fileName.replace(/\.[^.]+$/, ''),
    pages,
    text,
    charCount: text.length,
  };
}

export async function parseStudyFileBytes(fileName: string, bytes: Uint8Array): Promise<ParsedStudyFile> {
  const kind = detectStudyFileKind(fileName);
  if (!kind) {
    throw new Error('暂不支持该文件类型，请选择 PDF / PPTX / DOCX / TXT / MD');
  }
  if (kind === 'pptx') return parsePptxBytes(fileName, bytes);
  if (kind === 'docx') return parseDocxBytes(fileName, bytes);
  if (kind === 'pdf') return parsePdfBytes(fileName, bytes);
  const text = decodeUtf8(bytes).replace(/\r\n/g, '\n').trim();
  const pages = text ? [{ pageRef: '全文', text }] : [];
  return finalize(fileName, kind, pages);
}

export async function parseStudyFileBase64(fileName: string, base64: string): Promise<ParsedStudyFile> {
  return parseStudyFileBytes(fileName, decodeBase64ToBytes(base64));
}
