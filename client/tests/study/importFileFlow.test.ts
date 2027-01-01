import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const importDoc = vi.fn(
  (_input: {
    title: string;
    sourceType: string;
    text: string;
    pages?: Array<{ pageRef: string; text: string }>;
  }) => ({ docId: 1, paragraphCount: 2, knowledgeCount: 2 }),
);

vi.mock('../../src/study/studyRuntime', () => ({
  getStudyStore: () => ({ importDoc }),
}));

import { importStudyFileBytes } from '../../src/study/importFileFlow';

async function makePptx(text: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

describe('助手/资料库共用文件入库流程 importFileFlow（T-027 / 助手直发）', () => {
  beforeEach(() => importDoc.mockClear());

  it('解析 PPTX 字节并带页码溯源直接导入资料库', async () => {
    const bytes = await makePptx('远期定价与无套利原理：第一章核心概念讲解');
    const res = await importStudyFileBytes('讲义.pptx', bytes);
    expect(res.canceled).toBe(false);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.title).toBe('讲义');
      expect(res.kind).toBe('pptx');
      expect(res.pages).toBe(1);
      expect(res.knowledgeCount).toBe(2);
    }
    expect(importDoc).toHaveBeenCalledTimes(1);
    const arg = importDoc.mock.calls[0][0];
    expect(arg.sourceType).toBe('pptx');
    expect(arg.pages?.[0].pageRef).toBe('第1张幻灯片');
    expect(arg.pages?.[0].text).toContain('远期定价');
  });

  it('不支持的文件类型返回明确错误且不写库', async () => {
    const res = await importStudyFileBytes('图片.png', new Uint8Array([1, 2, 3]));
    expect(res.canceled).toBe(false);
    expect(res.ok).toBe(false);
    if (!res.ok && !res.canceled) expect(res.error).toContain('暂不支持');
    expect(importDoc).not.toHaveBeenCalled();
  });

  it('扫描版或空文件返回诚实错误且不写库', async () => {
    const res = await importStudyFileBytes('空讲义.pdf', new Uint8Array());
    expect(res.canceled).toBe(false);
    expect(res.ok).toBe(false);
    expect(importDoc).not.toHaveBeenCalled();
  });
});
