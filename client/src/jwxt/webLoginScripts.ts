/**
 * 教务内嵌登录 WebView 注入脚本与解析纯函数（T-028 / R-32、AC-32）。
 *
 * 安全边界：
 * - 填充脚本只写入 input 值并派发 input/change 事件，绝不触发登录按钮点击或表单提交。
 * - 凭证捕获脚本只在用户开启「记住密码」后注入登录页，读取账号/密码仅用于写入本机安全区。
 * - 只读抓取脚本只请求课表与考试安排查询接口（POST），不包含任何写操作。
 */
import { NJWXT_HOST } from './bridgeProtocol';

/** 课表只读查询接口（正方教务，gnmkdm=N253508 个人课表查询）。 */
export const READONLY_TIMETABLE_URL = '/jwglxt/kbcx/xskbcx_cxXsKb.html?gnmkdm=N253508';
/** 考试安排只读查询接口（西政正方教务实测，gnmkdm=N358105）。 */
export const READONLY_EXAM_URL = '/jwglxt/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105';
/** 个人成绩只读查询接口（正方教务，gnmkdm=N305005）。 */
export const READONLY_GRADES_URL = '/jwglxt/cjcx/cjcx_cxDgXscj.html?doType=query&gnmkdm=N305005';
/** 空教室只读查询接口（西政正方教务实测，gnmkdm=N2155）。 */
export const READONLY_EMPTY_ROOMS_INDEX_URL = '/jwglxt/cdjy/cdjy_cxKxcdlb.html?gnmkdm=N2155';
export const READONLY_EMPTY_ROOMS_URL = '/jwglxt/cdjy/cdjy_cxKxcdlb.html?doType=query&gnmkdm=N2155';
/** 教材费只读查询接口（西政正方教务实测，gnmkdm=N759025）。 */
export const READONLY_TEXTBOOK_FEE_URL = '/jwglxt/jcfycx/jcfycx_cxJcfycxIndex.html?doType=query&gnmkdm=N759025';
/** 统一身份认证平台（CAS）真实教务 SSO 入口（取自西政教务登录页 #jtLoginUrl，统一使用 HTTPS）。 */
export const CAS_LOGIN_URL = 'https://njwxt.swupl.edu.cn/sso/zllogin';
export const JWXT_REMEMBER_OPTIN_KEY = 'campus_jwxt_remember_optin';
export const JWXT_SNAPSHOT_KEY = 'campus_jwxt_snapshot';
export const JWXT_EXAM_SNAPSHOT_KEY = 'campus_jwxt_exam_snapshot';
export const JWXT_GRADES_SNAPSHOT_KEY = 'campus_jwxt_grades_snapshot';
export const JWXT_EMPTY_ROOMS_SNAPSHOT_KEY = 'campus_jwxt_empty_rooms_snapshot';
export const JWXT_EMPTY_ROOMS_META_KEY = 'campus_jwxt_empty_rooms_meta';
export const JWXT_NOTICES_SNAPSHOT_KEY = 'campus_jwxt_notices_snapshot';
export const JWXT_TEXTBOOK_FEE_SNAPSHOT_KEY = 'campus_jwxt_textbook_fee_snapshot';
export const JWXT_SYNC_DIFF_KEY = 'campus_jwxt_sync_diff';
export const JWXT_PERIOD_TIMES_KEY = 'campus_jwxt_period_times';

export interface PeriodTimeRange {
  start: string;
  end: string;
}

export type PeriodTimeMap = Record<number, PeriodTimeRange>;

function padTwoTime(value: number): string {
  return String(value).padStart(2, '0');
}

function normalizePeriodTimeRange(
  startRaw: unknown,
  endRaw: unknown,
): PeriodTimeRange | null {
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
    start: `${padTwoTime(startHour)}:${padTwoTime(startMinute)}`,
    end: `${padTwoTime(endHour)}:${padTwoTime(endMinute)}`,
  };
}

/**
 * 从课表页面文本中解析每节课的开始/结束时间。
 * 归一化全角冒号、剔除日期，并规避多节连排（如 1-2节 08:30-10:05）误匹配。
 */
export function parsePeriodTimesFromText(text: string): PeriodTimeMap {
  const result: PeriodTimeMap = {};
  if (typeof text !== 'string' || !text) return result;
  const normalized = text
    .replace(/：/g, ':')
    .replace(/\d{4}[-/年]\d{1,2}[-/月]\d{1,2}(?:日)?/g, ' ');
  const re =
    /(?:第\s*)?(\d{1,2})\s*(?:小?节|[\s()（）:：,，;；|·]{0,8})\s*(\d{1,2}:\d{2})\s*[-~–—至到]\s*(\d{1,2}:\d{2})(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    const period = Number(match[1]);
    if (!Number.isInteger(period) || period < 1 || period > 16) continue;
    const digitsIndex = match.index + match[0].indexOf(match[1]);
    const before = normalized.slice(0, digitsIndex);
    if (/\d\s*[-~–—至到]\s*$/.test(before)) continue;
    const range = normalizePeriodTimeRange(match[2], match[3]);
    if (!range) continue;
    result[period] = range;
  }
  return result;
}

/** 安全校验并归一化持久化/消息中的节次时间映射，非法输入返回 {}。 */
export function parsePeriodTimesPayload(raw: unknown): PeriodTimeMap {
  const result: PeriodTimeMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const source = raw as Record<string, unknown>;
  const keys = Object.keys(source);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!/^\d{1,2}$/.test(key)) continue;
    const period = Number(key);
    if (!Number.isInteger(period) || period < 1 || period > 16) continue;
    const value = source[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const rec = value as Record<string, unknown>;
    const range = normalizePeriodTimeRange(rec.start, rec.end);
    if (!range) continue;
    result[period] = range;
  }
  return result;
}

