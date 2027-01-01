import { describe, expect, it, vi } from 'vitest';
import { getPackTables, searchOfficialDocs } from '../../src/data/campusData';

describe('publicKb', () => {
  it('内置公开数据包29篇制度/664条文/3通知/9服务且0个人表混入', () => {
    const { official, personal } = getPackTables();

    expect(official.documents.length).toBe(29);
    expect(official.doc_chunks.length).toBe(664);
    expect(official.notices.length).toBe(3);
    expect(official.campus_services.length).toBe(9);

    for (const personalTable of ['students', 'grades', 'exams', 'timetable', 'gpa']) {
      expect(official).not.toHaveProperty(personalTable);
    }
    for (const officialTable of ['documents', 'doc_chunks', 'notices']) {
      expect(personal).not.toHaveProperty(officialTable);
    }
  });

  it('断网全文搜索学籍命中制度条文并可看详情', () => {
    const fetchMock = vi.fn(() => {
      throw new Error('禁止网络');
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const hits = searchOfficialDocs('学籍', 12);
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits[0].title).toContain('学籍');
      expect(hits[0].text).toContain('学籍');
      expect(hits[0].docId).toBeTruthy();
      expect(String(hits[0].docId).trim().length).toBeGreaterThan(0);
      expect(fetchMock).not.toHaveBeenCalled();

      const majorHits = searchOfficialDocs('转专业');
      expect(majorHits.length).toBeGreaterThanOrEqual(1);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
