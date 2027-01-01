import officialPackJson from '../../assets/official_pack.json';
import personalPackJson from '../../assets/personal_seed.json';
import { searchOfficialHybrid } from '../kb/hybridSearch';
import type { SyncDiffRecord } from '../jwxt/syncDiff';

export const OFFICIAL_TABLE_NAMES = [
  'documents',
  'doc_chunks',
  'notices',
  'campus_services',
  'grad_requirements',
  'terms',
  'building_aliases',
] as const;

export const PERSONAL_TABLE_NAMES = [
  'students',
  'courses',
  'sessions',
  'grades',
  'plan_courses',
  'student_facts',
  'exams',
] as const;

export interface OfficialDocumentRow {
  id: number | string;
  title: string;
  doc_no?: string | null;
  issuer?: string | null;
  category?: string | null;
  published?: string | null;
  source_url?: string | null;
  chars?: number | null;
  file?: string | null;
  fetched_at?: string | null;
}

export interface DocChunkRow {
  id: number | string;
  document_id: number | string;
  article_no?: string | null;
  chapter?: string | null;
  text: string;
}

export interface NoticeRow {
  id: number | string;
  title: string;
  url?: string | null;
  published?: string | null;
  source?: string | null;
  category?: string | null;
  summary?: string | null;
  content?: string | null;
  is_demo?: number | boolean | null;
}

export interface CampusServiceRow {
  id: number | string;
  name: string;
  category?: string | null;
  entry_url?: string | null;
  description?: string | null;
  is_official?: number | boolean | null;
}

export interface GradRequirementRow {
  id: number | string;
  grade: number | string;
  major: string;
  module: string;
  required_credits: number | string;
  note?: string | null;
  doc_id?: number | string | null;
  is_demo?: number | boolean | null;
}

export interface TermRow {
  term: string;
  label: string;
  start_date: string;
  weeks: number;
}

export interface BuildingAliasRow {
  alias: string;
  canonical_name: string;
  room_prefix: string;
  campus?: string | null;
  source?: string | null;
}

export interface OfficialTables {
  documents: OfficialDocumentRow[];
  doc_chunks: DocChunkRow[];
  notices: NoticeRow[];
  campus_services: CampusServiceRow[];
  grad_requirements: GradRequirementRow[];
  terms: TermRow[];
  building_aliases: BuildingAliasRow[];
}

export interface OfficialPack {
  pack: string;
  version: number;
  tables: OfficialTables;
}

export interface StudentRow {
  id: number | string;
  student_no: string;
  name: string;
  college: string;
  major: string;
  grade: number | string;
  class_name?: string | null;
  campus?: string | null;
  enroll_year?: number | null;
  expected_grad_year?: number | null;
  is_demo?: number | boolean | null;
  created_at?: string | null;
}

export interface CourseRow {
  id: number | string;
  student_id: number | string;
  term: string;
  code: string;
  name: string;
  teacher?: string | null;
  credits?: number | string | null;
  category?: string | null;
  module?: string | null;
}

export interface SessionRow {
  id: number | string;
  course_id: number | string;
  weekday: number;
  period_start: number;
  period_end: number;
  weeks?: string | null;
  room?: string | null;
  campus?: string | null;
}

export interface GradeRow {
  id: number | string;
  student_id: number | string;
  term: string;
  code: string;
  name: string;
  credits: number | string;
  module?: string | null;
  score?: number | string | null;
  score_text?: string | null;
  gpa?: number | string | null;
  is_passed?: number | boolean | null;
  exam_type?: string | null;
  source?: string | null;
}

export interface PlanCourseRow {
  id: number | string;
  student_id: number | string;
  module: string;
  code?: string | null;
  name: string;
  credits: number | string;
  status: string;
  score?: number | string | null;
  gpa?: number | string | null;
  suggested_year?: string | null;
  source?: string | null;
}

export interface StudentFactRow {
  id: number | string;
  student_id: number | string;
  key: string;
  value: string;
  detail?: string | null;
  fetched_at?: string | null;
}

export interface ExamRow {
  id: number | string;
  student_id: number | string;
  course_name: string;
  exam_at: string;
  room?: string | null;
  seat_no?: string | null;
  kind?: string | null;
  note?: string | null;
  is_demo?: number | boolean | null;
}

export interface PersonalTables {
  students: StudentRow[];
  courses: CourseRow[];
  sessions: SessionRow[];
  grades: GradeRow[];
  plan_courses: PlanCourseRow[];
  student_facts: StudentFactRow[];
  exams: ExamRow[];
}

export interface PersonalPack {
  pack: string;
  version: number;
  tables: PersonalTables;
}

const officialPack = officialPackJson as unknown as OfficialPack;
const personalPack = personalPackJson as unknown as PersonalPack;

export const PACK_ISOLATION = {
  officialPack: officialPack.pack,
  personalPack: personalPack.pack,
  officialTables: OFFICIAL_TABLE_NAMES,
  personalTables: PERSONAL_TABLE_NAMES,
} as const;

export interface StudentProfile {
  name: string;
  studentNo: string;
  college: string;
  major: string;
  grade: string;
  className: string;
  campus: string;
  collegeMajorGradeText: string;
}

export interface ModuleCreditItem {
  module: string;
  required: number;
  earned: number;
  gap: number;
}

export interface CreditSummary {
  required: number;
  earned: number;
  gapByModule: number;
  netDiff: number;
  officialGpa: string;
  statTime: string;
  modules: ModuleCreditItem[];
  planTotal: number;
  planPassed: number;
  planFailed: number;
  planUntaken: number;
  planDoing: number;
  outsidePassed: number;
}

export interface TimetableSession {
  weekday: number;
  weekdayText: string;
  period_start: number;
  period_end: number;
  periodText: string;
  name: string;
  teacher: string;
  room: string;
  weeks: string;
  campus: string;
  courseCode: string;
}

export interface ExamItem {
  courseName: string;
  room: string;
  timeText: string;
  daysLeft: number;
  kind: string;
}

export interface NoticeItem {
  id: string;
  title: string;
  source: string;
  published: string;
  summary: string;
  content: string;
  url: string | null;
  category: string;
  isDemo: boolean;
}

export interface RuntimeJwxtNoticeInput {
  id?: string;
  title: string;
  source?: string;
  published?: string;
  summary?: string;
  content?: string;
  url?: string | null;
  category?: string;
}

export interface TodayOverview {
  dateText: string;
  weekday: number;
  weekNo: number;
  hasClass: boolean;
  sessions: TimetableSession[];
  heroTitle: string;
  heroSub: string;
  nextExam: ExamItem | null;
  notices: NoticeItem[];
}

export interface ResolvedBuilding {
  canonicalName: string;
  roomPrefix: string;
  campus: string;
}

export interface EmptyRoomsParams {
  building: string;
  weekday: number;
  periodStart?: number;
  periodEnd?: number;
}

export interface EmptyRoomDetailItem {
  roomNo: string;
  seats?: number;
  roomType?: string;
  floor?: string;
}

export type EmptyRoomsResult =
  | {
      ok: false;
      reason: 'unknown_building';
      building: string;
      rooms: [];
    }
  | {
      ok: true;
      building: string;
      roomPrefix: string;
      status?: 'not_imported';
      weekday: number;
      periodStart: number;
      periodEnd: number;
      rooms: string[];
      roomDetails?: EmptyRoomDetailItem[];
      lastImportAt: string | null;
    };

export interface EmptyRoomImportStatus {
  imported: boolean;
  lastImportAt: string | null;
}

export interface OfficialDocHit {
  docId: string;
  title: string;
  articleNo: string;
  text: string;
  score?: number;
  vectorScore?: number;
  lexicalScore?: number;
  matchSource?: 'hybrid' | 'semantic' | 'keyword';
}

export interface LocalContextDigest {
  profile: StudentProfile;
  credit: {
    required: number;
    earned: number;
    gapByModule: number;
    netDiff: number;
    officialGpa: string;
    statTime: string;
    summaryText: string;
  };
  timetable: string;
  nextExam: ExamItem | null;
  notices: NoticeItem[];
}