/** 若 URL 为校内 http://*.swupl.edu.cn 链接，自动升级为 https://，避免 Android 拦截明文 HTTP。 */
export function upgradeSwuplHttpsUrl(url: string): string {
  if (!url || !/^http:\/\//i.test(url)) return url;
  return isSwuplHost(url) ? url.replace(/^http:\/\//i, 'https://') : url;
}

/** 判断 URL 是否属于登录页或统一认证跳转页（回到此类页面时必须重置已登录状态）。 */
export function isLoginOrAuthUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  if (host === 'dc.swupl.edu.cn') return true;
  if (path.includes('login_slogin')) return true;
  if (path.includes('/sso/zllogin')) return true;
  if (path.includes('/cas/login')) return true;
  return false;
}

/** 同窗导航脚本：重写 window.open、剥离 target="_blank"，并把校内 http:// 链接升级为 https://。 */
export function buildSameWindowNavScript(): string {
  return `(function(){
  if(window.__campusSameWindowInstalled) return;
  window.__campusSameWindowInstalled = true;
  function upgradeSwupl(url){
    if(typeof url !== 'string') return url;
    if(!/^http:\\/\\//i.test(url)) return url;
    try {
      var u = new URL(url);
      var h = (u.hostname || '').toLowerCase();
      if(h === 'swupl.edu.cn' || h.endsWith('.swupl.edu.cn')){
        u.protocol = 'https:';
        return u.toString();
      }
    } catch(e) {}
    return url;
  }
  try {
    var origOpen = window.open;
    window.open = function(url){
      if(typeof url === 'string' && url.length > 0 && url !== 'about:blank'){
        window.location.href = upgradeSwupl(url);
        return window;
      }
      return origOpen ? origOpen.apply(window, arguments) : null;
    };
  } catch(e) {}
  document.addEventListener('click', function(ev){
    var target = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if(!target) return;
    var t = target.getAttribute('target');
    if(t === '_blank' || t === '_new'){
      target.removeAttribute('target');
    }
    var rawHref = target.getAttribute('href') || '';
    if(/^http:\\/\\//i.test(rawHref)){
      var upgraded = upgradeSwupl(rawHref);
      if(upgraded !== rawHref){
        target.setAttribute('href', upgraded);
      }
    }
  }, true);
})();
true;`;
}

/** 把字符串安全嵌入注入脚本（转义引号/换行/反斜杠及 HTML 敏感字符）。 */
export function toScriptStringLiteral(value: string): string {
  return JSON.stringify(String(value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function urlHostname(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isSwuplHost(url: string): boolean {
  const host = urlHostname(url);
  return host === 'swupl.edu.cn' || host.endsWith('.swupl.edu.cn');
}

/**
 * 判断是否已登录成功：必须是 njwxt 教务域，且已进入 /jwglxt 业务页/首页，
 * 仍在 login_slogin.html 或处于 CAS 域（dc.swupl.edu.cn）都不算成功。
 */
export function detectLoginSuccess(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.hostname.toLowerCase() !== NJWXT_HOST) return false;
  const path = parsed.pathname.toLowerCase();
  if (!path.includes('/jwglxt')) return false;
  if (path.includes('login_slogin')) return false;
  return path === '/jwglxt' || path === '/jwglxt/' || path.startsWith('/jwglxt/');
}

/**
 * 生成填充学号/密码的注入脚本：原生 value setter + input/change 事件，
 * 仅填入可见输入框，不触发任何提交或按钮点击动作。
 */
export function buildFillCredentialsScript(studentNo: string, password: string): string {
  const noLiteral = toScriptStringLiteral(studentNo);
  const pwLiteral = toScriptStringLiteral(password);
  return `(function(){
  var studentNo = ${noLiteral};
  var password = ${pwLiteral};
  function isVisible(el){
    if(!el) return false;
    var style = window.getComputedStyle(el);
    if(style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) return false;
    var rect = el.getBoundingClientRect();
    if(rect.width <= 0 || rect.height <= 0) return false;
    if(el.disabled || el.readOnly) return false;
    return true;
  }
  function setNativeValue(el, value){
    var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if(desc && desc.set){ desc.set.call(el, value); } else { el.value = value; }
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch(e) {}
    try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch(e) {}
  }
  var passwordEl = null;
  var pwList = document.querySelectorAll('input[type="password"]');
  for(var i = 0; i < pwList.length; i++){
    if(isVisible(pwList[i])){ passwordEl = pwList[i]; break; }
  }
  if(!passwordEl && pwList.length > 0){ passwordEl = pwList[pwList.length - 1]; }
  var accountEl = null;
  var preferred = ['#userName','#username','input[name="username"]','input[name="userName"]','input[name="studentno"]','input[name="studentNo"]','#studentno','#studentNo','input[name="account"]','#account'];
  for(var k = 0; k < preferred.length && !accountEl; k++){
    var candidates = document.querySelectorAll(preferred[k]);
    for(var j = 0; j < candidates.length; j++){
      var c = candidates[j];
      if(c.type !== 'password' && isVisible(c)){ accountEl = c; break; }
    }
  }
  if(!accountEl){
    var texts = document.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input:not([type])');
    for(var t = 0; t < texts.length; t++){
      if(isVisible(texts[t]) && texts[t].type !== 'password'){ accountEl = texts[t]; break; }
    }
  }
  if(accountEl && studentNo.length > 0){ setNativeValue(accountEl, studentNo); }
  if(passwordEl && password.length > 0){ setNativeValue(passwordEl, password); }
  window.__campusFillResult = { filledAccount: !!accountEl, filledPassword: !!passwordEl };
  return window.__campusFillResult;
})();
true;`;
}

/**
 * 生成凭证捕获脚本（仅当用户开启「记住密码」时注入登录页）：
 * 监听表单提交与登录按钮点击，在提交动作发生前把账号/密码 postMessage 给 RN 本机保存。
 */
export function buildCredentialCaptureScript(): string {
  return `(function(){
  if(window.__campusCredentialCaptureInstalled) return;
  window.__campusCredentialCaptureInstalled = true;
  var lastSent = '';
  function isVisible(el){
    if(!el) return false;
    var style = window.getComputedStyle(el);
    if(style.display === 'none' || style.visibility === 'hidden') return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  function readCredentials(){
    var pwdEl = null;
    var pwList = document.querySelectorAll('input[type="password"]');
    for(var i = 0; i < pwList.length; i++){
      if(isVisible(pwList[i])){ pwdEl = pwList[i]; break; }
    }
    if(!pwdEl && pwList.length > 0){ pwdEl = pwList[pwList.length - 1]; }
    var accEl = null;
    var preferred = ['#userName','#username','input[name="username"]','input[name="userName"]','input[name="studentno"]','input[name="studentNo"]','#studentno','#studentNo','input[name="account"]','#account'];
    for(var k = 0; k < preferred.length && !accEl; k++){
      var list = document.querySelectorAll(preferred[k]);
      for(var j = 0; j < list.length; j++){
        if(list[j].type !== 'password' && isVisible(list[j])){ accEl = list[j]; break; }
      }
    }
    if(!accEl){
      var texts = document.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input:not([type])');
      for(var t = 0; t < texts.length; t++){
        if(isVisible(texts[t])){ accEl = texts[t]; break; }
      }
    }
    var studentNo = accEl && typeof accEl.value === 'string' ? accEl.value.trim() : '';
    var password = pwdEl && typeof pwdEl.value === 'string' ? pwdEl.value : '';
    return { studentNo: studentNo, password: password };
  }
  function sendCredentials(){
    try {
      var cred = readCredentials();
      if(!cred.studentNo || !cred.password) return;
      var key = cred.studentNo + '\\n' + cred.password;
      if(key === lastSent) return;
      lastSent = key;
      if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_credentials', studentNo: cred.studentNo, password: cred.password }));
      }
    } catch(e) {}
  }
  function isLoginTrigger(target){
    if(!target || !target.closest) return false;
    var btn = target.closest('button, input[type="submit"], input[type="button"], a, [role="button"], .btn, .btn-login, #dl, #login');
    if(!btn) return false;
    if(btn.id === 'dl' || btn.id === 'login') return true;
    if(btn.tagName === 'BUTTON' || (btn.tagName === 'INPUT' && btn.type === 'submit')) return true;
    var text = (btn.textContent || btn.value || '').trim();
    return /登录|登 录|login/i.test(text);
  }
  document.addEventListener('submit', function(){ sendCredentials(); }, true);
  document.addEventListener('click', function(ev){
    if(isLoginTrigger(ev.target)){ sendCredentials(); }
  }, true);
})();
true;`;
}

export interface JwxtCourse {
  name: string;
  teacher: string;
  room: string;
  weeks: string;
  weekday: string;
  sections: string;
  campus: string;
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** 解析正方教务课表接口 JSON（kbList 数组），字段容错，解析失败返回 []。 */
export function parseKbResponse(jsonText: string): JwxtCourse[] {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (parsed as { kbList?: unknown }).kbList;
    if (!Array.isArray(list)) return [];
    const courses: JwxtCourse[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const name = asText(item.kcmc);
      if (!name) continue;
      courses.push({
        name,
        teacher: asText(item.xm) || asText(item.xmcdm),
        room: asText(item.cdmc),
        weeks: asText(item.zcd),
        weekday: asText(item.xqjmc) || asText(item.xqj) || asText(item.xq),
        sections: asText(item.jcs) || asText(item.jc),
        campus: asText(item.xqmc),
      });
    }
    return courses;
  } catch {
    return [];
  }
}

export interface JwxtGrade {
  course: string;
  grade: string;
  credit: string;
  gpa: string;
  term: string;
}

/** 解析正方成绩接口 JSON（items 数组），字段容错，解析失败返回 []。 */
function normalizeAcademicYear(raw: string): string {
  const cleaned = raw.trim().replace(/学年$/, '').trim();
  if (!cleaned) return '';
  const rangeMatch = cleaned.match(/^(\d{4})\s*[-–—~/]\s*(\d{4})$/);
  if (rangeMatch) {
    return `${rangeMatch[1]}-${rangeMatch[2]}`;
  }
  const singleMatch = cleaned.match(/^(\d{4})$/);
  if (singleMatch) {
    const startYear = Number(singleMatch[1]);
    return `${startYear}-${startYear + 1}`;
  }
  return '';
}

function normalizeSemesterNumber(raw: string, isZhengfangCode: boolean): string {
  const v = raw.trim();
  if (!v) return '';
  if (isZhengfangCode) {
    if (v === '3') return '1';
    if (v === '12') return '2';
    if (v === '16') return '3';
    return '';
  }
  if (/^(?:0?1|一|第?[1一]学期|秋季?(?:学期)?)$/.test(v)) return '1';
  if (/^(?:0?2|二|第?[2二]学期|春季?(?:学期)?)$/.test(v)) return '2';
  if (/^(?:0?3|三|第?[3三]学期|夏季?(?:学期)?|短学期|小学期)$/.test(v)) return '3';
  return '';
}

function isUsableGradeTerm(term: string | undefined): term is string {
  const trimmed = (term ?? '').trim();
  return trimmed.length > 0 && trimmed !== '未知学期';
}

function resolveGradeTerm(item: Record<string, unknown>): string {
  const directCandidates = [
    asText(item.zxjxjhh),
    asText(item.term),
    asText(item.xnxqh),
    asText(item.xnxq),
    asText(item.xnxqmc),
    asText(item.xnxqdm),
    asText(item.xnq),
  ];
  for (const candidate of directCandidates) {
    if (isUsableGradeTerm(candidate)) return candidate.trim();
  }

  const yearRaw =
    asText(item.xnmmc) ||
    asText(item.xnmc) ||
    asText(item.xn) ||
    asText(item.xnm);
  const year = normalizeAcademicYear(yearRaw);
  if (!year) return '';

  const sem =
    normalizeSemesterNumber(asText(item.xqmmc), false) ||
    normalizeSemesterNumber(asText(item.xqmc), false) ||
    normalizeSemesterNumber(asText(item.xq), false) ||
    normalizeSemesterNumber(asText(item.xqm), true);
  return sem ? `${year}-${sem}` : '';
}

function normalizeCourseKey(course: string): string {
  return course.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface GradeTermBackfillResult {
  grades: JwxtGrade[];
  preservedCount: number;
  unresolvedCount: number;
}

export function backfillMissingGradeTerms(
  nextGrades: readonly JwxtGrade[],
  prevGrades: ReadonlyArray<{ course: string; grade?: string; term?: string }>,
): GradeTermBackfillResult {
  const byCourseGrade = new Map<string, string>();
  const byCourse = new Map<string, string>();

  for (const prev of prevGrades) {
    const courseKey = normalizeCourseKey(prev.course || '');
    if (!courseKey || !isUsableGradeTerm(prev.term)) continue;
    const term = prev.term.trim();
    if (!byCourse.has(courseKey)) {
      byCourse.set(courseKey, term);
    }
    const gradeKey = (prev.grade ?? '').trim();
    if (gradeKey) {
      const compositeKey = `${courseKey}\u0000${gradeKey}`;
      if (!byCourseGrade.has(compositeKey)) {
        byCourseGrade.set(compositeKey, term);
      }
    }
  }

  let preservedCount = 0;
  let unresolvedCount = 0;

  const grades = nextGrades.map((item) => {
    if (isUsableGradeTerm(item.term)) {
      return { ...item, term: item.term.trim() };
    }
    const courseKey = normalizeCourseKey(item.course || '');
    const gradeKey = (item.grade ?? '').trim();
    const matchedTerm =
      (gradeKey ? byCourseGrade.get(`${courseKey}\u0000${gradeKey}`) : undefined) ??
      byCourse.get(courseKey);
    if (matchedTerm) {
      preservedCount += 1;
      return { ...item, term: matchedTerm };
    }
    unresolvedCount += 1;
    return { ...item, term: '' };
  });

  return { grades, preservedCount, unresolvedCount };
}

export function parseGradesResponse(jsonText: string): JwxtGrade[] {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (parsed as { items?: unknown }).items;
    if (!Array.isArray(list)) return [];
    const grades: JwxtGrade[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const course = asText(item.kcmc) || asText(item.courseName);
      if (!course) continue;
      grades.push({
        course,
        grade: asText(item.cj) || asText(item.grade),
        credit: asText(item.xf) || asText(item.credit),
        gpa: asText(item.jd) || asText(item.gpa),
        term: resolveGradeTerm(item),
      });
    }
    return grades;
  } catch {
    return [];
  }
}

export interface JwxtEmptyRoomRaw {
  roomNo: string;
  campus: string;
  building: string;
}

/** 解析正方空教室查询 JSON（items 数组），绝不虚构房号，失败返回 []。 */
export function parseEmptyRoomsResponse(jsonText: string): JwxtEmptyRoomRaw[] {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return [];
    const list = (parsed as { items?: unknown }).items;
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const rooms: JwxtEmptyRoomRaw[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const roomNo = asText(item.cdmc) || asText(item.cdbh) || asText(item.roomNo);
      if (!roomNo || seen.has(roomNo)) continue;
      seen.add(roomNo);
      rooms.push({
        roomNo,
        campus: asText(item.xqmc) || asText(item.campus),
        building: asText(item.jxlmc) || asText(item.building),
      });
    }
    return rooms;
  } catch {
    return [];
  }
}

/** 生成已登录页面 DOM 真登录探针脚本：存在可见密码框、#dl 提交按钮或登录 URL 时判定为未登录。 */
export function buildLoggedInDomProbeScript(pageKey: string): string {
  const keyLiteral = toScriptStringLiteral(pageKey);
  return `(function(){
  try {
    function isVisible(el){
      if(!el) return false;
      var style = window.getComputedStyle(el);
      if(style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) return false;
      var rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }
    var href = String(window.location && window.location.href ? window.location.href : '');
    var lower = href.toLowerCase();
    var hasLoginUrl = lower.indexOf('login_slogin') !== -1 || lower.indexOf('/sso/zllogin') !== -1 || lower.indexOf('/cas/login') !== -1 || lower.indexOf('dc.swupl.edu.cn') !== -1;
    var hasPw = false;
    var pwList = document.querySelectorAll('input[type="password"]');
    for(var i = 0; i < pwList.length; i++){
      if(isVisible(pwList[i])){ hasPw = true; break; }
    }
    var dlBtn = document.querySelector('#dl');
    var hasDl = !!(dlBtn && isVisible(dlBtn));
    var isLoggedIn = !hasLoginUrl && !hasPw && !hasDl;
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'jwxt_session_verified',
        pageKey: ${keyLiteral},
        isLoggedIn: isLoggedIn,
        url: href
      }));
    }
  } catch(e) {}
})();
true;`;
}

/**
 * 生成只读空教室批量同步脚本（v2.5.1 实测修复）：
 * 1) 先只读拉取真实页 `/jwglxt/cdjy/cdjy_cxKxcdlb.html?gnmkdm=N2155` 提取隐藏 `<input>` xnm/xqm（兜底 dm_cx）与全部校区 xqh_id；
 * 2) 按当前周次位掩码 zcd=2^(weekNo-1)、周一至周日（1..7）与 5 个常用大节（1-2/3-4/5-6/7-8/9-10）并发池 3 查询；
 * 3) 透传座位数（zws）、教室类型（cdlbmc）、楼层（lch），统一通过 jwxt_empty_rooms_batch 回传（注意勿使用 .filter）。
 */
export function buildReadonlyEmptyRoomsFetchScript(weekday: number, weekNo = 1): string {
  const indexUrlLiteral = toScriptStringLiteral(READONLY_EMPTY_ROOMS_INDEX_URL);
  const queryUrlLiteral = toScriptStringLiteral(READONLY_EMPTY_ROOMS_URL);
  const altQueryUrlLiteral = toScriptStringLiteral('/jwglxt/cdjy/cdjy_cxKxcdlb.html?doType=query&gnmkdm=N215505');
  const safeWeek = Math.max(1, Math.min(26, Math.round(weekNo || 1)));
  const safeDay = weekday >= 1 && weekday <= 7 ? Math.round(weekday) : ((new Date().getDay() + 6) % 7) + 1;
  const tomorrow = (safeDay % 7) + 1;
  const orderedDays: number[] = [safeDay, tomorrow];
  for (let d = 1; d <= 7; d += 1) {
    if (!orderedDays.includes(d)) orderedDays.push(d);
  }
  const zcd = Math.pow(2, safeWeek - 1);
  return `(function(){
  var indexUrl = ${indexUrlLiteral};
  var queryUrl = ${queryUrlLiteral};
  var altQueryUrl = ${altQueryUrlLiteral};
  var days = ${JSON.stringify(orderedDays)};
  var todayDay = ${safeDay};
  var slots = [
    { start: 1, end: 2, mask: 3 },
    { start: 3, end: 4, mask: 12 },
    { start: 5, end: 6, mask: 48 },
    { start: 7, end: 8, mask: 192 },
    { start: 9, end: 10, mask: 768 }
  ];
  function post(payload){
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }
  function extractInputVal(html, idName){
    var re1 = new RegExp('<input[^>]*(?:id|name)=["\\']' + idName + '["\\'][^>]*value=["\\']([^"\\']*)["\\'][^>]*>', 'i');
    var m1 = re1.exec(html);
    if(m1 && m1[1]) return m1[1].trim();
    var re2 = new RegExp('<input[^>]*value=["\\']([^"\\']*)["\\'][^>]*(?:id|name)=["\\']' + idName + '["\\'][^>]*>', 'i');
    var m2 = re2.exec(html);
    return m2 && m2[1] ? m2[1].trim() : '';
  }
  function extractSelectBody(html, idName){
    var re = new RegExp('<select[^>]*(?:id|name)=["\\']' + idName + '["\\'][^>]*>([\\\\s\\\\S]*?)<\\\\/select>', 'i');
    var m = re.exec(html);
    return m ? m[1] : '';
  }
  function extractSelectVal(html, idName){
    var body = extractSelectBody(html, idName);
    if(!body) return '';
    var sel = /<option[^>]*selected[^>]*value=["']([^"']*)["']/i.exec(body);
    if(sel && sel[1]) return sel[1];
    var sel2 = /<option[^>]*value=["']([^"']+)["'][^>]*selected/i.exec(body);
    if(sel2 && sel2[1]) return sel2[1];
    var first = /<option[^>]*value=["']([^"']+)["']/i.exec(body);
    return first && first[1] ? first[1] : '';
  }
  function extractAllSelectVals(html, idName){
    var body = extractSelectBody(html, idName);
    if(!body) return [];
    var vals = [];
    var seen = {};
    var re = /<option[^>]*value=["']([^"']+)["'][^>]*>/gi;
    var m;
    while((m = re.exec(body)) !== null){
      var v = (m[1] || '').trim();
      if(!v || v === '0' || /^--/.test(v) || seen[v]) continue;
      seen[v] = true;
      vals.push(v);
    }
    return vals;
  }
  function fallbackTerm(){
    var d = new Date();
    var y = d.getFullYear();
    var m = d.getMonth() + 1;
    if(m >= 9) return { xnm: String(y), xqm: '3' };
    if(m === 1) return { xnm: String(y - 1), xqm: '3' };
    return { xnm: String(y - 1), xqm: '12' };
  }
  function queryOne(url, xqh, xnm, xqm, jyfs, zcdVal, day, slot){
    var body = 'fwzt=cx&xqh_id=' + encodeURIComponent(xqh)
      + '&xnm=' + encodeURIComponent(xnm)
      + '&xqm=' + encodeURIComponent(xqm)
      + '&cdlb_id=&cdejlb_id=&qszws=&jszws=&cdmc=&lh=&jyfs=' + encodeURIComponent(jyfs) + '&cdjylx='
      + '&zcd=' + encodeURIComponent(String(zcdVal)) + '&xqj=' + day + '&jcd=' + slot.mask
      + '&_search=false&nd=' + Date.now()
      + '&queryModel.showCount=500&queryModel.currentPage=1'
      + '&queryModel.sortName=cdbh&queryModel.sortOrder=asc&time=0';
    return fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: body
    }).then(function(res){
      if(!res.ok){
        return { ok: false, items: [], err: '空教室接口 HTTP ' + res.status };
      }
      return res.text().then(function(txt){
        try {
          var obj = JSON.parse(txt);
          var items = (obj && Array.isArray(obj.items))
            ? obj.items
            : (obj && Array.isArray(obj.rows))
              ? obj.rows
              : (obj && Array.isArray(obj.data))
                ? obj.data
                : [];
          return { ok: true, items: items, err: '' };
        } catch(e) {
          return { ok: false, items: [], err: '空教室返回非 JSON（可能需要重新登录）' };
        }
      });
    }).catch(function(err){
      return { ok: false, items: [], err: '空教室网络异常：' + String(err && err.message ? err.message : err).slice(0, 40) };
    });
  }
  function mapItems(items, day, slot){
    var out = [];
    for(var i = 0; i < items.length; i++){
      var it = items[i] || {};
      var roomNo = String(it.cdmc || it.cdbh || it.roomNo || '').trim();
      if(!roomNo) continue;
      var zwsNum = Number(it.zws || 0);
      out.push({
        roomNo: roomNo,
        campus: String(it.xqmc || '').trim(),
        building: String(it.jxlmc || it.lh || it.building || '').trim(),
        weekday: day,
        periodStart: slot.start,
        periodEnd: slot.end,
        seats: isFinite(zwsNum) && zwsNum > 0 ? Math.round(zwsNum) : 0,
        roomType: String(it.cdlbmc || '').trim(),
        floor: String(it.lch || '').trim()
      });
    }
    return out;
  }
  fetch(indexUrl, { method: 'GET', credentials: 'include' })
    .then(function(r){ return r.ok ? r.text() : ''; })
    .catch(function(){ return ''; })
    .then(function(html){
      var fb = fallbackTerm();
      var dmCx = html ? extractSelectVal(html, 'dm_cx') : '';
      var dmParts = dmCx && dmCx.indexOf('-') !== -1 ? dmCx.split('-') : [];
      var xnm = (html && extractInputVal(html, 'xnm'))
        || (dmParts[0] ? dmParts[0].trim() : '')
        || (html && extractSelectVal(html, 'xnm'))
        || fb.xnm;
      var xqm = (html && extractInputVal(html, 'xqm'))
        || (dmParts[1] ? dmParts[1].trim() : '')
        || (html && extractSelectVal(html, 'xqm'))
        || fb.xqm;
      var xqhList = html ? extractAllSelectVals(html, 'xqh_id') : [];
      if(xqhList.length === 0){
        var one = html ? extractSelectVal(html, 'xqh_id') : '';
        xqhList = one ? [one] : ['2', '1'];
      }
      var probeCandidates = [
        { url: queryUrl, xqhList: xqhList, jyfs: '0', zcdVal: ${zcd}, slot: slots[0] },
        { url: queryUrl, xqhList: [''], jyfs: '0', zcdVal: ${zcd}, slot: slots[0] },
        { url: queryUrl, xqhList: [''], jyfs: '', zcdVal: ${zcd}, slot: slots[0] },
        { url: altQueryUrl, xqhList: [''], jyfs: '0', zcdVal: ${zcd}, slot: slots[0] },
        { url: queryUrl, xqhList: [''], jyfs: '0', zcdVal: ${zcd}, slot: slots[2] },
        { url: queryUrl, xqhList: [''], jyfs: '', zcdVal: 1, slot: slots[0] }
      ];
      var errors = [];
      function runProbe(idx){
        if(idx >= probeCandidates.length){
          post({
            type: 'jwxt_empty_rooms_batch',
            partial: false,
            rooms: [],
            campuses: xqhList,
            xnm: xnm,
            xqm: xqm,
            zcd: ${zcd},
            error: errors[0] || ('第 ${safeWeek} 周未返回空教室（' + xnm + '-' + xqm + '）')
          });
          return;
        }
        var c = probeCandidates[idx];
        queryOne(c.url, c.xqhList[0] || '', xnm, xqm, c.jyfs, c.zcdVal, todayDay, c.slot).then(function(r){
          if(r.err) errors.push(r.err);
          if(r.ok && r.items.length > 0){
            startFullFetch(c.url, c.xqhList, c.jyfs, c.zcdVal, mapItems(r.items, todayDay, c.slot), c.slot);
          } else {
            runProbe(idx + 1);
          }
        });
      }
      function startFullFetch(activeUrl, activeXqhList, activeJyfs, activeZcd, seedRooms, seedSlot){
        var allRooms = seedRooms.slice();
        var tasks = [];
        var todayTaskCount = 0;
        for(var di = 0; di < days.length; di++){
          for(var ci = 0; ci < activeXqhList.length; ci++){
            for(var si = 0; si < slots.length; si++){
              if(days[di] === todayDay && ci === 0 && slots[si].mask === seedSlot.mask) continue;
              if(days[di] === todayDay) todayTaskCount += 1;
              tasks.push({ xqh: activeXqhList[ci], day: days[di], slot: slots[si] });
            }
          }
        }
        if(allRooms.length > 0){
          post({
            type: 'jwxt_empty_rooms_batch',
            partial: tasks.length > 0,
            rooms: allRooms.slice(),
            campuses: activeXqhList,
            xnm: xnm,
            xqm: xqm,
            zcd: activeZcd,
            error: ''
          });
        }
        if(tasks.length === 0) return;
        var nextIdx = 0;
        var active = 0;
        var completedToday = 0;
        var postedTodayFull = false;
        var finished = false;
        var concurrency = 3;
        var startedAt = Date.now();
        var softDeadlineMs = 14000;
        function finish(){
          if(finished) return;
          finished = true;
          post({
            type: 'jwxt_empty_rooms_batch',
            partial: false,
            rooms: allRooms,
            campuses: activeXqhList,
            xnm: xnm,
            xqm: xqm,
            zcd: activeZcd,
            error: allRooms.length === 0 ? (errors[0] || '第 ${safeWeek} 周未返回空教室') : ''
          });
        }
        var deadlineTimer = setTimeout(function(){
          if(!finished && allRooms.length > 0){
            finish();
          }
        }, softDeadlineMs);
        function runWorker(){
          if(finished) return;
          if(nextIdx >= tasks.length || (Date.now() - startedAt > softDeadlineMs && allRooms.length > 0)){
            if(active === 0){
              clearTimeout(deadlineTimer);
              finish();
            }
            return;
          }
          var t = tasks[nextIdx++];
          active += 1;
          queryOne(activeUrl, t.xqh, xnm, xqm, activeJyfs, activeZcd, t.day, t.slot).then(function(r){
            if(r.err) errors.push(r.err);
            if(r.ok && r.items.length > 0){
              var mapped = mapItems(r.items, t.day, t.slot);
              for(var i = 0; i < mapped.length; i++){ allRooms.push(mapped[i]); }
            }
          }).then(function(){
            active -= 1;
            if(t.day === todayDay){
              completedToday += 1;
              if(!postedTodayFull && completedToday >= todayTaskCount && !finished && allRooms.length > 0){
                postedTodayFull = true;
                post({
                  type: 'jwxt_empty_rooms_batch',
                  partial: true,
                  rooms: allRooms.slice(),
                  campuses: activeXqhList,
                  xnm: xnm,
                  xqm: xqm,
                  zcd: activeZcd,
                  error: ''
                });
              }
            }
            if(!finished){
              setTimeout(runWorker, 80);
            }
          });
        }
        var initial = Math.min(concurrency, tasks.length);
        for(var w = 0; w < initial; w++){
          setTimeout(runWorker, w * 80);
        }
      }
      runProbe(0);
    });
})();
true;`;
}

export interface JwxtTextbookFeeSummary {
  prepaid: string;
  currentFee: string;
  balance: string;
  settled: string;
}

/** 解析西政正方教务教材费查询 JSON（N759025），无有效数据时返回 null。 */
export function parseTextbookFeeResponse(jsonText: string): JwxtTextbookFeeSummary | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as { items?: unknown; rows?: unknown };
    const list = Array.isArray(obj.items)
      ? obj.items
      : Array.isArray(obj.rows)
        ? obj.rows
        : [];
    if (list.length === 0) return null;
    const item = list[0];
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    const prepaid = asText(rec.lnyjfy);
    const currentFee = asText(rec.bqjcf);
    const balance = asText(rec.dqye);
    const settled = asText(rec.lnjsje);
    if (!prepaid && !currentFee && !balance && !settled) return null;
    return { prepaid, currentFee, balance, settled };
  } catch {
    return null;
  }
}

/** 生成只读教材费抓取脚本（N759025，静默尽力而为，不阻断主同步）。 */
export function buildReadonlyTextbookFeeFetchScript(): string {
  const urlLiteral = toScriptStringLiteral(READONLY_TEXTBOOK_FEE_URL);
  return `(function(){
  try {
    fetch(${urlLiteral}, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: '_search=false&queryModel.showCount=20&queryModel.currentPage=1'
    }).then(function(r){ return r.ok ? r.text() : ''; })
      .then(function(txt){
        if(!txt || txt.charAt(0) !== '{') return;
        try {
          var obj = JSON.parse(txt);
          var list = (obj && Array.isArray(obj.items)) ? obj.items : ((obj && Array.isArray(obj.rows)) ? obj.rows : []);
          if(list.length > 0 && window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_textbook_fee_raw', text: txt }));
          }
        } catch(e) {}
      }).catch(function(){});
  } catch(e) {}
})();
true;`;
}

/**
 * 只读抓取教务首页通知公告与常用模板链接（v2.5.1 实测修复）：
 * - 直接从已登录首页 DOM 提取 a[href*="xwck_ckXw.html"] 链接；
 * - 补充只读 GET /jwglxt/xtgl/xwck_cxMoreXwList.html 与 /jwglxt/xtgl/xwck_cxMoreWjList.html；
 * - 禁用 Array.prototype.filter（规避西政 jquery.extends.contact-min.js 覆盖冲突），全部用 for 循环。
 */
export function buildReadonlyNoticesFetchScript(): string {
  return `(function(){
  try {
    var origin = (window.location && window.location.origin) ? window.location.origin : 'https://njwxt.swupl.edu.cn';
    if(origin.indexOf('http://') === 0 && origin.indexOf('swupl.edu.cn') !== -1){
      origin = 'https://' + origin.slice(7);
    }
    var merged = [];
    var seen = {};
    function normalizeUrl(rawHref){
      var h = String(rawHref || '').trim();
      if(!h) return '';
      if(h.indexOf('http://') === 0){
        if(h.indexOf('swupl.edu.cn') !== -1) h = 'https://' + h.slice(7);
      } else if(h.indexOf('https://') !== 0){
        if(h.charAt(0) !== '/') h = '/jwglxt/xtgl/' + h;
        h = origin + h;
      }
      return h.replace(/&amp;/g, '&');
    }
    function classify(title, fallbackCat){
      if(/(模板|任务书|格式规范|开题|审批表|下载|表格|样表)/.test(title)) return '常用模板';
      return fallbackCat || '教务通知';
    }
    function stripTags(s){
      return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\\s+/g, ' ').trim();
    }
    function extractDate(s){
      var m = /\\b(20\\d{2}[-\\/.]\\d{1,2}[-\\/.]\\d{1,2})\\b/.exec(String(s || ''));
      return m ? m[1].replace(/[\\/.]/g, '-') : '';
    }
    function pushItem(title, rawHref, published, category){
      var t = stripTags(title);
      var u = normalizeUrl(rawHref);
      if(!t || t.length < 2 || !u || merged.length >= 20) return;
      var key = t + '|' + u;
      if(seen[key] || seen[t]) return;
      seen[key] = true;
      seen[t] = true;
      var cat = classify(t, category);
      merged.push({
        id: 'jwxt-link-' + (merged.length + 1),
        title: t,
        source: cat === '常用模板' ? '教务文档' : '教务处',
        published: published || '',
        summary: t,
        content: t,
        url: u,
        category: cat
      });
    }
    var links = document.querySelectorAll('a[href*="xwck_ckXw.html"]');
    for(var i = 0; i < links.length; i++){
      var a = links[i];
      var title = (a.getAttribute('title') || a.textContent || '').trim();
      var href = a.getAttribute('href') || '';
      var parentText = a.parentElement && a.parentElement.parentElement ? (a.parentElement.parentElement.textContent || '') : (a.parentElement ? (a.parentElement.textContent || '') : '');
      var pub = extractDate(parentText);
      pushItem(title, href, pub, '教务通知');
    }
    function parseMoreHtml(html, defaultCat){
      if(!html) return;
      var re = /<a[^>]*href=["']([^"']*xwck_ckXw\\.html[^"']*)["'][^>]*>([\\s\\S]*?)<\\/a>/gi;
      var m;
      while((m = re.exec(html)) !== null){
        var href = m[1] || '';
        var inner = m[2] || '';
        var after = html.slice(m.index, Math.min(html.length, m.index + 260));
        var pub = extractDate(after);
        pushItem(inner, href, pub, defaultCat);
      }
    }
    function sendResult(){
      if(merged.length > 0 && window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'jwxt_notices_raw',
          text: JSON.stringify({ items: merged })
        }));
      }
    }
    var p1 = fetch('/jwglxt/xtgl/xwck_cxMoreXwList.html', { method: 'GET', credentials: 'include' })
      .then(function(r){ return r.ok ? r.text() : ''; })
      .then(function(html){ parseMoreHtml(html, '教务通知'); })
      .catch(function(){});
    var p2 = fetch('/jwglxt/xtgl/xwck_cxMoreWjList.html', { method: 'GET', credentials: 'include' })
      .then(function(r){ return r.ok ? r.text() : ''; })
      .then(function(html){ parseMoreHtml(html, '常用模板'); })
      .catch(function(){});
    Promise.all([p1, p2]).then(sendResult, sendResult);
  } catch(e) {}
})();
true;`;
}

/**
 * 解析正方教务考试安排接口 JSON，兼容常见字段 kcmc/kcname、kssj/ksrq/ksTime、cdmc/ksdd。
 * 解析失败返回 []，绝不虚构内容。
 */
export function parseExamResponse(
  jsonText: string
): Array<{ courseName: string; timeText: string; room: string; examKind?: string; campus?: string }> {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    let list: unknown = null;
    if (Array.isArray(parsed)) {
      list = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.items)) list = obj.items;
      else if (Array.isArray(obj.ksapList)) list = obj.ksapList;
      else if (Array.isArray(obj.examList)) list = obj.examList;
      else if (Array.isArray(obj.rows)) list = obj.rows;
      else if (Array.isArray(obj.data)) list = obj.data;
    }
    if (!Array.isArray(list)) return [];
    const hasDate = (s: string) =>
      /^\d{4}-\d{1,2}-\d{1,2}/.test(s) || /^\d{1,2}月\d{1,2}日/.test(s);
    const exams: Array<{ courseName: string; timeText: string; room: string; examKind?: string; campus?: string }> = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const courseName = asText(item.kcmc) || asText(item.kcname);
      if (!courseName) continue;
      const kssj = asText(item.kssj);
      const ksrq = asText(item.ksrq);
      const ksTime = asText(item.ksTime);
      let timeText = '';
      if (kssj && ksrq && !kssj.includes(ksrq) && hasDate(ksrq) && !hasDate(kssj)) {
        timeText = `${ksrq} ${kssj}`;
      } else {
        timeText = kssj || ksrq || ksTime;
      }
      const campus = asText(item.cdxqmc) || asText(item.xqmc);
      const room = asText(item.cdmc) || asText(item.jxdd) || asText(item.ksdd) || campus;
      const examKind = asText(item.ksmc);
      const entry: { courseName: string; timeText: string; room: string; examKind?: string; campus?: string } = {
        courseName,
        timeText,
        room,
      };
      if (examKind) entry.examKind = examKind;
      if (campus) entry.campus = campus;
      exams.push(entry);
    }
    return exams;
  } catch {
    return [];
  }
}

