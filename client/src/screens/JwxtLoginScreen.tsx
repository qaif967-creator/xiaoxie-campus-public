import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type WebViewInstance from 'react-native-webview';
import type { WebViewMessageEvent, WebViewNavigation } from 'react-native-webview';
import { buildProactiveBriefing, loadReadNoticeTitles } from '../assistant/proactiveFeed';
import { loadTodos } from '../assistant/todoStore';
import { ScalePressable } from '../components/Motion';
import {
  applyJwxtEmptyRoomsSnapshot,
  applyJwxtExamSnapshot,
  applyJwxtGradesSnapshot,
  applyJwxtNoticesSnapshot,
  applyJwxtPeriodTimesSnapshot,
  applyJwxtSyncDiff,
  applyJwxtTextbookFeeSnapshot,
  applyJwxtTimetableSnapshot,
  commitEmptyRoomsSnapshot,
  getCurrentWeekNo,
  getRuntimeGrades,
  getWeekTimetable,
  resolveEmptyRoomBuildingMeta,
  setJwxtEmptyRoomsSyncError,
  type RuntimeEmptyRoomItem,
  type RuntimeJwxtNoticeInput,
  type TimetableSession,
} from '../data/campusData';
import { NO_KEY, PW_KEY } from '../data/passwordOptin';
import { BRIDGE_ANCHOR_URL, NJWXT_HOST } from '../jwxt/bridgeProtocol';
import { diffGrades, diffTimetable, type SyncDiffRecord } from '../jwxt/syncDiff';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useHeaderTopPad } from '../navigation/useScreenSafeArea';
import {
  CAS_LOGIN_URL,
  JWXT_EMPTY_ROOMS_META_KEY,
  JWXT_EXAM_SNAPSHOT_KEY,
  JWXT_GRADES_SNAPSHOT_KEY,
  JWXT_NOTICES_SNAPSHOT_KEY,
  JWXT_PERIOD_TIMES_KEY,
  JWXT_REMEMBER_OPTIN_KEY,
  JWXT_SNAPSHOT_KEY,
  JWXT_SYNC_DIFF_KEY,
  JWXT_TEXTBOOK_FEE_SNAPSHOT_KEY,
  buildCredentialCaptureScript,
  buildFillCredentialsScript,
  buildLoggedInDomProbeScript,
  buildReadonlyEmptyRoomsFetchScript,
  buildReadonlyExamFetchScript,
  buildReadonlyFetchScript,
  buildReadonlyGradesFetchScript,
  buildReadonlyNoticesFetchScript,
  buildReadonlyTextbookFeeFetchScript,
  buildSameWindowNavScript,
  buildSeamlessAutoLoginScript,
  backfillMissingGradeTerms,
  detectLoginSuccess,
  isLoginOrAuthUrl,
  isSwuplHost,
  parseEmptyRoomsResponse,
  parseExamResponse,
  parseGradesResponse,
  parseKbResponse,
  parsePeriodTimesPayload,
  parseTextbookFeeResponse,
  upgradeSwuplHttpsUrl,
} from '../jwxt/webLoginScripts';
import { secureStoreAdapter } from '../net/secureStoreAdapter';
import {
  loadPushPrefs,
  sendImmediateLocalNotice,
  syncScheduledNotifications,
} from '../notifications/dailyNotifier';
import { deriveExamPrep } from '../study/autoQuiz';
import { colors, font, layout, radius, shadows, space } from '../theme/tokens';

type NativeWebViewComponent = typeof import('react-native-webview').default;

/** 只在原生分支加载 react-native-webview，避免 Web 预览/E2E 打包引入原生 WebView。 */
function loadNativeWebView(): NativeWebViewComponent | null {
  if (Platform.OS === 'web') return null;
  try {
    const mod = require('react-native-webview');
    return (mod.WebView ?? mod.default) as NativeWebViewComponent;
  } catch {
    return null;
  }
}

const INITIAL_STATUS = `等待登录：请在下方教务页面登录（${NJWXT_HOST}）。`;
const EXAM_FALLBACK_STATUS = '考试安排暂未抓取到，已保留内置考试信息';

function normalizePageKey(url: string): string {
  return (url || '').split('#')[0];
}

/** 只读探测当前页是否已渲染可见账号框、可见密码框及验证码/滑块，不修改页面状态或表单值。 */
function buildLoginFormProbeScript(pageKey: string): string {
  return `(function(){
    try {
      function isVisible(el) {
        if (!el) return false;
        var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) return false;
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        return !!rect && rect.width > 0 && rect.height > 0;
      }
      function isEditableVisible(el) {
        return isVisible(el) && !el.disabled && !el.readOnly;
      }
      var pwInputs = Array.prototype.slice.call(document.querySelectorAll('input[type="password"]'));
      var visiblePw = null;
      for (var i = 0; i < pwInputs.length; i++) {
        if (isEditableVisible(pwInputs[i])) {
          visiblePw = pwInputs[i];
          break;
        }
      }
      var userInputs = Array.prototype.slice.call(
        document.querySelectorAll('input[type="text"], input[type="tel"], input[type="email"], input[type="number"], input:not([type])')
      );
      var visibleUser = null;
      for (var j = 0; j < userInputs.length; j++) {
        var candidate = userInputs[j];
        if (!isEditableVisible(candidate)) continue;
        var meta = ((candidate.name || '') + ' ' + (candidate.id || '') + ' ' + (candidate.placeholder || '')).toLowerCase();
        if (/(captcha|kaptcha|verify|vcode|authcode|checkcode|yzm|验证码)/.test(meta)) continue;
        visibleUser = candidate;
        break;
      }
      var hasChallenge = false;
      var challengeSelectors = [
        'input[name*="captcha" i]',
        'input[id*="captcha" i]',
        'input[name*="verify" i]',
        'input[id*="verify" i]',
        'input[name*="yzm" i]',
        'input[id*="yzm" i]',
        'input[name*="vcode" i]',
        'input[id*="vcode" i]',
        'input[name*="authcode" i]',
        'input[id*="authcode" i]',
        'input[placeholder*="验证码"]',
        'img[src*="captcha" i]',
        'img[src*="kaptcha" i]',
        'img[src*="yzm" i]',
        'img[src*="vcode" i]',
        'img[src*="verify" i]',
        'img[id*="captcha" i]',
        'img[id*="yzm" i]',
        'img[id*="verify" i]',
        'img[alt*="验证码"]',
        '#yzmDiv',
        '.geetest_holder',
        '.geetest_wrap',
        '.nc_wrapper',
        '.nc-container',
        '#tcaptcha_transform',
        '.tcaptcha-transform',
        '[class*="captcha" i]',
        '[id*="captcha" i]',
        '[class*="verify-slide" i]',
        '[class*="slide-verify" i]',
        '[class*="jigsaw" i]'
      ];
      for (var k = 0; k < challengeSelectors.length; k++) {
        var nodes = document.querySelectorAll(challengeSelectors[k]);
        for (var m = 0; m < nodes.length; m++) {
          var node = nodes[m];
          if (node === visibleUser || node === visiblePw) continue;
          if (isVisible(node)) {
            hasChallenge = true;
            break;
          }
        }
        if (hasChallenge) break;
      }
      var userHasValue = !!(visibleUser && (visibleUser.value || '').trim().length > 0);
      var pwHasValue = !!(visiblePw && (visiblePw.value || '').length > 0);
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'jwxt_login_form_probe',
          pageKey: ${JSON.stringify(pageKey)},
          ready: !!(visibleUser && visiblePw),
          hasChallenge: hasChallenge,
          userHasValue: userHasValue,
          pwHasValue: pwHasValue
        }));
      }
    } catch (e) {}
  })(); true;`;
}