const WEEKDAY_NAMES: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
};

const MS_PER_DAY = 86400000;
const EARNED_PREFIX = 'official_earned:';

const JWXT_SNAPSHOT_STORAGE_KEY = 'campus_jwxt_snapshot';
const JWXT_EXAM_SNAPSHOT_STORAGE_KEY = 'campus_jwxt_exam_snapshot';
const JWXT_GRADES_SNAPSHOT_STORAGE_KEY = 'campus_jwxt_grades_snapshot';
const JWXT_EMPTY_ROOMS_STORAGE_KEY = 'campus_jwxt_empty_rooms_snapshot';
const JWXT_EMPTY_ROOMS_META_KEY = 'campus_jwxt_empty_rooms_meta';
const JWXT_NOTICES_STORAGE_KEY = 'campus_jwxt_notices_snapshot';
const JWXT_TEXTBOOK_FEE_STORAGE_KEY = 'campus_jwxt_textbook_fee_snapshot';
const JWXT_SYNC_DIFF_STORAGE_KEY = 'campus_jwxt_sync_diff';
const JWXT_PERIOD_TIMES_STORAGE_KEY = 'campus_jwxt_period_times';

export interface PeriodTimeRange {
  start: string;
  end: string;
}

export type PeriodTimeMap = Record<number, PeriodTimeRange>;

export interface TextbookFeeSummary {
  prepaid: string;
  currentFee: string;
  balance: string;
  settled: string;
  fetchedAt?: string | null;
}

export interface GradeDisplayItem {
  id: string;
  term: string;
  course: string;
  credits: string;
  scoreText: string;
  gpa: string;
  module: string;
  passed: boolean;
  source: 'jwxt' | 'seed';
}

export interface RuntimeEmptyRoomItem {
  roomNo: string;
  roomPrefix: string;
  canonicalName: string;
  campus: string;
  weekday: number;
  periodStart: number;
  periodEnd: number;
  seats?: number;
  roomType?: string;
  floor?: string;
}

export interface OfficialBuildingOption {
  canonicalName: string;
  roomPrefix: string;
  campus: string;
  displayLabel: string;
}

export interface RuntimeJwxtGradeInput {
  course: string;
  grade: string;
  credit: string;
  gpa: string;
  term: string;
}

export interface RuntimeJwxtCourseInput {
  name: string;
  teacher?: string;
  room?: string;
  weeks?: string;
  weekday?: string;
  sections?: string;
  campus?: string;
}

export interface RuntimeJwxtExamInput {
  courseName: string;
  timeText: string;
  room: string;
  examKind?: string;
  campus?: string;
}

export interface JwxtSyncMeta {
  timetableFetchedAt: string | null;
  timetableCount: number;
  examsFetchedAt: string | null;
  examsCount: number;
  gradesCount: number;
  emptyRoomsCount: number;
  hasSyncedData: boolean;
}

let runtimeTimetableSessions: TimetableSession[] | null = null;
let runtimeTimetableFetchedAt: string | null = null;
let runtimeExams: Array<{
  item: ExamItem;
  examDayMs: number | null;
  sortMs: number;
  endMs: number | null;
}> | null = null;
let runtimeExamsFetchedAt: string | null = null;
let runtimeGrades: RuntimeJwxtGradeInput[] | null = null;
let runtimeGradesFetchedAt: string | null = null;
let runtimeEmptyRooms: RuntimeEmptyRoomItem[] | null = null;
let runtimeEmptyRoomsFetchedAt: string | null = null;
let runtimeEmptyRoomsError: string | null = null;
let runtimeNotices: NoticeItem[] | null = null;
let runtimeTextbookFee: TextbookFeeSummary | null = null;
let runtimeTextbookFeeFetchedAt: string | null = null;
let runtimeSyncDiff: SyncDiffRecord | null = null;
let runtimePeriodTimes: PeriodTimeMap | null = null;
let runtimePeriodTimesFetchedAt: string | null = null;
let dataVersion = 0;
const dataListeners = new Set<() => void>();

function notifyCampusDataChanged(): void {
  dataVersion += 1;
  for (const listener of dataListeners) {
    try {
      listener();
    } catch {
      // 忽略单个订阅方异常，保证其余界面正常更新
    }
  }
}

export function subscribeCampusData(listener: () => void): () => void {
  dataListeners.add(listener);
  return () => {
    dataListeners.delete(listener);
  };
}

export function getCampusDataVersion(): number {
  return dataVersion;
}

export function getJwxtSyncMeta(): JwxtSyncMeta {
  const timetableCount = runtimeTimetableSessions?.length ?? 0;
  const examsCount = runtimeExams?.length ?? 0;
  const gradesCount = runtimeGrades?.length ?? 0;
  const emptyRoomsCount = runtimeEmptyRooms?.length ?? 0;
  return {
    timetableFetchedAt: runtimeTimetableFetchedAt,
    timetableCount,
    examsFetchedAt: runtimeExamsFetchedAt,
    examsCount,
    gradesCount,
    emptyRoomsCount,
    hasSyncedData: timetableCount > 0 || examsCount > 0 || gradesCount > 0,
  };
}

export function getRuntimeGrades(): RuntimeJwxtGradeInput[] {
  return runtimeGrades ? [...runtimeGrades] : [];
}

export function applyJwxtSyncDiff(diff: SyncDiffRecord | null): void {
  runtimeSyncDiff = diff;
  notifyCampusDataChanged();
}

export function getLatestSyncDiff(): SyncDiffRecord | null {
  return runtimeSyncDiff;
}

function normalizePeriodTimeRange(startRaw: unknown, endRaw: unknown): PeriodTimeRange | null {
  if (typeof startRaw !== 'string' || typeof endRaw !== 'string') return null;
  const startMatch = startRaw.trim().match(/^(\d{1,2}):(\d{2})$/);
  const endMatch = endRaw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!startMatch || !endMatch) return null;
  const startHour = Number(startMatch[1]);
  const startMinute = Number(startMatch[2]);
  const endHour = Number(endMatch[1]);
  const endMinute = Number(endMatch[2]);
  if (
    startHour < 0 || startHour > 23 ||
    startMinute < 0 || startMinute > 59 ||
    endHour < 0 || endHour > 23 ||
    endMinute < 0 || endMinute > 59
  ) {
    return null;
  }
  if (startHour * 60 + startMinute >= endHour * 60 + endMinute) return null;
  return {
    start: `${pad2(startHour)}:${pad2(startMinute)}`,
    end: `${pad2(endHour)}:${pad2(endMinute)}`,
  };
}

export function applyJwxtPeriodTimesSnapshot(
  periodTimes: PeriodTimeMap | null | undefined,
  fetchedAt = '',
): number {
  if (!periodTimes || typeof periodTimes !== 'object' || Array.isArray(periodTimes)) return 0;
  const source = periodTimes as Record<string, unknown>;
  const next: PeriodTimeMap = {};
  let count = 0;
  const keys = Object.keys(source);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!/^\d{1,2}$/.test(key)) continue;
    const period = Number(key);
    if (!Number.isInteger(period) || period < 1 || period > 16) continue;
    const raw = source[key];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const range = normalizePeriodTimeRange(rec.start, rec.end);
    if (!range) continue;
    next[period] = range;
    count += 1;
  }
  if (count === 0) return 0;
  runtimePeriodTimes = next;
  runtimePeriodTimesFetchedAt = fetchedAt || null;
  notifyCampusDataChanged();
  return count;
}

export function getRuntimePeriodTimes(): PeriodTimeMap | null {
  return runtimePeriodTimes ? { ...runtimePeriodTimes } : null;
}

export function getPeriodTimeRange(period: number): PeriodTimeRange | null {
  return runtimePeriodTimes?.[period] ?? null;
}

