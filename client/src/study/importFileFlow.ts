/**
 * 学习资料选择、本地解析与入库的可复用流程（0 网络、0 上传）。
 * 供「助手页直接发 PDF/PPT」与「资料库上传卡」共用。
 */
import { isWebRuntime } from '../runtime/webRuntime';
import {
  decodeBase64ToBytes,
  decodeUtf8,
  detectStudyFileKind,
  findZipEocd,
  parseDocxXml,
  parsePptxXmlPages,
  parseStudyFileBytes,
  parseZipCentralDirectory,
  type ParsedStudyFile,
  type StudyFileKind,
} from './fileParsers';
import { getStudyStore } from './studyRuntime';

export const STUDY_FILE_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'text/markdown',
] as const;

export interface ImportStudyFileCanceled {
  canceled: true;
}

export interface ImportStudyFileFailure {
  canceled: false;
  ok: false;
  error: string;
}

export interface ImportStudyFileSuccess {
  canceled: false;
  ok: true;
  docId: number;
  fileName: string;
  title: string;
  kind: StudyFileKind;
  pages: number;
  knowledgeCount: number;
  charCount: number;
}

export type ImportStudyFileResult =
  | ImportStudyFileCanceled
  | ImportStudyFileFailure
  | ImportStudyFileSuccess;

export interface ImportStudyFilesBatchResult {
  canceled: boolean;
  succeeded: ImportStudyFileSuccess[];
  failed: Array<{ fileName: string; error: string }>;
}

const STREAM_ZIP_THRESHOLD_BYTES = 2 * 1024 * 1024;
const CHUNK_READ_THRESHOLD_BYTES = 3 * 1024 * 1024;
const CHUNK_READ_SIZE_BYTES = 2 * 1024 * 1024;

const UNSUPPORTED_FILE_ERROR = '暂不支持该文件类型，请选择 PDF / PPTX / DOCX / TXT / MD';
const EMPTY_TEXT_ERROR = '未从文件中提取到可用文字（可能是扫描版图片 PDF 或空文件）';

const EXACT_MIME_EXT_MAP: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'text/markdown': '.md',
  'text/x-markdown': '.md',
  'text/plain': '.txt',
};

function isAndroidRuntime(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    return rn?.Platform?.OS === 'android';
  } catch {
    return false;
  }
}

function extractUriFileName(uri?: string): string {
  if (!uri) return '';
  const withoutQuery = uri.split('#')[0].split('?')[0];
  const lastSeg = withoutQuery.slice(withoutQuery.lastIndexOf('/') + 1);
  if (!lastSeg) return '';
  try {
    return decodeURIComponent(lastSeg).trim();
  } catch {
    return lastSeg.trim();
  }
}

function getSafeTempExt(fileName: string): string {
  const match = fileName.trim().match(/\.(pdf|pptx|docx|txt|md)$/i);
  return match ? match[0].toLowerCase() : '.bin';
}

function resolvePickedFileName(asset: {
  name?: string;
  uri?: string;
  mimeType?: string;
}): { fileName: string; error?: string } {
  const rawName = (asset.name || '').trim() || extractUriFileName(asset.uri);
  const mime = (asset.mimeType || '').trim().toLowerCase();

  if (rawName && detectStudyFileKind(rawName)) {
    return { fileName: rawName };
  }
  if (/\.(doc|ppt)$/i.test(rawName)) {
    return {
      fileName: rawName,
      error: `暂不支持旧版格式（${rawName}），请先另存为 .docx / .pptx 或 PDF 后再导入`,
    };
  }
  const mappedExt = mime ? EXACT_MIME_EXT_MAP[mime] : '';
  if (mappedExt) {
    const base = rawName || '未命名资料';
    const candidate = `${base}${mappedExt}`;
    if (detectStudyFileKind(candidate)) {
      return { fileName: candidate };
    }
  }
  return {
    fileName: rawName,
    error: `不支持的文件格式：${rawName || '未知文件'}${mime ? `（${mime}）` : ''}，请选择 PDF、PPTX、DOCX、TXT 或 MD 文件`,
  };
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  return '文件解析或导入失败';
}