/**
 * 生成已登录页面的只读课表抓取脚本：
 * 仅 POST 个人课表查询接口，把原始响应文本 postMessage 给 RN 解析，不含任何写操作。
 */
export function buildReadonlyFetchScript(): string {
  const urlLiteral = toScriptStringLiteral(READONLY_TIMETABLE_URL);
  return `(function(){
  try {
    function pad2Time(n){ return n < 10 ? '0' + n : String(n); }
    function addPeriodTimesFromText(rawText, out){
      if(!rawText) return;
      var normalized = String(rawText)
        .replace(/：/g, ':')
        .replace(/\\d{4}[-/年]\\d{1,2}[-/月]\\d{1,2}(?:日)?/g, ' ');
      var re = /(?:第\\s*)?(\\d{1,2})\\s*(?:小?节|[\\s()（）:：,，;；|·]{0,8})\\s*(\\d{1,2}:\\d{2})\\s*[-~–—至到]\\s*(\\d{1,2}:\\d{2})(?!\\d)/g;
      var m;
      while((m = re.exec(normalized)) !== null){
        var period = Number(m[1]);
        if(!isFinite(period) || Math.floor(period) !== period || period < 1 || period > 16) continue;
        var digitsAt = m.index + m[0].indexOf(m[1]);
        var before = normalized.slice(0, digitsAt);
        if(/\\d\\s*[-~–—至到]\\s*$/.test(before)) continue;
        var startMatch = /^(\\d{1,2}):(\\d{2})$/.exec(m[2]);
        var endMatch = /^(\\d{1,2}):(\\d{2})$/.exec(m[3]);
        if(!startMatch || !endMatch) continue;
        var sh = Number(startMatch[1]);
        var smin = Number(startMatch[2]);
        var eh = Number(endMatch[1]);
        var emin = Number(endMatch[2]);
        if(sh < 0 || sh > 23 || smin < 0 || smin > 59 || eh < 0 || eh > 23 || emin < 0 || emin > 59) continue;
        if(sh * 60 + smin >= eh * 60 + emin) continue;
        if(out[period]) continue;
        out[period] = {
          start: pad2Time(sh) + ':' + pad2Time(smin),
          end: pad2Time(eh) + ':' + pad2Time(emin)
        };
      }
    }
    function extractPeriodTimesFromDom(){
      var out = {};
      try {
        var selectors = ['.jc, td.jc, th.jc, [class*="jc"]', 'table tr, footer, .note, .tips, .bz, p, div'];
        for(var si = 0; si < selectors.length; si++){
          var nodes = document.querySelectorAll(selectors[si]);
          for(var i = 0; i < nodes.length; i++){
            var node = nodes[i];
            var raw = node && typeof node.textContent === 'string' ? node.textContent : '';
            var compact = raw.replace(/\\s+/g, ' ').trim();
            if(!compact) continue;
            if(compact.indexOf(':') === -1 && compact.indexOf('：') === -1) continue;
            addPeriodTimesFromText(compact, out);
          }
        }
      } catch(e) {}
      return out;
    }
    fetch(${urlLiteral}, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: 'xnm=&xqm='
    }).then(function(res){
      return res.text().then(function(text){
        if(!res.ok){
          if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', message: 'HTTP ' + res.status }));
          }
          return;
        }
        var periodTimes = {};
        try { periodTimes = extractPeriodTimesFromDom(); } catch(e) { periodTimes = {}; }
        if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_timetable_raw', text: text, periodTimes: periodTimes }));
        }
      });
    }).catch(function(err){
      if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', message: String(err && err.message ? err.message : err) }));
      }
    });
  } catch(err) {
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', message: String(err && err.message ? err.message : err) }));
    }
  }
})();
true;`;
}

