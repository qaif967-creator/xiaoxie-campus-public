import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  decodeBase64ToBytes,
  detectStudyFileKind,
  parseDocxBytes,
  parsePdfBytes,
  parsePdfBytesNative,
  parsePptxBytes,
  parseStudyFileBytes,
} from '../../src/study/fileParsers';

async function makeZip(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  const arr = await zip.generateAsync({ type: 'uint8array' });
  return new Uint8Array(arr);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const c of chunks) len += c.byteLength;
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function asciiBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) {
    out[i] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

function buildPdf(objects: Array<{ num: number; body: Uint8Array }>, opts?: { trailerExtra?: string; omitXref?: boolean }): Uint8Array {
  const parts: Uint8Array[] = [asciiBytes('%PDF-1.4\n')];
  let cursor = parts[0].byteLength;
  const offsets = new Map<number, number>();
  let maxNum = 0;

  for (const obj of objects) {
    offsets.set(obj.num, cursor);
    if (obj.num > maxNum) maxNum = obj.num;
    const head = asciiBytes(`${obj.num} 0 obj\n`);
    const tail = asciiBytes('\nendobj\n');
    parts.push(head, obj.body, tail);
    cursor += head.byteLength + obj.body.byteLength + tail.byteLength;
  }

  if (opts?.omitXref) {
    parts.push(asciiBytes(`trailer\n<< /Root 1 0 R ${opts.trailerExtra ?? ''} >>\n%%EOF\n`));
    return concatBytes(parts);
  }

  const xrefPos = cursor;
  const size = maxNum + 1;
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n <= maxNum; n += 1) {
    const off = offsets.get(n);
    if (off !== undefined) {
      xref += `${String(off).padStart(10, '0')} 00000 n \n`;
    } else {
      xref += '0000000000 65535 f \n';
    }
  }
  xref += `trailer\n<< /Size ${size} /Root 1 0 R ${opts?.trailerExtra ?? ''} >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  parts.push(asciiBytes(xref));
  return concatBytes(parts);
}

function buildStreamObj(dictExtra: string, rawBytes: Uint8Array): Uint8Array {
  const prefix = asciiBytes(
    `<< ${dictExtra}${dictExtra ? ' ' : ''}/Length ${rawBytes.byteLength} >>\nstream\n`,
  );
  const suffix = asciiBytes('\nendstream');
  return concatBytes([prefix, rawBytes, suffix]);
}

function makeSimplePdf(text: string): Uint8Array {
  const stream = asciiBytes(`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`);
  return buildPdf([
    { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
    { num: 2, body: asciiBytes('<< /Type /Pages /Kids [3 0 R] /Count 1 >>') },
    {
      num: 3,
      body: asciiBytes(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      ),
    },
    { num: 4, body: buildStreamObj('', stream) },
    { num: 5, body: asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') },
  ]);
}

describe('学习资料本地解析 fileParsers（T-027）', () => {
  it('按扩展名识别 PDF/PPTX/DOCX/TXT/MD 并拒绝不支持类型', () => {
    expect(detectStudyFileKind('金融工程学.pdf')).toBe('pdf');
    expect(detectStudyFileKind('讲义.PPTX')).toBe('pptx');
    expect(detectStudyFileKind('笔记.docx')).toBe('docx');
    expect(detectStudyFileKind('重点.txt')).toBe('txt');
    expect(detectStudyFileKind('README.md')).toBe('md');
    expect(detectStudyFileKind('图片.png')).toBeNull();
  });

  it('解析 PPTX：按幻灯片页码溯源提取文本', async () => {
    const bytes = await makeZip({
      'ppt/slides/slide1.xml':
        '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>远期定价</a:t></a:r><a:r><a:t>与套期保值</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
      'ppt/slides/slide2.xml':
        '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>无套利定价 &amp; 复制组合</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    });
    const parsed = await parsePptxBytes('远期讲义.pptx', bytes);
    expect(parsed.kind).toBe('pptx');
    expect(parsed.title).toBe('远期讲义');
    expect(parsed.pages).toHaveLength(2);
    expect(parsed.pages[0].pageRef).toBe('第1张幻灯片');
    expect(parsed.pages[0].text).toContain('远期定价与套期保值');
    expect(parsed.pages[1].text).toContain('无套利定价 & 复制组合');
    expect(parsed.charCount).toBeGreaterThan(10);
  });

  it('解析 DOCX：提取正文段落并保留 XML 实体解码', async () => {
    const bytes = await makeZip({
      'word/document.xml':
        '<w:document><w:body><w:p><w:r><w:t>第一章 期货合约</w:t></w:r></w:p><w:p><w:r><w:t>保证金与逐日盯市 &lt;重点&gt;</w:t></w:r></w:p></w:body></w:document>',
    });
    const parsed = await parseDocxBytes('期货笔记.docx', bytes);
    expect(parsed.kind).toBe('docx');
    expect(parsed.pages[0].pageRef).toBe('文档正文');
    expect(parsed.text).toContain('第一章 期货合约');
    expect(parsed.text).toContain('保证金与逐日盯市 <重点>');
  });

  it('解析纯文本 PDF：逐页提取文本并标注第 N 页', async () => {
    const bytes = makeSimplePdf('Hello Campus PDF');
    const parsed = await parsePdfBytes('sample.pdf', bytes);
    expect(parsed.kind).toBe('pdf');
    expect(parsed.pages.length).toBeGreaterThanOrEqual(1);
    expect(parsed.pages[0].pageRef).toBe('第1页');
    expect(parsed.text).toContain('Hello Campus PDF');
  });

  it('(a) 原生提取不压缩流 + WinAnsi 英文（转义、八进制、hex、TJ 与 /Kids 页序）', async () => {
    const page1Stream = asciiBytes(
      'BT /F1 12 Tf 20 100 Td (Alpha \\(1\\) \\\\ \\101\\040) Tj <4869> Tj 0 -14 Td [(Quote) -220 (\\223ok\\224)] TJ (Next) \' 0 0 (Last) " ET',
    );
    const page2Stream = asciiBytes('BT /F1 12 Tf 20 100 Td (Second Page) Tj ET');
    // 故意让第二页对象号(3)小于第一页对象号(6)，验证按 /Kids 顺序而非对象号排序
    const bytes = buildPdf([
      { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
      { num: 2, body: asciiBytes('<< /Type /Pages /Kids [6 0 R 3 0 R] /Count 2 >>') },
      {
        num: 3,
        body: asciiBytes(
          '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        ),
      },
      { num: 4, body: buildStreamObj('', page2Stream) },
      {
        num: 5,
        body: asciiBytes(
          '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        ),
      },
      {
        num: 6,
        body: asciiBytes(
          '<< /Type /Page /Parent 2 0 R /Contents 7 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        ),
      },
      { num: 7, body: buildStreamObj('', page1Stream) },
    ]);

    const parsed = await parsePdfBytesNative('winansi.pdf', bytes);
    expect(parsed.pages).toHaveLength(2);
    expect(parsed.pages[0].pageRef).toBe('第1页');
    expect(parsed.pages[0].text).toContain('Alpha (1) \\ A Hi');
    expect(parsed.pages[0].text).toContain('Quote “ok”');
    expect(parsed.pages[0].text).toContain('Next');
    expect(parsed.pages[0].text).toContain('Last');
    expect(parsed.pages[1].pageRef).toBe('第2页');
    expect(parsed.pages[1].text).toContain('Second Page');
  });

  it('(b) 原生提取 FlateDecode 压缩内容流与缺失 xref 回退扫描', async () => {
    const rawContent = asciiBytes('BT /F1 12 Tf 20 100 Td (Compressed Flate Text 2026) Tj ET');
    const compressed = new Uint8Array(deflateSync(rawContent));
    const bytes = buildPdf(
      [
        { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
        { num: 2, body: asciiBytes('<< /Type /Pages /Kids [3 0 R] /Count 1 >>') },
        {
          num: 3,
          body: asciiBytes(
            '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
          ),
        },
        { num: 4, body: buildStreamObj('/Filter /FlateDecode', compressed) },
        { num: 5, body: asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') },
      ],
      { omitXref: true },
    );

    const parsed = await parsePdfBytesNative('flate.pdf', bytes);
    expect(parsed.pages).toHaveLength(1);
    expect(parsed.pages[0].pageRef).toBe('第1页');
    expect(parsed.pages[0].text).toContain('Compressed Flate Text 2026');
  });

  it('(c) 原生提取 Type0 + ToUnicode（bfchar / bfrange 单区间及数组）中文且无 ToUnicode 不乱码', async () => {
    const cmap = asciiBytes(
      [
        '/CIDInit /ProcSet findresource begin',
        '12 dict begin',
        'begincmap',
        '1 begincodespacerange',
        '<0000> <FFFF>',
        'endcodespacerange',
        '3 beginbfchar',
        '<0001> <6D4B>', // 测
        '<0002> <8BD5>', // 试
        '<0030> <00660069>', // fi 连字
        'endbfchar',
        '2 beginbfrange',
        '<0010> <0011> <4E00>', // 一、丁
        '<0020> <0021> [<4E2D> <6587>]', // 中、文
        'endbfrange',
        'endcmap',
        'end',
        'end',
      ].join('\n'),
    );
    const cmapCompressed = new Uint8Array(deflateSync(cmap));
    const page1Content = new Uint8Array(
      deflateSync(asciiBytes('BT /F1 12 Tf 20 100 Td <0001000200100011002000210030> Tj ET')),
    );
    // 第二页使用没有 ToUnicode 的 Type0 字体，应丢弃而不产生乱码
    const page2Content = asciiBytes('BT /F2 12 Tf 20 100 Td <4E2D6587> Tj ET');

    const bytes = buildPdf([
      { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
      { num: 2, body: asciiBytes('<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>') },
      {
        num: 3,
        body: asciiBytes(
          '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        ),
      },
      { num: 4, body: buildStreamObj('/Filter /FlateDecode', page1Content) },
      {
        num: 5,
        body: asciiBytes(
          '<< /Type /Font /Subtype /Type0 /BaseFont /SimSun /Encoding /Identity-H /ToUnicode 6 0 R >>',
        ),
      },
      { num: 6, body: buildStreamObj('/Filter /FlateDecode', cmapCompressed) },
      {
        num: 7,
        body: asciiBytes(
          '<< /Type /Page /Parent 2 0 R /Contents 8 0 R /Resources << /Font << /F2 9 0 R >> >> >>',
        ),
      },
      { num: 8, body: buildStreamObj('', page2Content) },
      {
        num: 9,
        body: asciiBytes('<< /Type /Font /Subtype /Type0 /BaseFont /NoMap /Encoding /Identity-H >>'),
      },
    ]);

    const parsed = await parsePdfBytesNative('chinese.pdf', bytes);
    expect(parsed.pages).toHaveLength(1);
    expect(parsed.pages[0].pageRef).toBe('第1页');
    expect(parsed.pages[0].text).toBe('测试一丁中文fi');
  });

  it('(d) 空文件 / 损坏文件 / 加密 PDF / LZW 给出明确错误，超过 400 页自动截断并提示', async () => {
    await expect(parsePdfBytesNative('empty.pdf', new Uint8Array(0))).rejects.toThrow(/空/);
    await expect(
      parsePdfBytesNative('bad.pdf', new TextEncoder().encode('not a pdf')),
    ).rejects.toThrow(/PDF/);
    await expect(
      parsePdfBytesNative('broken.pdf', asciiBytes('%PDF-1.4\n<< /Length 999 >>\nstream\n!!!')),
    ).rejects.toThrow(/损坏|结构/);

    const encryptedBytes = buildPdf(
      [
        { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
        { num: 2, body: asciiBytes('<< /Type /Pages /Kids [] /Count 0 >>') },
      ],
      { trailerExtra: '/Encrypt 99 0 R' },
    );
    await expect(parsePdfBytesNative('locked.pdf', encryptedBytes)).rejects.toThrow(
      '该 PDF 已加密，无法本地提取文字',
    );

    const lzwBytes = buildPdf([
      { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
      { num: 2, body: asciiBytes('<< /Type /Pages /Kids [3 0 R] /Count 1 >>') },
      {
        num: 3,
        body: asciiBytes(
          '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        ),
      },
      { num: 4, body: buildStreamObj('/Filter /LZWDecode', new Uint8Array([0x80, 0x01])) },
      { num: 5, body: asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') },
    ]);
    await expect(parsePdfBytesNative('lzw.pdf', lzwBytes)).rejects.toThrow(/LZW/);

    // 构造 402 页轻量化 PDF 验证 400 页上限截断提示
    const objs: Array<{ num: number; body: Uint8Array }> = [
      { num: 1, body: asciiBytes('<< /Type /Catalog /Pages 2 0 R >>') },
    ];
    const kidRefs: string[] = [];
    const sharedStream = asciiBytes('BT /F1 12 Tf 20 100 Td (Page Text) Tj ET');
    for (let p = 0; p < 402; p += 1) {
      const pageNum = 5 + p;
      kidRefs.push(`${pageNum} 0 R`);
      objs.push({
        num: pageNum,
        body: asciiBytes(
          '<< /Type /Page /Parent 2 0 R /Contents 3 0 R /Resources << /Font << /F1 4 0 R >> >> >>',
        ),
      });
    }
    objs.splice(
      1,
      0,
      { num: 2, body: asciiBytes(`<< /Type /Pages /Kids [${kidRefs.join(' ')}] /Count 402 >>`) },
      { num: 3, body: buildStreamObj('', sharedStream) },
      { num: 4, body: asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>') },
    );
    const bigParsed = await parsePdfBytesNative('many-pages.pdf', buildPdf(objs));
    expect(bigParsed.pages).toHaveLength(400);
    expect(bigParsed.pages[399].pageRef).toBe('第400页');
    expect(bigParsed.pages[399].text).toContain('400 页');
  });

  it('(e) 静态断言 parsePdfBytesNative 及新增代码不含禁用浏览器 API', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(resolve(here, '../../src/study/fileParsers.ts'), 'utf8');
    const start = source.indexOf('function isWebPdfRuntime()');
    const end = source.indexOf('export async function parsePdfBytes(');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const nativeSection = source.slice(start, end);

    const bannedApis = [
      'DOMMatrix',
      'Path2D',
      'ReadableStream',
      'OffscreenCanvas',
      'TextDecoderStream',
      'structuredClone',
    ];
    for (const api of bannedApis) {
      expect(new RegExp(`\\b${api}\\b`).test(nativeSection)).toBe(false);
    }
    expect(nativeSection).not.toContain('pdf.worker.js');
    expect(nativeSection).not.toContain('pdfjs-dist');
  });

  it('支持 base64 入口与 TXT 类型，迟到非法 PDF 给明确错误', async () => {
    const txt = await parseStudyFileBytes('重点.txt', new TextEncoder().encode('转专业条件'));
    expect(txt.text).toBe('转专业条件');
    const bytes = decodeBase64ToBytes(Buffer.from('abc').toString('base64'));
    expect(Array.from(bytes)).toEqual([97, 98, 99]);
    await expect(
      parseStudyFileBytes('坏文件.pdf', new TextEncoder().encode('not a pdf')),
    ).rejects.toBeTruthy();
  });
});