async function tryStreamParseLargeOoxml(
  asset: { uri?: string; name?: string },
  fileName: string,
  kind: 'pptx' | 'docx',
): Promise<ParsedStudyFile | null> {
  if (isWebRuntime() || !asset.uri) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require('expo-file-system') as {
      cacheDirectory: string | null;
      EncodingType?: { Base64?: string };
      getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>;
      readAsStringAsync: (
        uri: string,
        options: { encoding: string; position?: number; length?: number },
      ) => Promise<string>;
      copyAsync: (options: { from: string; to: string }) => Promise<void>;
      deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pakoMod = require('pako') as { inflateRaw?: (d: Uint8Array) => Uint8Array; default?: { inflateRaw?: (d: Uint8Array) => Uint8Array } };
    const inflateRaw = pakoMod?.inflateRaw ?? pakoMod?.default?.inflateRaw;
    if (!inflateRaw || typeof FileSystem.getInfoAsync !== 'function') return null;

    let targetUri = asset.uri.trim();
    let tempUri: string | null = null;
    try {
      if (targetUri.startsWith('content://') && FileSystem.cacheDirectory) {
        const safeExt = getSafeTempExt(fileName);
        const dest = `${FileSystem.cacheDirectory}study_zip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`;
        await FileSystem.copyAsync({ from: targetUri, to: dest });
        tempUri = dest;
        targetUri = dest;
      }
      const info = await FileSystem.getInfoAsync(targetUri);
      const fileSize = info.exists && typeof info.size === 'number' ? info.size : 0;
      if (fileSize <= STREAM_ZIP_THRESHOLD_BYTES) return null;

      const base64Enc = FileSystem.EncodingType?.Base64 ?? 'base64';
      const readRange = async (position: number, length: number): Promise<Uint8Array> => {
        const b64 = await FileSystem.readAsStringAsync(targetUri, {
          encoding: base64Enc,
          position,
          length,
        });
        return decodeBase64ToBytes(b64);
      };

      const tailLen = Math.min(fileSize, 65557);
      const tailBytes = await readRange(fileSize - tailLen, tailLen);
      const eocd = findZipEocd(tailBytes, fileSize);
      if (!eocd || eocd.cdSize <= 0 || eocd.cdSize > 4 * 1024 * 1024) return null;

      const cdBytes = await readRange(eocd.cdOffset, eocd.cdSize);
      const filterRe =
        kind === 'pptx' ? /^ppt\/slides\/slide\d+\.xml$/i : /^word\/document\.xml$/i;
      const entries = parseZipCentralDirectory(cdBytes, filterRe);
      if (entries.length === 0) return null;

      const readEntryXml = async (entry: (typeof entries)[number]): Promise<string | null> => {
        const lfhBytes = await readRange(entry.localHeaderOffset, 30);
        if (lfhBytes.byteLength < 30) return null;
        const view = new DataView(lfhBytes.buffer, lfhBytes.byteOffset, 30);
        if (view.getUint32(0, true) !== 0x04034b50) return null;
        const nameLen = view.getUint16(26, true);
        const extraLen = view.getUint16(28, true);
        const dataOffset = entry.localHeaderOffset + 30 + nameLen + extraLen;
        if (entry.compressedSize <= 0 || entry.compressedSize > 4 * 1024 * 1024) return null;
        const payload = await readRange(dataOffset, entry.compressedSize);
        if (entry.compressionMethod === 0) return decodeUtf8(payload);
        if (entry.compressionMethod === 8) return decodeUtf8(inflateRaw(payload));
        return null;
      };

      if (kind === 'pptx') {
        const slides: Array<{ index: number; xml: string }> = [];
        for (const entry of entries) {
          const m = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(entry.name);
          if (!m) continue;
          const xml = await readEntryXml(entry);
          if (xml) slides.push({ index: Number(m[1]), xml });
        }
        if (slides.length === 0) return null;
        return parsePptxXmlPages(fileName, slides);
      }

      const xml = await readEntryXml(entries[0]);
      if (!xml) return null;
      return parseDocxXml(fileName, xml);
    } finally {
      if (tempUri) {
        FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
      }
    }
  } catch {
    return null;
  }
}