/**
 * 生成无感重登脚本（v1.8.0 用户拍板）：
 * - 先检测页面是否存在可见验证码输入框、验证码图片、滑块容器或短信验证控件；
 * - 若检测到验证码/滑块：只填账密，绝不点击登录按钮，立即上报 jwxt_challenge_detected 交本人手动完成；
 * - 若无验证码/滑块：填入账密后自动触发登录按钮点击，上报 jwxt_auto_login_submitted。
 */
export function buildSeamlessAutoLoginScript(studentNo: string, password: string): string {
  const noLiteral = toScriptStringLiteral(studentNo);
  const pwLiteral = toScriptStringLiteral(password);
  return `(function(){
  var studentNo = ${noLiteral};
  var password = ${pwLiteral};
  function isVisible(el){
    if(!el) return false;
    var style = window.getComputedStyle(el);
    if(style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && !el.disabled && !el.readOnly;
  }
  function setNativeValue(el, value){
    var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if(desc && desc.set){ desc.set.call(el, value); } else { el.value = value; }
    try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch(e) {}
    try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch(e) {}
  }
  function hasChallenge(){
    var selectors = [
      '#yzm', 'input[name*="yzm" i]', 'input[id*="yzm" i]',
      'input[name*="captcha" i]', 'input[id*="captcha" i]',
      'img[id*="yzm" i]', 'img[src*="captcha" i]', 'img[src*="kaptcha" i]',
      '.nc-container', '.geetest_holder', '.geetest_widget',
      '.captcha-box', '#sliderCaptcha', '[class*="slider-verify" i]',
      'input[name*="sms" i]', 'input[placeholder*="验证码"]'
    ];
    for(var i = 0; i < selectors.length; i++){
      var list = document.querySelectorAll(selectors[i]);
      for(var j = 0; j < list.length; j++){
        if(isVisible(list[j])) return true;
      }
    }
    return false;
  }
  var passwordEl = null;
  var pwList = document.querySelectorAll('input[type="password"]');
  for(var i = 0; i < pwList.length; i++){
    if(isVisible(pwList[i])){ passwordEl = pwList[i]; break; }
  }
  if(!passwordEl){ return { status: 'no_password_field' }; }
  var accountEl = null;
  var preferred = ['#userName','#username','input[name="username"]','input[name="userName"]','input[name="studentno"]','input[name="studentNo"]','#studentno','#studentNo','input[name="account"]','#account'];
  for(var k = 0; k < preferred.length && !accountEl; k++){
    var candidates = document.querySelectorAll(preferred[k]);
    for(var j = 0; j < candidates.length; j++){
      if(candidates[j].type !== 'password' && isVisible(candidates[j])){ accountEl = candidates[j]; break; }
    }
  }
  if(!accountEl){
    var texts = document.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input:not([type])');
    for(var t = 0; t < texts.length; t++){
      if(isVisible(texts[t]) && texts[t].type !== 'password'){ accountEl = texts[t]; break; }
    }
  }
  if(accountEl && studentNo.length > 0){ setNativeValue(accountEl, studentNo); }
  if(passwordEl && password.length > 0){ setNativeValue(passwordEl, password); }
  if(hasChallenge()){
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_challenge_detected' }));
    }
    window.__campusAutoLoginResult = { status: 'challenge_detected', submitted: false };
    return window.__campusAutoLoginResult;
  }
  var btn = document.querySelector('#dl, #login, button[type="submit"], input[type="submit"], .btn-login');
  if(!btn){
    var allBtns = document.querySelectorAll('button, input[type="button"], a[role="button"]');
    for(var b = 0; b < allBtns.length; b++){
      var txt = (allBtns[b].textContent || allBtns[b].value || '').trim();
      if(/登录|登 录|login/i.test(txt) && isVisible(allBtns[b])){ btn = allBtns[b]; break; }
    }
  }
  if(btn && typeof btn.click === 'function'){
    btn.click();
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_auto_login_submitted' }));
    }
    window.__campusAutoLoginResult = { status: 'submitted', submitted: true };
    return window.__campusAutoLoginResult;
  }
  window.__campusAutoLoginResult = { status: 'no_button', submitted: false };
  return window.__campusAutoLoginResult;
})();
true;`;
}