export function getPeriodStartTime(period: number): { hour: number; minute: number } | null {
  const range = getPeriodTimeRange(period);
  if (!range) return null;
  const match = String(range.start).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function applyJwxtEmptyRoomsSnapshot(
  rows: RuntimeEmptyRoomItem[],
  fetchedAt: string,
): number {
  const valid = rows.filter((r) => String(r?.roomNo ?? '').trim().length > 0);
  runtimeEmptyRooms = valid.length > 0 ? valid : null;
  runtimeEmptyRoomsFetchedAt = valid.length > 0 ? fetchedAt : null;
  if (valid.length > 0) {
    runtimeEmptyRoomsError = null;
  }
  notifyCampusDataChanged();
  return valid.length;
}

/**
 * 解析教务空教室同步的楼名元数据：
 * 教务已返回非空 building 时优先保留教务原始楼名，仅在为空时才用房号走别名表兜底。
 */
export function resolveEmptyRoomBuildingMeta(
  rawBuilding: string,
  roomNo: string,
  rawCampus = '',
): { canonicalName: string; roomPrefix: string; campus: string } {
  const building = rawBuilding.trim();
  const room = roomNo.trim();
  if (building) {
    const fallback = resolveBuilding(room);
    return {
      canonicalName: building,
      roomPrefix: building,
      campus: rawCampus.trim() || fallback?.campus || '',
    };
  }
  const resolved = resolveBuilding(room) ?? (room[0] ? resolveBuilding(room[0]) : null);
  const prefix = resolved?.roomPrefix || room[0] || '';
  const canonicalName = resolved?.canonicalName || (prefix ? `${prefix}教` : '教学楼');
  return {
    canonicalName,
    roomPrefix: prefix || canonicalName,
    campus: rawCampus.trim() || resolved?.campus || '',
  };
}

/**
 * 先更新内存态让当前会话立即可见真实空教室，再异步落盘，防止存储超限或 I/O 异常阻断 UI 刷新。
 */
export async function commitEmptyRoomsSnapshot(
  rows: RuntimeEmptyRoomItem[],
  fetchedAt: string,
  store: { setItemAsync: (key: string, value: string) => Promise<void> },
): Promise<{ appliedCount: number; persisted: boolean }> {
  const appliedCount = applyJwxtEmptyRoomsSnapshot(rows, fetchedAt);
  if (appliedCount === 0) {
    return { appliedCount: 0, persisted: false };
  }
  try {
    await store.setItemAsync(
      JWXT_EMPTY_ROOMS_STORAGE_KEY,
      JSON.stringify({ fetchedAt, rooms: rows }),
    );
    await store.setItemAsync(
      JWXT_EMPTY_ROOMS_META_KEY,
      JSON.stringify({ error: null, fetchedAt, count: appliedCount }),
    );
    return { appliedCount, persisted: true };
  } catch {
    return { appliedCount, persisted: false };
  }
}

export function setJwxtEmptyRoomsSyncError(message: string | null): void {
  runtimeEmptyRoomsError = message && message.trim() ? message.trim() : null;
  notifyCampusDataChanged();
}

export function getJwxtEmptyRoomsSyncError(): string | null {
  return runtimeEmptyRoomsError;
}

export function applyJwxtNoticesSnapshot(
  items: RuntimeJwxtNoticeInput[],
  _fetchedAt: string,
): number {
  const mapped: NoticeItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const title = String(it?.title ?? '').trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const content = String(it?.content ?? it?.summary ?? '').trim();
    const summary = String(it?.summary ?? content.slice(0, 100)).trim();
    mapped.push({
      id: String(it?.id ?? `jwxt-notice-${i + 1}`),
      title,
      source: String(it?.source ?? '教务处').trim() || '教务处',
      published: String(it?.published ?? '').trim(),
      summary,
      content: content || summary,
      url: it?.url && /^https?:\/\//i.test(String(it.url)) ? String(it.url) : null,
      category: String(it?.category ?? '教务').trim(),
      isDemo: false,
    });
  }
  runtimeNotices = mapped.length > 0 ? mapped : null;
  notifyCampusDataChanged();
  return mapped.length;
}

export function applyJwxtTextbookFeeSnapshot(
  summary: Omit<TextbookFeeSummary, 'fetchedAt'> | null,
  fetchedAt: string,
): boolean {
  if (
    !summary ||
    (!summary.prepaid && !summary.currentFee && !summary.balance && !summary.settled)
  ) {
    runtimeTextbookFee = null;
    runtimeTextbookFeeFetchedAt = null;
    notifyCampusDataChanged();
    return false;
  }
  runtimeTextbookFee = {
    prepaid: String(summary.prepaid ?? '').trim(),
    currentFee: String(summary.currentFee ?? '').trim(),
    balance: String(summary.balance ?? '').trim(),
    settled: String(summary.settled ?? '').trim(),
  };
  runtimeTextbookFeeFetchedAt = fetchedAt || null;
  notifyCampusDataChanged();
  return true;
}

export function getTextbookFeeSummary(): TextbookFeeSummary | null {
  if (!runtimeTextbookFee) return null;
  return {
    ...runtimeTextbookFee,
    fetchedAt: runtimeTextbookFeeFetchedAt,
  };
}

export function getCurrentWeekNo(todayIso?: string): number {
  return resolveWeekNo(toLocalDateStart(todayIso));
}

/** 判断正方教务周次字符串（如 "1-17周" / "1-16周(双)" / "3,5,7周"）是否包含指定周次。 */
export function isSessionInWeek(weeks: string, weekNo: number): boolean {
  if (!Number.isFinite(weekNo) || weekNo <= 0) return true;
  const raw = (weeks ?? '').trim();
  if (!raw) return true;

  const normalized = raw
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/[～~—–至到]/g, '-')
    .replace(/\s+/g, '');

  const segments = normalized.split(/[,，;；、]+/).filter(Boolean);
  let parsedAny = false;

  for (const seg of segments) {
    const hasOdd = seg.includes('单');
    const hasEven = seg.includes('双');
    const parity: 'all' | 'odd' | 'even' =
      hasOdd && !hasEven ? 'odd' : hasEven && !hasOdd ? 'even' : 'all';

    const cleaned = seg.replace(/\(?(?:单周?|双周?)\)?/g, '').replace(/[第周()]/g, '');
    if (!cleaned) continue;

    const rangeMatch = cleaned.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a > 0 && b > 0) {
        parsedAny = true;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        if (weekNo >= lo && weekNo <= hi) {
          if (parity === 'odd' && weekNo % 2 !== 1) continue;
          if (parity === 'even' && weekNo % 2 !== 0) continue;
          return true;
        }
      }
      continue;
    }

    const singleMatch = cleaned.match(/^(\d+)$/);
    if (singleMatch) {
      const single = Number(singleMatch[1]);
      if (single > 0) {
        parsedAny = true;
        if (weekNo === single) {
          if (parity === 'odd' && weekNo % 2 !== 1) continue;
          if (parity === 'even' && weekNo % 2 !== 0) continue;
          return true;
        }
      }
    }
  }

  return parsedAny ? false : true;
}

/** 获取指定周次的课表节次（过滤已结课或未开课课程）。 */
export function getSessionsForWeek(weekNo: number): TimetableSession[] {
  return getWeekTimetable().filter((s) => isSessionInWeek(s.weeks, weekNo));
}