export function JwxtLoginScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const isWeb = Platform.OS === 'web';
  const webViewRef = useRef<WebViewInstance | null>(null);
  const currentUrlRef = useRef<string>(BRIDGE_ANCHOR_URL);
  const rememberRef = useRef<boolean>(true);
  const savedCredsRef = useRef<{ studentNo: string; password: string }>({
    studentNo: '',
    password: '',
  });
  const autoSubmitAttemptedRef = useRef<boolean>(false);
  const injectedPagesRef = useRef<Set<string>>(new Set());
  const lastSyncUrlRef = useRef<string>('');
  const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoReturnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncFinishedRef = useRef<boolean>(false);
  const attemptedSyncRef = useRef<boolean>(false);
  const doneFlagsRef = useRef<{ timetable: boolean; exam: boolean; grades: boolean; emptyRooms: boolean }>({
    timetable: false,
    exam: false,
    grades: false,
    emptyRooms: false,
  });
  const syncCountsRef = useRef<{ courses: number; exams: number; grades: number; emptyRooms: number; buildings: number }>({
    courses: 0,
    exams: 0,
    grades: 0,
    emptyRooms: 0,
    buildings: 0,
  });
  const diffRecordRef = useRef<SyncDiffRecord>({
    updatedAt: '',
    gradeSummary: '',
    timetableSummary: '',
    newGradeCount: 0,
    timetableChangeCount: 0,
  });
  const timetableStatusRef = useRef<string>('');
  const examStatusRef = useRef<string>('');
  const gradesStatusRef = useRef<string>('');

  const [rememberOptin, setRememberOptin] = useState(true);
  const [savedStudentNo, setSavedStudentNo] = useState('');
  const [savedPassword, setSavedPassword] = useState('');
  const [hasStoredCreds, setHasStoredCreds] = useState(false);
  const [loggedIn, setLoggedIn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncCompleted, setSyncCompleted] = useState(false);
  const [syncSummaryText, setSyncSummaryText] = useState('');
  const [statusText, setStatusText] = useState(INITIAL_STATUS);
  const [blockedNotice, setBlockedNotice] = useState('');
  const [syncFailed, setSyncFailed] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const headerTopPad = useHeaderTopPad(14);

  const clearAllTimers = () => {
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = null;
    }
    if (autoReturnTimerRef.current) {
      clearTimeout(autoReturnTimerRef.current);
      autoReturnTimerRef.current = null;
    }
    if (finishGraceTimerRef.current) {
      clearTimeout(finishGraceTimerRef.current);
      finishGraceTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearAllTimers();
    };
  }, []);

  const goToTodayTab = () => {
    clearAllTimers();
    navigation.navigate('MainTabs', { screen: 'schedule' });
  };

  const applyCombinedStatus = () => {
    const parts: string[] = [];
    if (timetableStatusRef.current) parts.push(timetableStatusRef.current);
    if (examStatusRef.current) parts.push(examStatusRef.current);
    if (gradesStatusRef.current) parts.push(gradesStatusRef.current);
    if (parts.length > 0) {
      setStatusText(parts.join('；'));
    }
  };

  const finalizeSyncSuccess = () => {
    if (syncFinishedRef.current) return;
    syncFinishedRef.current = true;
    if (syncTimeoutRef.current) {
      clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = null;
    }
    if (finishGraceTimerRef.current) {
      clearTimeout(finishGraceTimerRef.current);
      finishGraceTimerRef.current = null;
    }
    setSyncing(false);
    setSyncFailed(false);
    setSyncCompleted(true);
    const { courses, exams, grades, emptyRooms, buildings } = syncCountsRef.current;
    const roomPart =
      emptyRooms > 0 ? ` · ${buildings} 栋楼 ${emptyRooms} 间空教室` : '';
    const baseSummary = `同步完成：${courses} 节课 · ${exams} 门考试 · ${grades} 条成绩${roomPart}`;
    const diffParts = [diffRecordRef.current.timetableSummary, diffRecordRef.current.gradeSummary].filter(Boolean);
    setSyncSummaryText(diffParts.length > 0 ? `${baseSummary}\n${diffParts.join('；')}` : baseSummary);

    // 刷新本地早间简报与课前 15 分钟提醒
    void (async () => {
      try {
        const [prefs, todos, readTitles] = await Promise.all([
          loadPushPrefs(secureStoreAdapter),
          loadTodos(),
          loadReadNoticeTitles(secureStoreAdapter),
        ]);
        const briefing = buildProactiveBriefing(todos, readTitles);
        await syncScheduledNotifications(briefing, prefs);
      } catch {
        // 通知刷新失败不阻断返回今日页
      }
    })();

    autoReturnTimerRef.current = setTimeout(() => {
      navigation.navigate('MainTabs', { screen: 'schedule' });
    }, 1200);
  };

  const maybeCompleteSync = () => {
    if (!doneFlagsRef.current.timetable) return;
    if (
      doneFlagsRef.current.exam &&
      doneFlagsRef.current.grades &&
      doneFlagsRef.current.emptyRooms
    ) {
      finalizeSyncSuccess();
      return;
    }
    if (!finishGraceTimerRef.current && !syncFinishedRef.current) {
      const waitMs = doneFlagsRef.current.exam && doneFlagsRef.current.grades ? 15000 : 16000;
      finishGraceTimerRef.current = setTimeout(() => {
        finalizeSyncSuccess();
      }, waitMs);
    }
  };

  const triggerReadonlySync = (url: string) => {
    const webView = webViewRef.current;
    if (!webView) return;
    clearAllTimers();
    lastSyncUrlRef.current = url;
    attemptedSyncRef.current = true;
    syncFinishedRef.current = false;
    doneFlagsRef.current = { timetable: false, exam: false, grades: false, emptyRooms: false };
    syncCountsRef.current = { courses: 0, exams: 0, grades: 0, emptyRooms: 0, buildings: 0 };
    diffRecordRef.current = {
      updatedAt: '',
      gradeSummary: '',
      timetableSummary: '',
      newGradeCount: 0,
      timetableChangeCount: 0,
    };
    timetableStatusRef.current = '';
    examStatusRef.current = '';
    gradesStatusRef.current = '';

    setLoggedIn(true);
    setSyncing(true);
    setSyncCompleted(false);
    setSyncFailed(false);
    setStatusText('已登录，正在只读同步课表、考试、成绩与全校区空教室…');

    syncTimeoutRef.current = setTimeout(() => {
      if (syncFinishedRef.current) return;
      if (doneFlagsRef.current.timetable) {
        finalizeSyncSuccess();
        return;
      }
      setSyncing(false);
      setSyncFailed(true);
      setStatusText('教务同步超时（22秒无响应），请检查网络后点击重试');
    }, 22000);

    const jsDay = new Date().getDay();
    const todayWeekday = jsDay === 0 ? 7 : jsDay;
    const currentWeekNo = getCurrentWeekNo();
    webView.injectJavaScript(buildReadonlyFetchScript());
    webView.injectJavaScript(buildReadonlyExamFetchScript());
    webView.injectJavaScript(buildReadonlyGradesFetchScript());
    webView.injectJavaScript(buildReadonlyEmptyRoomsFetchScript(todayWeekday, currentWeekNo));
    webView.injectJavaScript(buildReadonlyNoticesFetchScript());
    webView.injectJavaScript(buildReadonlyTextbookFeeFetchScript());
  };

  useEffect(() => {
    rememberRef.current = rememberOptin;
  }, [rememberOptin]);

  useEffect(() => {
    let active = true;
    (async () => {
      const rawOptin = await secureStoreAdapter.getItemAsync(JWXT_REMEMBER_OPTIN_KEY);
      // v1.8.0 默认开启本机安全保存；仅明确置 '0' 时关闭
      const optin = rawOptin !== '0';
      const no = await secureStoreAdapter.getItemAsync(NO_KEY);
      const pw = await secureStoreAdapter.getItemAsync(PW_KEY);
      if (!active) return;
      rememberRef.current = optin;
      setRememberOptin(optin);
      setHasStoredCreds(Boolean(no || pw));
      if (optin && no && pw) {
        savedCredsRef.current = { studentNo: no, password: pw };
        setSavedStudentNo(no);
        setSavedPassword(pw);
        setStatusText('已读取本机保存的凭证，正在尝试无感重登…');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleNavigationStateChange = (navState: WebViewNavigation) => {
    const nextUrl = navState.url || '';
    currentUrlRef.current = nextUrl;
    if (isLoginOrAuthUrl(nextUrl)) {
      const hadAttempt = attemptedSyncRef.current || loggedIn || syncing;
      clearAllTimers();
      setLoggedIn(false);
      setSyncing(false);
      setSyncCompleted(false);
      lastSyncUrlRef.current = '';
      if (hadAttempt && !nextUrl.toLowerCase().includes('dc.swupl.edu.cn')) {
        setStatusText('尚未建立教务会话，请在下方完成登录后继续');
      }
    }
  };

  const handleLoadEnd = () => {
    const url = currentUrlRef.current || '';
    if (!isSwuplHost(url)) return;
    const webView = webViewRef.current;
    if (!webView) return;

    if (detectLoginSuccess(url)) {
      // 不再仅凭 URL 盲目亮绿灯，先注入 DOM 探针确认页面无可见密码框与 #dl 登录按钮
      webView.injectJavaScript(buildLoggedInDomProbeScript(normalizePageKey(url)));
      return;
    }

    if (rememberRef.current) {
      webView.injectJavaScript(buildCredentialCaptureScript());
      const { studentNo, password } = savedCredsRef.current;
      const pageKey = normalizePageKey(url);
      if (
        studentNo &&
        password &&
        !autoSubmitAttemptedRef.current &&
        !injectedPagesRef.current.has(pageKey)
      ) {
        webView.injectJavaScript(buildLoginFormProbeScript(pageKey));
      }
    }
  };

  const handleShouldStartLoadWithRequest = (request: {
    url?: string;
    isTopFrame?: boolean;
  }): boolean => {
    const url = request.url || '';
    if (
      !url ||
      url.startsWith('about:') ||
      url.startsWith('javascript:') ||
      url.startsWith('blob:') ||
      url.startsWith('data:')
    ) {
      return true;
    }
    if (request.isTopFrame === false) {
      return true;
    }
    if (/^https?:\/\//i.test(url)) {
      let host = '';
      try {
        host = new URL(url).hostname;
      } catch {
        host = '';
      }
      if (isSwuplHost(url) || /(^|\.)open\.weixin\.qq\.com$/i.test(host)) {
        setBlockedNotice('');
        if (/^http:\/\//i.test(url) && isSwuplHost(url)) {
          const upgraded = upgradeSwuplHttpsUrl(url);
          webViewRef.current?.injectJavaScript(
            `window.location.replace(${JSON.stringify(upgraded)}); true;`,
          );
          return false;
        }
        return true;
      }
      setBlockedNotice(
        host
          ? `已拦截非学校域名（${host}），仅允许校内认证与教务页面。`
          : '已拦截非学校域名链接，仅允许打开 swupl.edu.cn 校内页面。',
      );
      return false;
    }
    return false;
  };

  const handleOpenCas = () => {
    clearAllTimers();
    setLoggedIn(false);
    setSyncing(false);
    setSyncCompleted(false);
    setSyncFailed(false);
    setBlockedNotice('');
    lastSyncUrlRef.current = '';
    attemptedSyncRef.current = true;
    autoSubmitAttemptedRef.current = false;
    setStatusText('正在跳转统一身份认证平台…');
    webViewRef.current?.injectJavaScript(
      `window.location.href = ${JSON.stringify(CAS_LOGIN_URL)}; true;`,
    );
  };

  const handleMessage = async (event: WebViewMessageEvent) => {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(event.nativeEvent.data);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'jwxt_session_verified') {
      const verifiedUrl = typeof msg.url === 'string' ? msg.url : currentUrlRef.current;
      if (msg.isLoggedIn !== true || !detectLoginSuccess(verifiedUrl)) {
        clearAllTimers();
        setLoggedIn(false);
        setSyncing(false);
        setSyncCompleted(false);
        lastSyncUrlRef.current = '';
        if (attemptedSyncRef.current) {
          setStatusText('尚未建立教务会话，请在下方完成登录后继续');
        }
        if (rememberRef.current) {
          webViewRef.current?.injectJavaScript(buildCredentialCaptureScript());
        }
        return;
      }
      if (lastSyncUrlRef.current !== verifiedUrl || (!syncing && !syncCompleted)) {
        triggerReadonlySync(verifiedUrl);
      }
      return;
    }

    if (msg.type === 'jwxt_login_form_probe') {
      if (!rememberRef.current) return;
      const pageKey = typeof msg.pageKey === 'string' ? msg.pageKey : '';
      const currentKey = normalizePageKey(currentUrlRef.current);
      if (!pageKey || pageKey !== currentKey || detectLoginSuccess(currentUrlRef.current)) return;
      if (msg.ready !== true) return;
      if (autoSubmitAttemptedRef.current || injectedPagesRef.current.has(pageKey)) return;
      if (msg.userHasValue === true || msg.pwHasValue === true) return;
      const { studentNo, password } = savedCredsRef.current;
      if (!studentNo || !password) return;
      const webView = webViewRef.current;
      if (!webView) return;
      injectedPagesRef.current.add(pageKey);
      autoSubmitAttemptedRef.current = true;
      if (msg.hasChallenge === true) {
        webView.injectJavaScript(buildFillCredentialsScript(studentNo, password));
        setStatusText('已自动填充账密；检测到验证码/滑块，请手动完成后自动接力同步。');
        return;
      }
      webView.injectJavaScript(buildSeamlessAutoLoginScript(studentNo, password));
      return;
    }

    if (msg.type === 'jwxt_challenge_detected') {
      setStatusText('已自动填充账密；检测到验证码/滑块，请手动完成后自动接力同步。');
      return;
    }

    if (msg.type === 'jwxt_auto_login_submitted') {
      setStatusText('已自动填入凭证并提交无感登录，等待教务响应…');
      return;
    }

    if (msg.type === 'jwxt_credentials') {
      if (!rememberRef.current) return;
      const no = typeof msg.studentNo === 'string' ? msg.studentNo.trim() : '';
      const pw = typeof msg.password === 'string' ? msg.password : '';
      if (!no || !pw) return;
      try {
        await secureStoreAdapter.setItemAsync(NO_KEY, no);
        await secureStoreAdapter.setItemAsync(PW_KEY, pw);
        savedCredsRef.current = { studentNo: no, password: pw };
        setSavedStudentNo(no);
        setSavedPassword(pw);
        setHasStoredCreds(true);
        setStatusText('已安全记住本机学号与密码（仅存本机安全区）');
      } catch {
        setStatusText('保存本机密码失败，请重试');
      }
      return;
    }

    if (msg.type === 'jwxt_timetable_raw') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const courses = parseKbResponse(text);
      try {
        const periodTimes = parsePeriodTimesPayload(msg.periodTimes);
        if (Object.keys(periodTimes).length > 0) {
          const fetchedAt = new Date().toISOString();
          await secureStoreAdapter.setItemAsync(
            JWXT_PERIOD_TIMES_KEY,
            JSON.stringify({ fetchedAt, periodTimes }),
          );
          applyJwxtPeriodTimesSnapshot(periodTimes, fetchedAt);
        }
      } catch {
        // 节次时间解析或写入失败不阻断课表同步
      }
      try {
        const fetchedAt = new Date().toISOString();
        const prevSessions: TimetableSession[] = getWeekTimetable();
        await secureStoreAdapter.setItemAsync(
          JWXT_SNAPSHOT_KEY,
          JSON.stringify({ fetchedAt, courses }),
        );
        applyJwxtTimetableSnapshot(courses, fetchedAt);
        const nextSessions: TimetableSession[] = getWeekTimetable();
        const kbDiff = diffTimetable(prevSessions, nextSessions);
        if (!kbDiff.isBaseline && kbDiff.summary) {
          const nextRecord: SyncDiffRecord = {
            ...diffRecordRef.current,
            updatedAt: fetchedAt,
            timetableSummary: kbDiff.summary,
            timetableChangeCount:
              kbDiff.changed.length + kbDiff.added.length + kbDiff.removed.length,
          };
          diffRecordRef.current = nextRecord;
          applyJwxtSyncDiff(nextRecord);
          await secureStoreAdapter.setItemAsync(
            JWXT_SYNC_DIFF_KEY,
            JSON.stringify(nextRecord),
          );
          void sendImmediateLocalNotice('小獬 · 课表变动提醒', kbDiff.summary);
        }
        syncCountsRef.current.courses = courses.length;
        doneFlagsRef.current.timetable = true;
        setSyncFailed(false);
        timetableStatusRef.current = `课表 ${courses.length} 节已同步`;
        applyCombinedStatus();
        maybeCompleteSync();
      } catch {
        setSyncFailed(true);
        setSyncing(false);
        timetableStatusRef.current = '只读同步失败：无法写入本机存储';
        applyCombinedStatus();
      }
      return;
    }

    if (msg.type === 'jwxt_exam_raw') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const exams = parseExamResponse(text);
      doneFlagsRef.current.exam = true;
      if (exams.length === 0) {
        examStatusRef.current = EXAM_FALLBACK_STATUS;
        applyCombinedStatus();
        maybeCompleteSync();
        return;
      }
      try {
        const fetchedAt = new Date().toISOString();
        const prep = deriveExamPrep(exams);
        await secureStoreAdapter.setItemAsync(
          JWXT_EXAM_SNAPSHOT_KEY,
          JSON.stringify({ fetchedAt, exams, prep }),
        );
        applyJwxtExamSnapshot(exams, fetchedAt);
        syncCountsRef.current.exams = exams.length;
        examStatusRef.current = `考试 ${exams.length} 门已更新`;
        applyCombinedStatus();
        maybeCompleteSync();
      } catch {
        examStatusRef.current = EXAM_FALLBACK_STATUS;
        applyCombinedStatus();
        maybeCompleteSync();
      }
      return;
    }

    if (msg.type === 'jwxt_grades_raw') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const grades = parseGradesResponse(text);
      doneFlagsRef.current.grades = true;
      if (grades.length === 0) {
        maybeCompleteSync();
        return;
      }
      try {
        const fetchedAt = new Date().toISOString();
        const prevGrades = getRuntimeGrades();
        const {
          grades: mergedGrades,
          preservedCount,
          unresolvedCount,
        } = backfillMissingGradeTerms(grades, prevGrades);
        const gradeDiff = diffGrades(prevGrades, mergedGrades);
        await secureStoreAdapter.setItemAsync(
          JWXT_GRADES_SNAPSHOT_KEY,
          JSON.stringify({ fetchedAt, grades: mergedGrades }),
        );
        applyJwxtGradesSnapshot(mergedGrades, fetchedAt);
        if (!gradeDiff.isBaseline && gradeDiff.summary) {
          const nextRecord: SyncDiffRecord = {
            ...diffRecordRef.current,
            updatedAt: fetchedAt,
            gradeSummary: gradeDiff.summary,
            newGradeCount: gradeDiff.added.length + gradeDiff.updated.length,
          };
          diffRecordRef.current = nextRecord;
          applyJwxtSyncDiff(nextRecord);
          await secureStoreAdapter.setItemAsync(
            JWXT_SYNC_DIFF_KEY,
            JSON.stringify(nextRecord),
          );
          void sendImmediateLocalNotice('小獬 · 新成绩提醒', gradeDiff.summary);
        }
        syncCountsRef.current.grades = grades.length;
        gradesStatusRef.current =
          unresolvedCount > 0
            ? `成绩 ${grades.length} 条已同步（${unresolvedCount} 条学期未识别${preservedCount > 0 ? `，${preservedCount} 条沿用原学期` : ''}）`
            : preservedCount > 0
              ? `成绩 ${grades.length} 条已同步（${preservedCount} 条沿用原学期）`
              : `成绩 ${grades.length} 条已同步`;
        applyCombinedStatus();
        maybeCompleteSync();
      } catch {
        maybeCompleteSync();
      }
      return;
    }

    if (msg.type === 'jwxt_notices_raw') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      try {
        const parsed = JSON.parse(text) as { items?: unknown; rows?: unknown };
        const rawList = Array.isArray(parsed.items)
          ? parsed.items
          : Array.isArray(parsed.rows)
            ? parsed.rows
            : [];
        const notices: RuntimeJwxtNoticeInput[] = [];
        for (let i = 0; i < rawList.length; i += 1) {
          const it = rawList[i] as Record<string, unknown> | null;
          if (!it || typeof it !== 'object') continue;
          const title = String(it.xxbt ?? it.bt ?? it.title ?? it.xxmc ?? '').trim();
          if (!title) continue;
          const content = String(it.xxnr ?? it.nr ?? it.content ?? it.summary ?? title)
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const published = String(it.fbsj ?? it.cjsj ?? it.published ?? '').slice(0, 10).trim();
          const rawUrl = String(it.url ?? '').trim();
          let normalizedUrl: string | null = null;
          if (rawUrl) {
            if (/^https?:\/\//i.test(rawUrl)) {
              normalizedUrl = upgradeSwuplHttpsUrl(rawUrl);
            } else if (rawUrl.startsWith('/')) {
              normalizedUrl = `https://${NJWXT_HOST}${rawUrl}`;
            }
          }
          const category = String(it.category ?? '教务通知').trim() || '教务通知';
          notices.push({
            id: `jwxt-notice-${String(it.xxid ?? it.id ?? i + 1)}`,
            title,
            source: String(it.fbr ?? it.bm ?? it.source ?? '教务处').trim() || '教务处',
            published,
            summary: content.slice(0, 100),
            content,
            url: normalizedUrl,
            category,
          });
        }
        if (notices.length > 0) {
          const fetchedAt = new Date().toISOString();
          await secureStoreAdapter.setItemAsync(
            JWXT_NOTICES_SNAPSHOT_KEY,
            JSON.stringify({ fetchedAt, notices }),
          );
          applyJwxtNoticesSnapshot(notices, fetchedAt);
        }
      } catch {
        // 忽略站内通知解析失败，不阻断主同步
      }
      return;
    }

    if (msg.type === 'jwxt_textbook_fee_raw') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const summary = parseTextbookFeeResponse(text);
      if (!summary) return;
      try {
        const fetchedAt = new Date().toISOString();
        await secureStoreAdapter.setItemAsync(
          JWXT_TEXTBOOK_FEE_SNAPSHOT_KEY,
          JSON.stringify({ fetchedAt, summary }),
        );
        applyJwxtTextbookFeeSnapshot(summary, fetchedAt);
      } catch {
        // 教材费快照写入失败不阻断主同步
      }
      return;
    }

    if (msg.type === 'jwxt_empty_rooms_batch') {
      const isPartial = msg.partial === true;
      if (!isPartial) {
        doneFlagsRef.current.emptyRooms = true;
      }
      const rawList = Array.isArray(msg.rooms) ? msg.rooms : [];
      const errText = typeof msg.error === 'string' ? msg.error.trim() : '';
      try {
        const fetchedAt = new Date().toISOString();
        const mapped: RuntimeEmptyRoomItem[] = [];
        const seen = new Set<string>();
        const uniqueBuildings = new Set<string>();
        const uniqueRoomNos = new Set<string>();
        for (const item of rawList) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const roomNo = typeof r.roomNo === 'string' ? r.roomNo.trim() : '';
          if (!roomNo) continue;
          const building = typeof r.building === 'string' ? r.building.trim() : '';
          const campus = typeof r.campus === 'string' ? r.campus.trim() : '';
          const weekday = typeof r.weekday === 'number' ? r.weekday : 1;
          const periodStart = typeof r.periodStart === 'number' ? r.periodStart : 1;
          const periodEnd = typeof r.periodEnd === 'number' ? r.periodEnd : 12;
          const meta = resolveEmptyRoomBuildingMeta(building, roomNo, campus);
          if (!meta.canonicalName) continue;
          const key = `${roomNo}:${weekday}:${periodStart}:${periodEnd}`;
          if (seen.has(key)) continue;
          seen.add(key);
          uniqueBuildings.add(meta.canonicalName);
          uniqueRoomNos.add(roomNo);
          const seatsRaw = typeof r.seats === 'number' ? r.seats : Number(r.seats ?? 0);
          const seats = Number.isFinite(seatsRaw) && seatsRaw > 0 ? Math.round(seatsRaw) : undefined;
          const roomType = typeof r.roomType === 'string' ? r.roomType.trim() : '';
          const floor = typeof r.floor === 'string' ? r.floor.trim() : '';
          mapped.push({
            roomNo,
            roomPrefix: meta.roomPrefix,
            canonicalName: meta.canonicalName,
            campus: meta.campus,
            weekday,
            periodStart,
            periodEnd,
            ...(seats ? { seats } : {}),
            ...(roomType ? { roomType } : {}),
            ...(floor ? { floor } : {}),
          });
        }
        if (mapped.length > 0) {
          syncCountsRef.current.emptyRooms = uniqueRoomNos.size;
          syncCountsRef.current.buildings = uniqueBuildings.size;
          const { persisted } = await commitEmptyRoomsSnapshot(mapped, fetchedAt, secureStoreAdapter);
          if (!persisted && !isPartial) {
            setJwxtEmptyRoomsSyncError('空教室缓存写入失败（当前会话已刷新）');
          } else if (isPartial) {
            setStatusText(`已先同步 ${uniqueBuildings.size} 栋楼 ${uniqueRoomNos.size} 间空教室，正在补全本周…`);
          }
        } else if (!isPartial) {
          const reason = errText || '教务未返回当前周次空教室数据';
          await secureStoreAdapter.setItemAsync(
            JWXT_EMPTY_ROOMS_META_KEY,
            JSON.stringify({ error: reason, fetchedAt, count: 0 }),
          );
          setJwxtEmptyRoomsSyncError(reason);
        }
      } catch {
        if (!isPartial) {
          setJwxtEmptyRoomsSyncError('空教室缓存写入失败');
        }
      }
      if (!isPartial) {
        maybeCompleteSync();
      }
      return;
    }

    if (msg.type === 'jwxt_empty_rooms_raw') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const weekday = typeof msg.weekday === 'number' ? msg.weekday : 1;
      const rawRooms = parseEmptyRoomsResponse(text);
      if (rawRooms.length === 0) return;
      try {
        const fetchedAt = new Date().toISOString();
        const mapped: RuntimeEmptyRoomItem[] = [];
        for (const r of rawRooms) {
          const meta = resolveEmptyRoomBuildingMeta(r.building || '', r.roomNo, r.campus || '');
          if (!meta.roomPrefix) continue;
          mapped.push({
            roomNo: r.roomNo,
            roomPrefix: meta.roomPrefix,
            canonicalName: meta.canonicalName,
            campus: meta.campus,
            weekday,
            periodStart: 1,
            periodEnd: 12,
          });
        }
        if (mapped.length > 0) {
          await commitEmptyRoomsSnapshot(mapped, fetchedAt, secureStoreAdapter);
        }
      } catch {
        // 空教室缓存写入失败不阻断主同步
      }
      return;
    }

    if (msg.type === 'jwxt_fetch_error') {
      if (msg.source === 'exam') {
        doneFlagsRef.current.exam = true;
        examStatusRef.current = EXAM_FALLBACK_STATUS;
        applyCombinedStatus();
        maybeCompleteSync();
        return;
      }
      if (msg.source === 'grades') {
        doneFlagsRef.current.grades = true;
        maybeCompleteSync();
        return;
      }
      if (msg.source === 'empty_rooms') {
        return;
      }
      const message = typeof msg.message === 'string' ? msg.message.slice(0, 120) : '未知错误';
      clearAllTimers();
      setSyncing(false);
      setSyncFailed(true);
      timetableStatusRef.current = `只读同步失败：${message}`;
      applyCombinedStatus();
    }
  };

  const handleFillSaved = () => {
    if (!savedStudentNo || !savedPassword) return;
    webViewRef.current?.injectJavaScript(buildFillCredentialsScript(savedStudentNo, savedPassword));
    setStatusText('已填入本机已存学号与密码，请核对后点登录');
  };

  const handleClearSaved = async (): Promise<void> => {
    try {
      await secureStoreAdapter.deleteItemAsync(NO_KEY);
      await secureStoreAdapter.deleteItemAsync(PW_KEY);
    } catch {
      setStatusText('清除本机已存账密失败，请重试');
      return;
    }
    savedCredsRef.current = { studentNo: '', password: '' };
    setSavedStudentNo('');
    setSavedPassword('');
    setHasStoredCreds(false);
    autoSubmitAttemptedRef.current = false;
    injectedPagesRef.current.clear();
    setStatusText('已清除本机已存账密，可重新手动输入登录');
  };

  const header = (
    <View style={[styles.header, { paddingTop: headerTopPad }]}>
      <ScalePressable
        testID="jwxt-login-back"
        accessibilityRole="button"
        accessibilityLabel="返回"
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        onPress={() => navigation.goBack()}
        style={styles.backButton}
        pressedStyle={styles.backPressed}
      >
        <Ionicons name="chevron-back" size={24} color={colors.brandSeal} />
      </ScalePressable>
      <Text style={styles.pageTitle}>登录教务</Text>
      {!isWeb ? (
        <View style={styles.headerActions}>
          <ScalePressable
            testID="jwxt-login-reload"
            accessibilityRole="button"
            accessibilityLabel="刷新教务页面"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => {
              setSyncFailed(false);
              setBlockedNotice('');
              autoSubmitAttemptedRef.current = false;
              injectedPagesRef.current.clear();
              setStatusText('正在刷新教务页面…');
              webViewRef.current?.reload();
            }}
            style={styles.headerIconBtn}
            pressedStyle={styles.backPressed}
          >
            <Ionicons name="refresh-outline" size={20} color={colors.brandSeal} />
          </ScalePressable>
          <ScalePressable
            testID="jwxt-login-reset"
            accessibilityRole="button"
            accessibilityLabel="回到登录页"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => {
              setSyncFailed(false);
              setBlockedNotice('');
              lastSyncUrlRef.current = '';
              autoSubmitAttemptedRef.current = false;
              injectedPagesRef.current.clear();
              setStatusText(INITIAL_STATUS);
              webViewRef.current?.injectJavaScript(
                `window.location.href = ${JSON.stringify(BRIDGE_ANCHOR_URL)}; true;`,
              );
            }}
            style={styles.headerIconBtn}
            pressedStyle={styles.backPressed}
          >
            <Ionicons name="home-outline" size={20} color={colors.brandSeal} />
          </ScalePressable>
        </View>
      ) : null}
    </View>
  );

  const safetyBar = (
    <View style={styles.safetyBar}>
      <Ionicons name="shield-checkmark-outline" size={16} color={colors.brandSeal} />
      <Text style={styles.safetyText}>数据仅保存在本机，遇验证码需本人完成</Text>
    </View>
  );

  if (isWeb) {
    return (
      <View testID="screen-jwxt-login" style={styles.outer}>
        <View style={styles.column}>
          {header}
          {safetyBar}
          <View style={styles.webBody}>
            <View style={styles.webCard}>
              <Ionicons name="phone-portrait-outline" size={28} color={colors.brandSeal} />
              <Text style={styles.webCardTitle}>请在手机 App 内登录教务</Text>
              <Text style={styles.webCardText}>
                教务登录需在手机 App 内进行（浏览器预览不支持内嵌教务登录）。
              </Text>
              <Text style={styles.webCardSub}>
                在手机 App 内登录后即可同步课表、考试与成绩。
              </Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  const NativeWebView = loadNativeWebView();
  const canFillSaved = rememberOptin && savedStudentNo.length > 0 && savedPassword.length > 0;
  const showClearCreds = hasStoredCreds || savedStudentNo.length > 0 || savedPassword.length > 0;

  return (
    <View testID="screen-jwxt-login" style={styles.outer}>
      <View style={styles.column}>
        {header}
        {safetyBar}
        <View style={styles.controlPanel}>
          <ScalePressable
            testID="jwxt-login-cas"
            accessibilityRole="button"
            accessibilityLabel="统一身份认证平台登录"
            onPress={handleOpenCas}
            style={styles.casButton}
            pressedStyle={styles.pressed}
          >
            <Text numberOfLines={1} style={styles.fillButtonText}>
              改用统一身份认证平台登录
            </Text>
          </ScalePressable>
          {canFillSaved || showClearCreds ? (
            <View style={styles.credActionRow}>
              {canFillSaved ? (
                <ScalePressable
                  testID="jwxt-login-fill"
                  accessibilityRole="button"
                  accessibilityLabel="填充本机已存密码"
                  onPress={handleFillSaved}
                  containerStyle={styles.equalFlex}
                  style={styles.fillButton}
                  pressedStyle={styles.pressed}
                >
                  <Text numberOfLines={1} style={styles.fillButtonText}>
                    一键填充密码
                  </Text>
                </ScalePressable>
              ) : null}
              {showClearCreds ? (
                <ScalePressable
                  testID="jwxt-login-clear-creds"
                  accessibilityRole="button"
                  accessibilityLabel="清除本机已存账密"
                  onPress={() => {
                    void handleClearSaved();
                  }}
                  containerStyle={styles.equalFlex}
                  style={styles.clearCredsButton}
                  pressedStyle={styles.pressed}
                >
                  <Text numberOfLines={1} style={styles.clearCredsButtonText}>
                    清除已存账密
                  </Text>
                </ScalePressable>
              ) : null}
            </View>
          ) : null}
          <View style={styles.statusRow}>
            <View
              style={[
                styles.statusDot,
                loggedIn ? styles.statusDotOk : null,
                syncFailed ? styles.statusDotErr : null,
                (pageLoading || syncing) && !syncCompleted && !syncFailed ? styles.statusDotLoading : null,
              ]}
            />
            <Text
              testID="jwxt-login-status"
              style={[styles.statusText, syncFailed ? styles.statusTextErr : null]}
            >
              {pageLoading && !loggedIn && !syncFailed ? '正在加载教务页面…' : statusText}
            </Text>
            {syncFailed && loggedIn ? (
              <ScalePressable
                testID="jwxt-sync-retry"
                accessibilityRole="button"
                accessibilityLabel="重试同步"
                onPress={() => triggerReadonlySync(currentUrlRef.current)}
                style={styles.retryBtn}
              >
                <Text style={styles.retryBtnText}>重试</Text>
              </ScalePressable>
            ) : null}
          </View>
          {syncCompleted ? (
            <View testID="jwxt-sync-complete-banner" style={styles.completeBanner}>
              <Ionicons name="checkmark-circle" size={18} color={colors.stateOk} />
              <View style={styles.completeBannerBody}>
                <Text style={styles.completeBannerTitle}>{syncSummaryText}</Text>
                <Text style={styles.completeBannerSub}>正在自动返回「今日」页…</Text>
              </View>
              <ScalePressable
                testID="jwxt-go-today"
                accessibilityRole="button"
                accessibilityLabel="立即查看"
                onPress={goToTodayTab}
                style={styles.goTodayBtn}
              >
                <Text style={styles.goTodayBtnText}>立即查看</Text>
              </ScalePressable>
            </View>
          ) : null}
          {blockedNotice ? (
            <Text testID="jwxt-login-blocked" style={styles.blockedText}>
              {blockedNotice}
            </Text>
          ) : null}
        </View>

        <View style={styles.webWrap}>
          {NativeWebView ? (
            <NativeWebView
              ref={webViewRef}
              testID="jwxt-login-webview"
              source={{ uri: BRIDGE_ANCHOR_URL }}
              originWhitelist={['https://*', 'http://*', 'about:blank']}
              javaScriptEnabled
              domStorageEnabled
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              javaScriptCanOpenWindowsAutomatically
              setSupportMultipleWindows={false}
              mixedContentMode="compatibility"
              injectedJavaScriptBeforeContentLoaded={buildSameWindowNavScript()}
              startInLoadingState
              onLoadStart={() => setPageLoading(true)}
              onNavigationStateChange={handleNavigationStateChange}
              onLoadEnd={() => {
                setPageLoading(false);
                handleLoadEnd();
              }}
              onShouldStartLoadWithRequest={handleShouldStartLoadWithRequest}
              onMessage={(event) => {
                void handleMessage(event);
              }}
              onHttpError={(syntheticEvent) => {
                const code = syntheticEvent.nativeEvent?.statusCode;
                const errUrl = syntheticEvent.nativeEvent?.url || '';
                const baseCurrent = (currentUrlRef.current || '').split('?')[0];
                const isMainFrame =
                  !errUrl || errUrl === currentUrlRef.current || (baseCurrent.length > 0 && errUrl.startsWith(baseCurrent));
                if (isMainFrame && typeof code === 'number' && code >= 400 && code !== 412) {
                  setSyncFailed(true);
                  setStatusText(`教务页面返回 HTTP ${code}，可点上方「统一身份认证平台登录」或右上刷新重试`);
                }
              }}
              onError={(syntheticEvent) => {
                setPageLoading(false);
                setSyncFailed(true);
                const desc = syntheticEvent.nativeEvent?.description;
                setStatusText(
                  desc
                    ? `教务页面加载失败（${String(desc).slice(0, 60)}），请检查网络后点右上刷新`
                    : '教务页面加载失败，请检查网络后点右上刷新',
                );
              }}
            />
          ) : (
            <View style={styles.webCard}>
              <Text style={styles.webCardText}>当前环境不支持内嵌教务登录，请在手机 App 内打开本页。</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    backgroundColor: colors.bgSubtle,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    backgroundColor: colors.bgPage,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7E1',
  },
  backButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
  },
  backPressed: {
    opacity: 0.6,
  },
  pageTitle: {
    flex: 1,
    fontFamily: font.pageTitle.fontFamily,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.control,
  },
  safetyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    backgroundColor: colors.bgSubtle,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7E1',
  },
  safetyText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.brandSeal,
    fontWeight: '600',
  },
  controlPanel: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7E1',
    backgroundColor: colors.bgSurface,
  },
  casButton: {
    backgroundColor: colors.brandInkSoft,
    borderWidth: 1,
    borderColor: colors.brandTintBorder,
    borderRadius: radius.control,
    minHeight: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  credActionRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  equalFlex: {
    flex: 1,
  },
  fillButton: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.brandSeal,
    borderRadius: radius.control,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fillButtonText: {
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.brandSeal,
  },
  clearCredsButton: {
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.control,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearCredsButtonText: {
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginTop: 6,
    backgroundColor: colors.textMuted,
  },
  statusDotOk: {
    backgroundColor: colors.stateOk,
  },
  statusDotErr: {
    backgroundColor: colors.brandSeal,
  },
  statusDotLoading: {
    backgroundColor: colors.stateWarn,
  },
  statusText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.textSecondary,
  },
  statusTextErr: {
    color: colors.brandSeal,
  },
  blockedText: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.brandSeal,
  },
  webWrap: {
    flex: 1,
    backgroundColor: colors.bgSurface,
  },
  webBody: {
    flex: 1,
    paddingHorizontal: 18,
    paddingTop: 24,
  },
  webCard: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: 18,
    gap: 10,
    ...shadows.card,
  },
  webCardTitle: {
    fontFamily: font.serifSection.fontFamily,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  webCardText: {
    fontSize: 14,
    lineHeight: 22,
    color: colors.textSecondary,
  },
  webCardSub: {
    fontSize: 12.5,
    lineHeight: 20,
    color: colors.textMuted,
  },
  pressed: {
    opacity: 0.85,
  },
  retryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.control,
    backgroundColor: colors.brandInkSoft,
    borderWidth: 1,
    borderColor: colors.brandTintBorder,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  completeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#EDF7F1',
    borderWidth: 1,
    borderColor: '#B7DFC7',
    borderRadius: radius.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  completeBannerBody: {
    flex: 1,
    gap: 2,
  },
  completeBannerTitle: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  completeBannerSub: {
    fontSize: 11.5,
    color: colors.stateOk,
  },
  goTodayBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.control,
    backgroundColor: colors.stateOk,
  },
  goTodayBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textInverse,
  },
});