/**
 * 生成已登录页面的只读成绩抓取脚本：
 * 仅 POST 个人成绩查询接口，把原始响应文本 postMessage 给 RN 解析，不含任何写操作。
 */
export function buildReadonlyGradesFetchScript(): string {
  const urlLiteral = toScriptStringLiteral(READONLY_GRADES_URL);
  return `(function(){
  try {
    fetch(${urlLiteral}, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: 'xnm=&xqm=&_search=false&queryModel.showCount=100&queryModel.currentPage=1'
    }).then(function(res){
      return res.text().then(function(text){
        if(!res.ok){
          if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', source: 'grades', message: 'HTTP ' + res.status }));
          }
          return;
        }
        if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_grades_raw', text: text }));
        }
      });
    }).catch(function(err){
      if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', source: 'grades', message: String(err && err.message ? err.message : err) }));
      }
    });
  } catch(err) {
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', source: 'grades', message: String(err && err.message ? err.message : err) }));
    }
  }
})();
true;`;
}
/**
 * 生成已登录页面的只读考试安排抓取脚本：
 * 仅 POST 考试安排查询接口，把原始响应文本 postMessage 给 RN 解析，不含任何写操作。
 */
export function buildReadonlyExamFetchScript(): string {
  const urlLiteral = toScriptStringLiteral(READONLY_EXAM_URL);
  return `(function(){
  try {
    fetch(${urlLiteral}, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: 'xnm=&xqm=&_search=false&queryModel.showCount=100&queryModel.currentPage=1'
    }).then(function(res){
      return res.text().then(function(text){
        if(!res.ok){
          if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', source: 'exam', message: 'HTTP ' + res.status }));
          }
          return;
        }
        if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_exam_raw', text: text }));
        }
      });
    }).catch(function(err){
      if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', source: 'exam', message: String(err && err.message ? err.message : err) }));
      }
    });
  } catch(err) {
    if(window.ReactNativeWebView && window.ReactNativeWebView.postMessage){
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'jwxt_fetch_error', source: 'exam', message: String(err && err.message ? err.message : err) }));
    }
  }
})();
true;`;
}