/** 动态获取空教室页面可选教学楼：仅按已从教务同步的真实数据聚合；未同步时返回空数组，不展示占位假楼名。 */
export function getAvailableEmptyRoomBuildings(): OfficialBuildingOption[] {
  if (!runtimeEmptyRooms || runtimeEmptyRooms.length === 0) {
    return [];
  }
  const byKey = new Map<string, { canonicalName: string; roomPrefix: string; campus: string; count: number }>();
  for (const r of runtimeEmptyRooms) {
    const canonical = (r.canonicalName || r.roomPrefix || '').trim();
    if (!canonical) continue;
    const key = normalizeBuildingQuery(canonical);
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        canonicalName: canonical,
        roomPrefix: (r.roomPrefix || canonical).trim(),
        campus: (r.campus || '').trim(),
        count: 0,
      };
      byKey.set(key, entry);
    }
    entry.count += 1;
    if (!entry.campus && r.campus) entry.campus = r.campus.trim();
  }
  return Array.from(byKey.values())
    .sort((a, b) => a.canonicalName.localeCompare(b.canonicalName, 'zh-CN'))
    .map((entry) => ({
      roomPrefix: entry.roomPrefix,
      canonicalName: entry.canonicalName,
      campus: entry.campus,
      displayLabel: entry.campus ? `${entry.canonicalName} · ${entry.campus}` : entry.canonicalName,
    }));
}

export function getEmptyRoomSnapshotCounts(): { buildingCount: number; roomCount: number } {
  if (!runtimeEmptyRooms || runtimeEmptyRooms.length === 0) {
    return { buildingCount: 0, roomCount: 0 };
  }
  const buildings = new Set<string>();
  const rooms = new Set<string>();
  for (const r of runtimeEmptyRooms) {
    if (r.canonicalName) buildings.add(normalizeBuildingQuery(r.canonicalName));
    if (r.roomNo) rooms.add(r.roomNo);
  }
  return { buildingCount: buildings.size, roomCount: rooms.size };
}

/** 获取去重后的官方教学楼选项（仅源自 official_pack.building_aliases，不臆测楼名）。 */
export function getOfficialBuildings(): OfficialBuildingOption[] {
  const byPrefix = new Map<string, { canonicalName: string; campus: string; aliases: string[] }>();
  for (const row of officialPack.tables.building_aliases) {
    const prefix = String(row.room_prefix ?? '').trim();
    const canonical = String(row.canonical_name ?? '').trim();
    const alias = String(row.alias ?? '').trim();
    const campus = String(row.campus ?? '').trim();
    if (!prefix || !canonical) continue;
    let entry = byPrefix.get(prefix);
    if (!entry) {
      entry = { canonicalName: canonical, campus, aliases: [] };
      byPrefix.set(prefix, entry);
    }
    if (alias && alias !== canonical && !/^\d+$/.test(alias) && !entry.aliases.includes(alias)) {
      entry.aliases.push(alias);
    }
  }
  return Array.from(byPrefix.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([roomPrefix, info]) => {
      const aliasHint = info.aliases.find((a) => /教$/.test(a));
      return {
        roomPrefix,
        canonicalName: info.canonicalName,
        campus: info.campus,
        displayLabel: aliasHint ? `${info.canonicalName}（${aliasHint}）` : info.canonicalName,
      };
    });
}

/** 获取个人成绩明细列表（优先教务同步快照，否则回退内置真实成绩基线），按学期倒序 + 课程名排序。 */
export function getGradesList(): GradeDisplayItem[] {
  let list: GradeDisplayItem[];
  if (runtimeGrades && runtimeGrades.length > 0) {
    list = runtimeGrades.map((g, idx) => {
      const scoreText = String(g.grade ?? '').trim() || '--';
      const numScore = Number(scoreText);
      const passed = Number.isFinite(numScore)
        ? numScore >= 60
        : !/不及格|未通过|缺考|缓考|作弊/.test(scoreText);
      return {
        id: `jwxt-${idx}-${g.term}-${g.course}`,
        term: String(g.term ?? '').trim() || '未知学期',
        course: String(g.course ?? '').trim(),
        credits: String(g.credit ?? '').trim() || '0',
        scoreText,
        gpa: String(g.gpa ?? '').trim(),
        module: '',
        passed,
        source: 'jwxt',
      };
    });
  } else {
    list = personalPack.tables.grades.map((r, idx) => {
      const scoreText = String(r.score_text ?? r.score ?? '--').trim();
      const passed =
        r.is_passed === false || Number(r.is_passed) === 0
          ? false
          : Number.isFinite(Number(scoreText))
            ? Number(scoreText) >= 60
            : true;
      return {
        id: `seed-${r.id ?? idx}`,
        term: String(r.term ?? '').trim() || '未知学期',
        course: String(r.name ?? '').trim(),
        credits: String(r.credits ?? '0'),
        scoreText,
        gpa: r.gpa !== null && r.gpa !== undefined && r.gpa !== '' ? String(r.gpa) : '',
        module: String(r.module ?? '').trim(),
        passed,
        source: 'seed',
      };
    });
  }
  return list.sort((a, b) => {
    const termCmp = b.term.localeCompare(a.term);
    if (termCmp !== 0) return termCmp;
    return a.course.localeCompare(b.course);
  });
}

function parseJwxtWeekday(raw?: string): number {
  const s = String(raw ?? '').trim();
  if (/^[1-7]$/.test(s)) return Number(s);
  if (/一/.test(s)) return 1;
  if (/二/.test(s)) return 2;
  if (/三/.test(s)) return 3;
  if (/四/.test(s)) return 4;
  if (/五/.test(s)) return 5;
  if (/六/.test(s)) return 6;
  if (/[日天]/.test(s)) return 7;
  return 1;
}

function parseJwxtSections(raw?: string): { start: number; end: number } {
  const s = String(raw ?? '').trim();
  const range = s.match(/(\d{1,2})\s*[-~至到—]\s*(\d{1,2})/);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }
  const single = s.match(/(\d{1,2})/);
  if (single) {
    const p = Number(single[1]);
    return { start: p, end: p };
  }
  return { start: 1, end: 1 };
}

interface ParsedRuntimeExamRange {
  start: Date;
  end: Date | null;
  hasEndTime: boolean;
}

function parseRuntimeExamRange(rawText: string): ParsedRuntimeExamRange | null {
  const s = String(rawText ?? '').trim();
  if (!s) return null;
  const iso = s.match(
    /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?:日)?(?:\s*[\(（]?\s*(\d{1,2}):(\d{2})(?:\s*[-~至到—]\s*(\d{1,2}):(\d{2}))?)?/,
  );
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const startHour = iso[4] !== undefined ? Number(iso[4]) : 0;
    const startMinute = iso[5] !== undefined ? Number(iso[5]) : 0;
    const start = new Date(year, month - 1, day, startHour, startMinute);
    if (!Number.isNaN(start.getTime())) {
      let end: Date | null = null;
      let hasEndTime = false;
      if (iso[6] !== undefined && iso[7] !== undefined) {
        const endDt = new Date(year, month - 1, day, Number(iso[6]), Number(iso[7]));
        if (!Number.isNaN(endDt.getTime())) {
          end = endDt;
          hasEndTime = true;
        }
      }
      return { start, end, hasEndTime };
    }
  }
  const fallback = parseExamDateTime(s);
  return fallback ? { start: fallback, end: null, hasEndTime: false } : null;
}

/** 将教务登录同步的课表快照写入运行时层并通知今日页与助手刷新。 */
export function applyJwxtTimetableSnapshot(
  courses: RuntimeJwxtCourseInput[],
  fetchedAt: string,
): number {
  const mapped: TimetableSession[] = [];
  for (let i = 0; i < courses.length; i += 1) {
    const c = courses[i];
    const name = String(c?.name ?? '').trim();
    if (!name) continue;
    const weekday = parseJwxtWeekday(c.weekday);
    const { start, end } = parseJwxtSections(c.sections);
    const periodText = start === end ? `第${start}节` : `${start}-${end}节`;
    mapped.push({
      weekday,
      weekdayText: WEEKDAY_NAMES[weekday] ?? `周${weekday}`,
      period_start: start,
      period_end: end,
      periodText,
      name,
      teacher: String(c.teacher ?? '').trim(),
      room: String(c.room ?? '').trim(),
      weeks: String(c.weeks ?? '').trim(),
      campus: String(c.campus ?? '').trim(),
      courseCode: `jwxt-${i}`,
    });
  }
  runtimeTimetableSessions = mapped.length > 0 ? mapped : null;
  runtimeTimetableFetchedAt = mapped.length > 0 ? fetchedAt : null;
  notifyCampusDataChanged();
  return mapped.length;
}