async function readPickedAssetBytes(
  asset: { file?: File; uri?: string; name?: string; mimeType?: string },
): Promise<Uint8Array> {
  if (isWebRuntime()) {
    if (asset.file) {
      return new Uint8Array(await asset.file.arrayBuffer());
    }
    if (!asset.uri) {
      throw new Error('未获取到文件路径，请重新选择文件');
    }
    const resp = await fetch(asset.uri);
    if (!resp.ok) {
      throw new Error(`读取本地文件失败（状态码 ${resp.status}）`);
    }
    return new Uint8Array(await resp.arrayBuffer());
  }

  if (!asset.uri) {
    throw new Error('未获取到所选文件的本地 URI');
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const FileSystem = require('expo-file-system') as {
    cacheDirectory: string | null;
    EncodingType?: { Base64?: string };
    getInfoAsync?: (uri: string) => Promise<{ exists: boolean; size?: number }>;
    readAsStringAsync: (
      uri: string,
      options: { encoding: string; position?: number; length?: number },
    ) => Promise<string>;
    copyAsync: (options: { from: string; to: string }) => Promise<void>;
    deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  };

  const uri = asset.uri.trim();
  const base64Encoding = FileSystem.EncodingType?.Base64 ?? 'base64';
  const MAX_READ_FILE_BYTES = 50 * 1024 * 1024;
  const readBytesSmart = async (targetUri: string): Promise<Uint8Array> => {
    if (typeof FileSystem.getInfoAsync === 'function') {
      const info = await FileSystem.getInfoAsync(targetUri);
      const size = info.exists && typeof info.size === 'number' ? info.size : 0;
      if (size > MAX_READ_FILE_BYTES) {
        const mb = (size / (1024 * 1024)).toFixed(1);
        throw new Error(
          `文件过大（${mb}MB，超过 50MB 上限），手机端直接解析容易内存不足；建议先压缩图片、拆分章节或导出为纯文字版后重试`,
        );
      }
      if (size > CHUNK_READ_THRESHOLD_BYTES) {
        const out = new Uint8Array(size);
        let offset = 0;
        while (offset < size) {
          const len = Math.min(CHUNK_READ_SIZE_BYTES, size - offset);
          const chunkB64 = await FileSystem.readAsStringAsync(targetUri, {
            encoding: base64Encoding,
            position: offset,
            length: len,
          });
          const chunkBytes = decodeBase64ToBytes(chunkB64);
          out.set(chunkBytes.subarray(0, Math.min(chunkBytes.byteLength, size - offset)), offset);
          offset += len;
        }
        return out;
      }
    }
    const raw = await FileSystem.readAsStringAsync(targetUri, { encoding: base64Encoding });
    return decodeBase64ToBytes(raw.replace(/\s+/g, ''));
  };

  let tempUri: string | null = null;
  const copyToAsciiCache = async (): Promise<string> => {
    if (!FileSystem.cacheDirectory) {
      throw new Error('应用缓存目录不可用');
    }
    const safeExt = getSafeTempExt(asset.name || uri);
    const dest = `${FileSystem.cacheDirectory}study_import_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`;
    await FileSystem.copyAsync({ from: uri, to: dest });
    tempUri = dest;
    return dest;
  };

  try {
    let bytes: Uint8Array;
    if (uri.startsWith('content://')) {
      try {
        const cached = await copyToAsciiCache();
        bytes = await readBytesSmart(cached);
      } catch (copyErr) {
        try {
          bytes = await readBytesSmart(uri);
        } catch {
          throw copyErr;
        }
      }
    } else {
      try {
        bytes = await readBytesSmart(uri);
      } catch (directErr) {
        if (!FileSystem.cacheDirectory) throw directErr;
        const cached = await copyToAsciiCache();
        bytes = await readBytesSmart(cached);
      }
    }

    if (bytes.byteLength === 0) {
      throw new Error('文件内容为空（0 字节）');
    }
    return bytes;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `无法读取本地文件（${detail}）。若文件来自微信/网盘，请先保存到手机本地后重试`,
    );
  } finally {
    if (tempUri) {
      FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
    }
  }
}

function persistParsedStudyFile(
  parsed: ParsedStudyFile,
): ImportStudyFileFailure | ImportStudyFileSuccess {
  if (!parsed.text.trim()) {
    return { canceled: false, ok: false, error: EMPTY_TEXT_ERROR };
  }
  const title = parsed.title.trim() || parsed.fileName;
  const importRes = getStudyStore().importDoc({
    title,
    sourceType: parsed.kind,
    text: parsed.text,
    pages: parsed.pages,
  });
  return {
    canceled: false,
    ok: true,
    docId: importRes.docId,
    fileName: parsed.fileName,
    title,
    kind: parsed.kind,
    pages: parsed.pages.length,
    knowledgeCount: importRes.knowledgeCount,
    charCount: parsed.charCount,
  };
}

/**
 * 解析文件字节并直接导入学习资料库；失败返回结构化错误，不抛出异常。
 */
