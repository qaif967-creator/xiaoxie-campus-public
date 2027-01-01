/**
 * 纯函数文本清洗、校园通知网页正文提取与 PPT 分页卡片切分（零 react-native 依赖，支持 Node 单测）。
 */
import { cleanStudyLine } from './fileParsers';

export interface RawSection {
  heading?: string;
  body: string;
}

export interface StudySlide {
  index: number;
  heading: string;
  points: string[];
}

const MAX_SLIDE_CHARS = 380;

/** 从校园通知网页 HTML 中提取干净可读的原文段落（去除脚本、样式、导航与标签）。 */
export function extractReadableNoticeTextFromHtml(html: string): string {
  if (!html || typeof html !== 'string') return '';
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<(?:nav|header|footer|aside|noscript)[\s\S]*?<\/(?:nav|header|footer|aside|noscript)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n?/g, '\n');

  const lines = text
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter((line) => line.length >= 2 && !/^(首页|返回顶部|上一篇|下一篇|版权所有|Copyright)/i.test(line));

  return lines.join('\n').trim();
}

/** 深度清理 PDF/PPT 解析产物中的控制字符、私用区符号（PUA）、乱码片段与孤立噪点。 */
export function sanitizeStudyText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD]/g, '')
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[□■◆◇●○▪▫▲△▼▽★☆※→←↑↓]{2,}/g, ' ')
    .replace(/(?:Ã.|Â.|â€[^\s]{0,2}|ï»¿)+/g, '')
    .replace(/\?{3,}/g, '')
    .replace(/[ \t\u3000]{2,}/g, ' ');
}

export function isGarbledLine(line: string): boolean {
  if (!line) return true;
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^(?:[-=_*·•~—]{2,}|第?\s*\d{1,4}\s*页?|Page\s*\d+)$/i.test(trimmed)) return true;
  const valid = trimmed.match(/[\u4e00-\u9fffA-Za-z0-9]/g)?.length ?? 0;
  if (valid === 0) return true;
  if (trimmed.length >= 6 && valid / trimmed.length < 0.42) return true;
  const hasCjk = /[\u4e00-\u9fff]/.test(trimmed);
  if (!hasCjk && trimmed.length >= 12) {
    const weirdSymbols = trimmed.match(/[^A-Za-z0-9\s.,;:!?()[\]{}'"+=\-/%]/g)?.length ?? 0;
    if (weirdSymbols / trimmed.length > 0.22) return true;
  }
  return false;
}

function mergeBrokenLines(lines: string[]): string[] {
  const out: string[] = [];
  const isItemStart = (s: string) =>
    /^(?:第[一二三四五六七八九十百0-9]+[章节条款]|[一二三四五六七八九十]+[、.．]|\d+[.、）)]|[（(][一二三四五六七八九十0-9]+[）)]|[A-D][.、）)]|[•·▪\-]\s)/.test(
      s,
    );
  const endsSentence = (s: string) => /[。！？；：.!?;:）」】》]$/.test(s);

  for (const raw of lines) {
    const pre = sanitizeStudyText(raw);
    const cleaned = sanitizeStudyText(cleanStudyLine(pre) || pre).trim();
    if (!cleaned || isGarbledLine(cleaned)) continue;

    if (out.length === 0) {
      out.push(cleaned);
      continue;
    }

    const prev = out[out.length - 1];
    if (isItemStart(cleaned) || endsSentence(prev) || prev.length > 160) {
      out.push(cleaned);
    } else {
      const needSpace = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(cleaned);
      out[out.length - 1] = needSpace ? `${prev} ${cleaned}` : `${prev}${cleaned}`;
    }
  }
  return out;
}

export function splitOriginalSections(rawText: string): RawSection[] {
  const cleaned = sanitizeStudyText(rawText).trim();
  if (!cleaned) return [];
  const blocks = cleaned.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const sections: RawSection[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const headMatch = /^【([^】]+)】$/.exec(lines[0]);
    if (headMatch) {
      const rest = mergeBrokenLines(lines.slice(1)).join('\n');
      if (rest) {
        sections.push({ heading: headMatch[1], body: rest });
      }
    } else {
      const merged = mergeBrokenLines(lines).join('\n');
      if (merged) {
        sections.push({ body: merged });
      }
    }
  }
  return sections;
}

/** 将清洗后的原文按 PPT 分页卡片切分（优先保留原页/幻灯片标记，否则按约 380 字智能分页）。 */
export function splitStudyIntoSlides(rawText: string): StudySlide[] {
  const sections = splitOriginalSections(rawText);
  if (sections.length === 0) return [];

  const slides: StudySlide[] = [];
  let bufHeading = '';
  let bufPoints: string[] = [];
  let bufChars = 0;

  const flush = () => {
    if (bufPoints.length === 0) return;
    const idx = slides.length + 1;
    let heading = bufHeading;
    let points = bufPoints;
    if (!heading && points.length > 1 && points[0].length <= 26) {
      heading = points[0];
      points = points.slice(1);
    }
    slides.push({
      index: idx,
      heading: heading || `第 ${idx} 页`,
      points,
    });
    bufHeading = '';
    bufPoints = [];
    bufChars = 0;
  };

  for (const sec of sections) {
    const paragraphs = sec.body.split('\n').map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length === 0) continue;

    if (sec.heading) {
      flush();
      let chunk: string[] = [];
      let chunkLen = 0;
      let sub = 0;
      for (const p of paragraphs) {
        if (chunk.length > 0 && chunkLen + p.length > MAX_SLIDE_CHARS) {
          sub += 1;
          slides.push({
            index: slides.length + 1,
            heading: sub === 1 ? sec.heading : `${sec.heading}（续）`,
            points: chunk,
          });
          chunk = [p];
          chunkLen = p.length;
        } else {
          chunk.push(p);
          chunkLen += p.length;
        }
      }
      if (chunk.length > 0) {
        sub += 1;
        slides.push({
          index: slides.length + 1,
          heading: sub === 1 ? sec.heading : `${sec.heading}（续）`,
          points: chunk,
        });
      }
      continue;
    }

    for (const p of paragraphs) {
      if (bufPoints.length > 0 && bufChars + p.length > MAX_SLIDE_CHARS) {
        flush();
      }
      bufPoints.push(p);
      bufChars += p.length;
    }
  }
  flush();
  return slides;
}