/** 将教务登录同步的考试快照写入运行时层并通知今日页与助手刷新。 */
export function applyJwxtExamSnapshot(
  exams: RuntimeJwxtExamInput[],
  fetchedAt: string,
  todayIso?: string,
): number {
  const todayStartMs = toLocalDateStart(todayIso).getTime();
  const mapped: Array<{
    item: ExamItem;
    examDayMs: number | null;
    sortMs: number;
    endMs: number | null;
  }> = [];
  for (const e of exams) {
    const courseName = String(e?.courseName ?? '').trim();
    if (!courseName) continue;
    const rawTime = String(e.timeText ?? '').trim();
    const parsed = parseRuntimeExamRange(rawTime);
    let timeText = rawTime;
    let examDayMs: number | null = null;
    let sortMs = Number.MAX_SAFE_INTEGER;
    let endMs: number | null = null;
    let daysLeft = 0;
    if (parsed) {
      const dt = parsed.start;
      const startPart = `${pad2(dt.getMonth() + 1)}月${pad2(dt.getDate())}日 ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
      timeText =
        parsed.hasEndTime && parsed.end
          ? `${startPart}-${pad2(parsed.end.getHours())}:${pad2(parsed.end.getMinutes())}`
          : startPart;
      examDayMs = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
      sortMs = dt.getTime();
      endMs = parsed.end ? parsed.end.getTime() : null;
      daysLeft = Math.ceil((examDayMs - todayStartMs) / MS_PER_DAY);
    }
    const rawRoom = String(e.room ?? '').trim();
    const campus = String(e.campus ?? '').trim();
    const room =
      rawRoom && campus && !rawRoom.includes(campus)
        ? `${rawRoom}（${campus}）`
        : rawRoom || campus;
    mapped.push({
      examDayMs,
      sortMs,
      endMs,
      item: {
        courseName,
        room,
        timeText,
        daysLeft,
        kind: String(e.examKind ?? '').trim() || '期末考试',
      },
    });
  }
  mapped.sort((a, b) => a.sortMs - b.sortMs);
  runtimeExams = mapped.length > 0 ? mapped : null;
  runtimeExamsFetchedAt = mapped.length > 0 ? fetchedAt : null;
  notifyCampusDataChanged();
  return mapped.length;
}

export function applyJwxtGradesSnapshot(
  grades: RuntimeJwxtGradeInput[],
  fetchedAt: string,
): number {
  const valid = grades.filter((g) => String(g?.course ?? '').trim().length > 0);
  runtimeGrades = valid.length > 0 ? valid : null;
  runtimeGradesFetchedAt = valid.length > 0 ? fetchedAt : null;
  notifyCampusDataChanged();
  return valid.length;
}

/** App 启动时从本机安全区恢复已同步的教务快照。 */
export async function hydrateJwxtSnapshotsFromStore(store: {
  getItemAsync: (key: string) => Promise<string | null>;
}): Promise<void> {
  try {
    const rawKb = await store.getItemAsync(JWXT_SNAPSHOT_STORAGE_KEY);
    if (rawKb) {
      const parsed = JSON.parse(rawKb) as { fetchedAt?: string; courses?: RuntimeJwxtCourseInput[] };
      if (Array.isArray(parsed.courses) && parsed.courses.length > 0) {
        applyJwxtTimetableSnapshot(parsed.courses, String(parsed.fetchedAt ?? ''));
      }
    }
  } catch {
    // 损坏快照不阻断启动，保留内置基线
  }
  try {
    const rawExam = await store.getItemAsync(JWXT_EXAM_SNAPSHOT_STORAGE_KEY);
    if (rawExam) {
      const parsed = JSON.parse(rawExam) as { fetchedAt?: string; exams?: RuntimeJwxtExamInput[] };
      if (Array.isArray(parsed.exams) && parsed.exams.length > 0) {
        applyJwxtExamSnapshot(parsed.exams, String(parsed.fetchedAt ?? ''));
      }
    }
  } catch {
    // 损坏快照不阻断启动，保留内置基线
  }
  try {
    const rawGrades = await store.getItemAsync(JWXT_GRADES_SNAPSHOT_STORAGE_KEY);
    if (rawGrades) {
      const parsed = JSON.parse(rawGrades) as { fetchedAt?: string; grades?: RuntimeJwxtGradeInput[] };
      if (Array.isArray(parsed.grades) && parsed.grades.length > 0) {
        applyJwxtGradesSnapshot(parsed.grades, String(parsed.fetchedAt ?? ''));
      }
    }
  } catch {
    // 损坏快照不阻断启动，保留内置基线
  }
  try {
    const rawEmpty = await store.getItemAsync(JWXT_EMPTY_ROOMS_STORAGE_KEY);
    if (rawEmpty) {
      const parsed = JSON.parse(rawEmpty) as { fetchedAt?: string; rooms?: RuntimeEmptyRoomItem[] };
      if (Array.isArray(parsed.rooms) && parsed.rooms.length > 0) {
        applyJwxtEmptyRoomsSnapshot(parsed.rooms, String(parsed.fetchedAt ?? ''));
      }
    }
  } catch {
    // 损坏空教室快照不阻断启动
  }
  try {
    const rawEmptyMeta = await store.getItemAsync(JWXT_EMPTY_ROOMS_META_KEY);
    if (rawEmptyMeta) {
      const parsed = JSON.parse(rawEmptyMeta) as { error?: string | null };
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        runtimeEmptyRoomsError = parsed.error.trim();
        notifyCampusDataChanged();
      }
    }
  } catch {
    // 忽略空教室元数据异常
  }
  try {
    const rawNotices = await store.getItemAsync(JWXT_NOTICES_STORAGE_KEY);
    if (rawNotices) {
      const parsed = JSON.parse(rawNotices) as { fetchedAt?: string; notices?: RuntimeJwxtNoticeInput[] };
      if (Array.isArray(parsed.notices) && parsed.notices.length > 0) {
        applyJwxtNoticesSnapshot(parsed.notices, String(parsed.fetchedAt ?? ''));
      }
    }
  } catch {
    // 忽略损坏的通知快照
  }
  try {
    const rawFee = await store.getItemAsync(JWXT_TEXTBOOK_FEE_STORAGE_KEY);
    if (rawFee) {
      const parsed = JSON.parse(rawFee) as {
        fetchedAt?: string;
        summary?: Omit<TextbookFeeSummary, 'fetchedAt'>;
      };
      if (parsed && parsed.summary) {
        applyJwxtTextbookFeeSnapshot(parsed.summary, String(parsed.fetchedAt ?? ''));
      }
    }
  } catch {
    // 忽略损坏的教材费快照
  }
  try {
    const rawDiff = await store.getItemAsync(JWXT_SYNC_DIFF_STORAGE_KEY);
    if (rawDiff) {
      const parsed = JSON.parse(rawDiff) as SyncDiffRecord;
      if (parsed && typeof parsed.updatedAt === 'string') {
        applyJwxtSyncDiff(parsed);
      }
    }
  } catch {
    // 损坏变动摘要不阻断启动
  }
  try {
    const rawPeriodTimes = await store.getItemAsync(JWXT_PERIOD_TIMES_STORAGE_KEY);
    if (rawPeriodTimes) {
      const parsed = JSON.parse(rawPeriodTimes) as {
        fetchedAt?: string;
        periodTimes?: PeriodTimeMap;
      };
      applyJwxtPeriodTimesSnapshot(parsed.periodTimes, String(parsed.fetchedAt ?? ''));
    }
  } catch {
    // 损坏节次时间快照不阻断启动
  }
}

export function resetJwxtSnapshotsForTests(): void {
  runtimeTimetableSessions = null;
  runtimeTimetableFetchedAt = null;
  runtimeExams = null;
  runtimeExamsFetchedAt = null;
  runtimeGrades = null;
  runtimeGradesFetchedAt = null;
  runtimeEmptyRooms = null;
  runtimeEmptyRoomsFetchedAt = null;
  runtimeEmptyRoomsError = null;
  runtimeNotices = null;
  runtimeTextbookFee = null;
  runtimeTextbookFeeFetchedAt = null;
  runtimeSyncDiff = null;
  runtimePeriodTimes = null;
  runtimePeriodTimesFetchedAt = null;
  notifyCampusDataChanged();
}

/** 供模型上下文使用的去身份成绩汇总（优先使用教务同步快照，不含姓名、学号）。 */
export function getGradesSummaryForPrompt(limit = 30): string {
  if (runtimeGrades && runtimeGrades.length > 0) {
    const recent = runtimeGrades.slice(-limit).map((r) => {
      const gpa = r.gpa ? ` 绩点${r.gpa}` : '';
      return `${r.term} ${r.course} ${r.credit}学分 成绩${r.grade}${gpa}`;
    });
    const syncStamp = runtimeGradesFetchedAt ? `（同步于 ${runtimeGradesFetchedAt.slice(0, 16)}）` : '';
    return `近期同步成绩(共${runtimeGrades.length}条)${syncStamp}:\n${recent.join('\n')}`;
  }
  const rows = personalPack.tables.grades;
  if (!Array.isArray(rows) || rows.length === 0) return '暂无成绩记录';
  const failed = rows.filter((r) => Number(r.is_passed) === 0 || r.is_passed === false);
  const recent = rows.slice(-limit).map((r) => {
    const score = r.score_text ?? r.score ?? '未知';
    const gpa = r.gpa !== null && r.gpa !== undefined && r.gpa !== '' ? ` 绩点${r.gpa}` : '';
    return `${r.term} ${r.name} ${r.credits}学分 成绩${score}${gpa}`;
  });
  const failedLine =
    failed.length > 0
      ? `未通过课程(${failed.length}门): ${failed.map((f) => `${f.name}(${f.score_text ?? f.score ?? '未过'})`).join('、')}`
      : '未通过课程: 无';
  return `${failedLine}\n近期成绩(共${rows.length}条):\n${recent.join('\n')}`;
}

function roundCredits(value: number): number {
  return Math.round(value * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalDateStart(input?: string): Date {
  if (input && typeof input === 'string') {
    const match = input.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const dt = new Date(year, month - 1, day);
      if (
        !Number.isNaN(dt.getTime()) &&
        dt.getFullYear() === year &&
        dt.getMonth() === month - 1 &&
        dt.getDate() === day
      ) {
        return dt;
      }
    }
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseDateOnly(raw?: string | null): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

function parseExamDateTime(raw?: string | null): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw
    .trim()
    .match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2}))?/);
  if (!match) {
    const fallback = new Date(raw);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  const dt = new Date(year, month - 1, day, hour, minute);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function getPrimaryStudent(): StudentRow {
  const student = personalPack.tables.students[0];
  if (!student) {
    throw new Error('个人快照中缺少学生档案数据');
  }
  return student;
}

function getStudentFactMap(studentId: number | string): Map<string, string> {
  const targetId = String(studentId);
  const map = new Map<string, string>();
  for (const row of personalPack.tables.student_facts) {
    if (String(row.student_id) === targetId) {
      map.set(row.key.trim(), String(row.value ?? '').trim());
    }
  }
  return map;
}

function readIntFact(
  facts: Map<string, string>,
  keys: string[],
  fallback: number,
): number {
  for (const key of keys) {
    const raw = facts.get(key);
    if (raw !== undefined && raw !== '') {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return Math.round(parsed);
      }
    }
  }
  return fallback;
}

function countPlanStatus(
  planCourses: PlanCourseRow[],
  candidates: string[],
): number {
  const set = new Set(candidates.map((s) => s.toLowerCase()));
  return planCourses.filter((c) => set.has(String(c.status ?? '').trim().toLowerCase()))
    .length;
}

function resolveWeekNo(todayStart: Date): number {
  const todayMs = todayStart.getTime();
  let matchedStartMs: number | null = null;

  for (const term of officialPack.tables.terms) {
    const startDt = parseDateOnly(term.start_date);
    if (!startDt) continue;
    const startMs = startDt.getTime();
    if (startMs <= todayMs && (matchedStartMs === null || startMs > matchedStartMs)) {
      matchedStartMs = startMs;
    }
  }

  if (matchedStartMs === null) {
    return 17;
  }
  const weekNo = Math.floor((todayMs - matchedStartMs) / MS_PER_DAY / 7) + 1;
  return Number.isFinite(weekNo) && weekNo >= 1 ? weekNo : 17;
}

/** 返回官方公开包与个人快照包的原始表引用，供隔离断言与只读查询使用 */
export function getPackTables(): { official: OfficialTables; personal: PersonalTables } {
  return {
    official: officialPack.tables,
    personal: personalPack.tables,
  };
}

/** 获取当前学生档案 */
export function getStudentProfile(): StudentProfile {
  const s = getPrimaryStudent();
  const grade = String(s.grade ?? '').trim();
  const college = String(s.college ?? '').trim();
  const major = String(s.major ?? '').trim();

  return {
    name: String(s.name ?? '').trim(),
    studentNo: String(s.student_no ?? '').trim(),
    college,
    major,
    grade,
    className: String(s.class_name ?? '').trim(),
    campus: String(s.campus ?? '').trim(),
    collegeMajorGradeText: `${college} · ${major} ${grade} 级`,
  };
}

/** 按学生年级与专业过滤培养要求，结合官方快照 facts 动态对账学分与 GPA */
export function getCreditSummary(): CreditSummary {
  const student = getPrimaryStudent();
  const studentId = String(student.id);
  const gradeStr = String(student.grade ?? '').trim();
  const majorStr = String(student.major ?? '').trim();

  const facts = getStudentFactMap(studentId);
  const earnedByModule = new Map<string, number>();

  for (const [key, value] of facts.entries()) {
    if (!key.startsWith(EARNED_PREFIX)) continue;
    const moduleName = key.slice(EARNED_PREFIX.length).trim();
    const numeric = Number(value);
    if (moduleName && Number.isFinite(numeric)) {
      earnedByModule.set(moduleName, roundCredits(numeric));
    }
  }

  const reqRows = officialPack.tables.grad_requirements.filter(
    (row) =>
      String(row.grade ?? '').trim() === gradeStr &&
      String(row.major ?? '').trim() === majorStr,
  );

  const modules: ModuleCreditItem[] = reqRows.map((row) => {
    const moduleName = String(row.module ?? '').trim();
    const required = roundCredits(Number(row.required_credits) || 0);
    const earned = roundCredits(earnedByModule.get(moduleName) ?? 0);
    const gap = roundCredits(Math.max(0, required - earned));
    return { module: moduleName, required, earned, gap };
  });

  const requiredTotal = roundCredits(modules.reduce((acc, m) => acc + m.required, 0));
  const earnedTotal = roundCredits(modules.reduce((acc, m) => acc + m.earned, 0));
  const gapByModule = roundCredits(modules.reduce((acc, m) => acc + m.gap, 0));
  const netDiff = roundCredits(Math.max(0, requiredTotal - earnedTotal));

  const studentPlans = personalPack.tables.plan_courses.filter(
    (p) => String(p.student_id) === studentId,
  );

  return {
    required: requiredTotal,
    earned: earnedTotal,
    gapByModule,
    netDiff,
    officialGpa: facts.get('official_gpa') ?? '',
    statTime: facts.get('xsxy_stat_time') ?? '',
    modules,
    planTotal: readIntFact(facts, ['plan_courses_total'], studentPlans.length),
    planPassed: readIntFact(
      facts,
      ['plan_courses_passed', 'passed'],
      countPlanStatus(studentPlans, ['passed', '已通过', '通过', '已修']),
    ),
    planFailed: readIntFact(
      facts,
      ['plan_courses_failed', 'failed'],
      countPlanStatus(studentPlans, ['failed', '未通过', '不及格', '挂科']),
    ),
    planUntaken: readIntFact(
      facts,
      ['plan_courses_untaken', 'untaken'],
      countPlanStatus(studentPlans, ['untaken', '未修', '未选']),
    ),
    planDoing: readIntFact(
      facts,
      ['plan_courses_doing', 'doing'],
      countPlanStatus(studentPlans, ['doing', '在读', '修读中', '进行中']),
    ),
    outsidePassed: readIntFact(facts, ['outside_plan_passed'], 0),
  };
}

/** 获取本周全部课表节次，优先使用教务登录同步快照，按周几与起始节次排序 */
export function getWeekTimetable(): TimetableSession[] {
  if (runtimeTimetableSessions && runtimeTimetableSessions.length > 0) {
    return [...runtimeTimetableSessions].sort((a, b) => {
      if (a.weekday !== b.weekday) return a.weekday - b.weekday;
      if (a.period_start !== b.period_start) return a.period_start - b.period_start;
      return a.period_end - b.period_end;
    });
  }

  const courseMap = new Map<string, CourseRow>();
  for (const c of personalPack.tables.courses) {
    courseMap.set(String(c.id), c);
  }

  return personalPack.tables.sessions
    .map((s): TimetableSession => {
      const course = courseMap.get(String(s.course_id));
      const periodStart = Number(s.period_start) || 0;
      const periodEnd = Number(s.period_end) || periodStart;
      const weekday = Number(s.weekday) || 1;
      const periodText =
        periodStart === periodEnd ? `第${periodStart}节` : `${periodStart}-${periodEnd}节`;

      return {
        weekday,
        weekdayText: WEEKDAY_NAMES[weekday] ?? `周${weekday}`,
        period_start: periodStart,
        period_end: periodEnd,
        periodText,
        name: String(course?.name ?? '未知课程').trim(),
        teacher: String(course?.teacher ?? '').trim(),
        room: String(s.room ?? '').trim(),
        weeks: String(s.weeks ?? '').trim(),
        campus: String(s.campus ?? '').trim(),
        courseCode: String(course?.code ?? '').trim(),
      };
    })
    .sort((a, b) => {
      if (a.weekday !== b.weekday) return a.weekday - b.weekday;
      if (a.period_start !== b.period_start) return a.period_start - b.period_start;
      return a.period_end - b.period_end;
    });
}

/** 获取指定周几（1=周一…7=周日）的课程，按起始节次排序 */
export function getSessionsForWeekday(weekday: number): TimetableSession[] {
  return getWeekTimetable().filter((item) => item.weekday === weekday);
}

/** 获取考试安排并计算距离今天（或指定日期）的倒计时天数，优先使用教务同步快照 */
export function getExams(todayIso?: string): ExamItem[] {
  if (runtimeExams && runtimeExams.length > 0) {
    const todayStartMs = toLocalDateStart(todayIso).getTime();
    const nowMs = Date.now();
    return runtimeExams
      .map(({ item, examDayMs, sortMs, endMs }) => {
        if (examDayMs !== null) {
          const rawDays = Math.ceil((examDayMs - todayStartMs) / MS_PER_DAY);
          const daysLeft = rawDays === 0 ? 0 : rawDays;
          const isEnded =
            daysLeft < 0 || (todayIso === undefined && endMs !== null && endMs < nowMs);
          return isEnded ? null : { sortMs, item: { ...item, daysLeft } };
        }
        return { sortMs, item: { ...item } };
      })
      .filter((entry): entry is { sortMs: number; item: ExamItem } => entry !== null)
      .sort((a, b) => a.sortMs - b.sortMs)
      .map((entry) => entry.item);
  }

  const todayStartMs = toLocalDateStart(todayIso).getTime();

  return personalPack.tables.exams
    .map((row) => {
      const dt = parseExamDateTime(row.exam_at);
      const sortKey = dt ? dt.getTime() : Number.MAX_SAFE_INTEGER;
      let timeText = String(row.exam_at ?? '').trim();
      let daysLeft = 0;

      if (dt) {
        timeText = `${pad2(dt.getMonth() + 1)}月${pad2(dt.getDate())}日 ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
        const examDayStartMs = new Date(
          dt.getFullYear(),
          dt.getMonth(),
          dt.getDate(),
        ).getTime();
        const rawDays = Math.ceil((examDayStartMs - todayStartMs) / MS_PER_DAY);
        daysLeft = rawDays === 0 ? 0 : rawDays;
      }

      if (dt && daysLeft < 0) return null;

      return {
        sortKey,
        item: {
          courseName: String(row.course_name ?? '').trim(),
          room: String(row.room ?? '').trim(),
          timeText,
          daysLeft,
          kind: String(row.kind ?? '').trim(),
        },
      };
    })
    .filter((entry): entry is { sortKey: number; item: ExamItem } => entry !== null)
    .sort((a, b) => a.sortKey - b.sortKey)
    .map((entry) => entry.item);
}