export async function importStudyFileBytes(
  fileName: string,
  bytes: Uint8Array,
): Promise<ImportStudyFileFailure | ImportStudyFileSuccess> {
  try {
    const normalizedName = fileName.trim();
    if (!normalizedName) {
      return { canceled: false, ok: false, error: '未获取到文件名，请重新选择文件' };
    }
    if (!detectStudyFileKind(normalizedName)) {
      return { canceled: false, ok: false, error: UNSUPPORTED_FILE_ERROR };
    }
    const parsed = await parseStudyFileBytes(normalizedName, bytes);
    return persistParsedStudyFile(parsed);
  } catch (err) {
    const rawMsg = toErrorMessage(err);
    if (/password|encrypt|加密/i.test(rawMsg)) {
      return { canceled: false, ok: false, error: '该文件已加密保护，请先解除密码后再导入' };
    }
    if (/out of memory|oom|allocation failed|array buffer/i.test(rawMsg)) {
      return {
        canceled: false,
        ok: false,
        error: '文件体积过大导致本机内存不足，建议压缩图片或拆分为较小文件后重试',
      };
    }
    if (/end of central directory|corrupted zip|invalid zip/i.test(rawMsg)) {
      return {
        canceled: false,
        ok: false,
        error: '文件格式损坏或为旧版 .doc/.ppt，请用 WPS/Office 另存为 .docx/.pptx/.pdf 后重试',
      };
    }
    return { canceled: false, ok: false, error: rawMsg };
  }
}

async function importSinglePickedAsset(asset: {
  name?: string;
  uri?: string;
  file?: File;
  mimeType?: string;
}): Promise<ImportStudyFileFailure | ImportStudyFileSuccess> {
  const resolved = resolvePickedFileName(asset);
  if (resolved.error) {
    return { canceled: false, ok: false, error: resolved.error };
  }
  const kind = detectStudyFileKind(resolved.fileName);
  if (kind === 'pptx' || kind === 'docx') {
    const streamed = await tryStreamParseLargeOoxml(asset, resolved.fileName, kind);
    if (streamed) {
      try {
        return persistParsedStudyFile(streamed);
      } catch (err) {
        return { canceled: false, ok: false, error: toErrorMessage(err) };
      }
    }
  }
  try {
    const bytes = await readPickedAssetBytes({ ...asset, name: resolved.fileName });
    if (bytes.byteLength === 0) {
      return { canceled: false, ok: false, error: '所选文件内容为空（0 字节），无法解析' };
    }
    return await importStudyFileBytes(resolved.fileName, bytes);
  } catch (err) {
    return { canceled: false, ok: false, error: toErrorMessage(err) };
  }
}

/**
 * 支持多选文件导入学习资料库；顺序解析，避免大文件并发打满内存。
 */
export async function pickAndImportStudyFiles(
  onProgress?: (index: number, total: number, fileName: string) => void,
): Promise<ImportStudyFilesBatchResult> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const DocumentPicker = require('expo-document-picker') as {
      getDocumentAsync: (options: {
        type: readonly string[];
        copyToCacheDirectory: boolean;
        multiple: boolean;
      }) => Promise<{
        canceled: boolean;
        assets?: Array<{ name?: string; uri?: string; file?: File; mimeType?: string }>;
      }>;
    };
    const res = await DocumentPicker.getDocumentAsync({
      type: isAndroidRuntime() ? ['*/*'] : [...STUDY_FILE_MIME_TYPES],
      copyToCacheDirectory: true,
      multiple: true,
    });
    if (res.canceled || !res.assets || res.assets.length === 0) {
      return { canceled: true, succeeded: [], failed: [] };
    }
    const succeeded: ImportStudyFileSuccess[] = [];
    const failed: Array<{ fileName: string; error: string }> = [];
    const total = res.assets.length;
    for (let i = 0; i < total; i += 1) {
      const asset = res.assets[i];
      const displayName = (asset.name || '').trim() || extractUriFileName(asset.uri) || `文件${i + 1}`;
      onProgress?.(i + 1, total, displayName);
      const itemRes = await importSinglePickedAsset(asset);
      if (itemRes.ok) {
        succeeded.push(itemRes);
      } else {
        failed.push({ fileName: displayName, error: itemRes.error });
      }
    }
    return { canceled: false, succeeded, failed };
  } catch (err) {
    return {
      canceled: false,
      succeeded: [],
      failed: [{ fileName: '文件选择', error: toErrorMessage(err) }],
    };
  }
}

/**
 * 兼容单文件调用入口：内部复用多选流程，返回首个结果。
 */
export async function pickAndImportStudyFile(): Promise<ImportStudyFileResult> {
  const batch = await pickAndImportStudyFiles();
  if (batch.canceled) return { canceled: true };
  if (batch.succeeded.length > 0) return batch.succeeded[0];
  return {
    canceled: false,
    ok: false,
    error: batch.failed[0]?.error || '文件解析或导入失败',
  };
}