/** 获取最新校园通知摘要（优先教务同步的真实通知，否则回退内置通知）。 */
export function getNotices(limit = 5): NoticeItem[] {
  const count = Math.max(0, limit);
  if (runtimeNotices && runtimeNotices.length > 0) {
    return runtimeNotices.slice(0, count);
  }
  return officialPack.tables.notices.slice(0, count).map((n) => {
    const summary = String(n.summary ?? '').trim();
    const fullContent = String(n.content ?? '').trim() || summary;
    const urlRaw = n.url ? String(n.url).trim() : '';
    return {
      id: `official-notice-${String(n.id)}`,
      title: String(n.title ?? '').trim(),
      source: String(n.source ?? '').trim(),
      published: String(n.published ?? '').trim(),
      summary,
      content: fullContent,
      url: /^https?:\/\//i.test(urlRaw) ? urlRaw : null,
      category: String(n.category ?? '').trim(),
      isDemo: Number(n.is_demo) === 1 || n.is_demo === true,
    };
  });
}

/** 按 id 读取单条校园通知完整详情。 */
export function getNoticeById(id: string): NoticeItem | null {
  const target = (id ?? '').trim();
  if (!target) return null;
  const all = getNotices(100);
  const found = all.find((n) => n.id === target);
  if (found) return found;
  const official = officialPack.tables.notices.find(
    (n) => `official-notice-${String(n.id)}` === target || String(n.id) === target,
  );
  if (!official) return null;
  const summary = String(official.summary ?? '').trim();
  const fullContent = String(official.content ?? '').trim() || summary;
  const urlRaw = official.url ? String(official.url).trim() : '';
  return {
    id: `official-notice-${String(official.id)}`,
    title: String(official.title ?? '').trim(),
    source: String(official.source ?? '').trim(),
    published: String(official.published ?? '').trim(),
    summary,
    content: fullContent,
    url: /^https?:\/\//i.test(urlRaw) ? urlRaw : null,
    category: String(official.category ?? '').trim(),
    isDemo: Number(official.is_demo) === 1 || official.is_demo === true,
  };
}

/** 生成今日总览卡片数据（按当前周次过滤已结课或未开课课程）。 */
export function getTodayOverview(todayIso?: string): TodayOverview {
  const todayStart = toLocalDateStart(todayIso);
  const jsDay = todayStart.getDay();
  const weekday = jsDay === 0 ? 7 : jsDay;
  const weekNo = resolveWeekNo(todayStart);
  const weekdayText = WEEKDAY_NAMES[weekday] ?? '周一';
  const dateText = `${pad2(todayStart.getMonth() + 1)}月${pad2(todayStart.getDate())}日${weekdayText}`;

  const sessions = getSessionsForWeekday(weekday).filter((s) => isSessionInWeek(s.weeks, weekNo));
  const hasClass = sessions.length > 0;
  const exams = getExams(todayIso);
  const nextExam = exams.length > 0 ? { ...exams[0], daysLeft: exams[0].daysLeft } : null;

  return {
    dateText,
    weekday,
    weekNo,
    hasClass,
    sessions,
    heroTitle: hasClass ? `今天有 ${sessions.length} 节课` : '今天没有课',
    heroSub: hasClass
      ? `第 ${weekNo} 周 · 共 ${sessions.length} 节课`
      : `接下来几天没有排课 · 第 ${weekNo} 周`,
    nextExam,
    notices: getNotices(3),
  };
}

/** 全角数字/字母归一并去空白，避免「３教」等输入漏配官方别名 */
export function normalizeBuildingQuery(input: string): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .trim()
    .toLowerCase();
}

/** 解析教学楼别名或名称，先精确匹配再做多字符包含匹配；仅使用官方别名表，不臆测楼名 */
export function resolveBuilding(input: string): ResolvedBuilding | null {
  const queryLower = normalizeBuildingQuery(input);
  if (!queryLower) return null;

  const aliases = officialPack.tables.building_aliases;

  for (const row of aliases) {
    const aliasLower = normalizeBuildingQuery(String(row.alias ?? ''));
    const canonicalLower = normalizeBuildingQuery(String(row.canonical_name ?? ''));
    if (aliasLower === queryLower || canonicalLower === queryLower) {
      return {
        canonicalName: String(row.canonical_name ?? '').trim(),
        roomPrefix: String(row.room_prefix ?? '').trim(),
        campus: String(row.campus ?? '').trim(),
      };
    }
  }

  const candidates = aliases
    .flatMap((row) => [
      { key: normalizeBuildingQuery(String(row.canonical_name ?? '')), row },
      { key: normalizeBuildingQuery(String(row.alias ?? '')), row },
    ])
    .filter((entry) => entry.key.length >= 2)
    .sort((a, b) => b.key.length - a.key.length);

  for (const candidate of candidates) {
    if (queryLower.includes(candidate.key)) {
      return {
        canonicalName: String(candidate.row.canonical_name ?? '').trim(),
        roomPrefix: String(candidate.row.room_prefix ?? '').trim(),
        campus: String(candidate.row.campus ?? '').trim(),
      };
    }
  }

  return null;
}

/** 本机空教室导入状态（无真实教务导入源时绝不伪造时间戳或教室名单） */
export function getEmptyRoomImportStatus(): EmptyRoomImportStatus {
  if (runtimeEmptyRooms && runtimeEmptyRooms.length > 0 && runtimeEmptyRoomsFetchedAt) {
    return { imported: true, lastImportAt: runtimeEmptyRoomsFetchedAt };
  }
  return { imported: false, lastImportAt: null };
}

/** 查询空教室（支持官方别名楼名及教务同步动态返回的所有真实教学楼名）。 */
export function getEmptyRooms(params: EmptyRoomsParams): EmptyRoomsResult {
  const resolved = resolveBuilding(params.building);
  const queryNorm = normalizeBuildingQuery(params.building);
  const dynamicMatch =
    !resolved && runtimeEmptyRooms && runtimeEmptyRooms.length > 0
      ? runtimeEmptyRooms.find(
          (r) =>
            normalizeBuildingQuery(r.canonicalName) === queryNorm ||
            normalizeBuildingQuery(r.roomPrefix) === queryNorm,
        )
      : undefined;

  if (!resolved && !dynamicMatch) {
    return {
      ok: false,
      reason: 'unknown_building',
      building: params.building,
      rooms: [],
    };
  }

  const canonicalName = resolved?.canonicalName ?? dynamicMatch!.canonicalName;
  const roomPrefix = resolved?.roomPrefix ?? dynamicMatch!.roomPrefix;
  const canonicalNorm = normalizeBuildingQuery(canonicalName);

  const pStart = params.periodStart ?? 1;
  const pEnd = params.periodEnd ?? 12;

  if (!runtimeEmptyRooms || runtimeEmptyRooms.length === 0) {
    return {
      ok: true,
      building: canonicalName,
      roomPrefix,
      status: 'not_imported',
      weekday: params.weekday,
      periodStart: pStart,
      periodEnd: pEnd,
      rooms: [],
      lastImportAt: null,
    };
  }

  const detailMap = new Map<string, EmptyRoomDetailItem>();
  for (const r of runtimeEmptyRooms) {
    const rCanonNorm = normalizeBuildingQuery(r.canonicalName);
    const sameBuilding =
      r.roomPrefix === roomPrefix ||
      (rCanonNorm && rCanonNorm === canonicalNorm);
    if (!sameBuilding) continue;
    if (r.weekday !== params.weekday) continue;
    if (r.periodEnd < pStart || r.periodStart > pEnd) continue;
    const existing = detailMap.get(r.roomNo);
    if (!existing) {
      const detail: EmptyRoomDetailItem = { roomNo: r.roomNo };
      if (typeof r.seats === 'number' && Number.isFinite(r.seats) && r.seats > 0) {
        detail.seats = Math.round(r.seats);
      }
      if (r.roomType && r.roomType.trim()) {
        detail.roomType = r.roomType.trim();
      }
      if (r.floor && r.floor.trim()) {
        detail.floor = r.floor.trim();
      }
      detailMap.set(r.roomNo, detail);
    } else {
      if (!existing.seats && typeof r.seats === 'number' && Number.isFinite(r.seats) && r.seats > 0) {
        existing.seats = Math.round(r.seats);
      }
      if (!existing.roomType && r.roomType && r.roomType.trim()) {
        existing.roomType = r.roomType.trim();
      }
      if (!existing.floor && r.floor && r.floor.trim()) {
        existing.floor = r.floor.trim();
      }
    }
  }
  const roomDetails = Array.from(detailMap.values()).sort((a, b) =>
    a.roomNo.localeCompare(b.roomNo, 'zh-CN'),
  );
  const rooms = roomDetails.map((d) => d.roomNo);

  return {
    ok: true,
    building: canonicalName,
    roomPrefix,
    weekday: params.weekday,
    periodStart: pStart,
    periodEnd: pEnd,
    rooms,
    roomDetails,
    lastImportAt: runtimeEmptyRoomsFetchedAt,
  };
}

/** 检索官方制度文档与条文（v2.5.0：委托 Int8 语义向量 + 西政同义词 BM25 RRF 混合检索）。 */
export function searchOfficialDocs(keyword: string, limit = 6): OfficialDocHit[] {
  const kw = typeof keyword === 'string' ? keyword.trim() : '';
  if (!kw || limit <= 0) return [];
  return searchOfficialHybrid(kw, limit);
}

/** 汇总供 AI system prompt 使用的精简本地上下文摘要 */
export function getLocalContextDigest(): LocalContextDigest {
  const profile = getStudentProfile();
  const credit = getCreditSummary();
  const currentWeekNo = getCurrentWeekNo();
  const weekSessions = getWeekTimetable().filter((s) => isSessionInWeek(s.weeks, currentWeekNo));
  const exams = getExams();
  const notices = getNotices(2);

  const statTimeDisplay = credit.statTime.length >= 16 ? credit.statTime.slice(0, 16) : credit.statTime;
  const timetable =
    weekSessions.length > 0
      ? weekSessions
          .map(
            (s) =>
              `${s.weekdayText} ${s.periodText} ${s.name}（${s.room}${s.teacher ? `，${s.teacher}` : ''}）`,
          )
          .join('；')
      : `第 ${currentWeekNo} 周暂无排课`;

  return {
    profile,
    credit: {
      required: credit.required,
      earned: credit.earned,
      gapByModule: credit.gapByModule,
      netDiff: credit.netDiff,
      officialGpa: credit.officialGpa,
      statTime: credit.statTime,
      summaryText: `已获 ${credit.earned} / ${credit.required} 学分，模块缺口合计 ${credit.gapByModule} 学分，净差额 ${credit.netDiff} 学分，GPA ${credit.officialGpa}（截至 ${statTimeDisplay}）`,
    },
    timetable,
    nextExam: exams[0] ?? null,
    notices,
  };
}
