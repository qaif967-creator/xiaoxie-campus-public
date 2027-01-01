import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { ScalePressable } from '../components/Motion';
import { NO_KEY, PW_KEY } from '../data/passwordOptin';
import { JWXT_REMEMBER_OPTIN_KEY } from '../jwxt/webLoginScripts';
import {
  clearByoConfig,
  fetchByoModels,
  getByoApiKey,
  getByoConfig,
  resolveBestModelForGateway,
  saveByoConfig,
  type ByoConfig,
} from '../net/byoGateway';
import { secureStoreAdapter } from '../net/secureStoreAdapter';
import { SETTINGS_TITLE } from '../navigation/navConfig';
import { useHeaderTopPad, useScreenSafeArea } from '../navigation/useScreenSafeArea';
import { buildProactiveBriefing, loadReadNoticeTitles } from '../assistant/proactiveFeed';
import { loadTodos } from '../assistant/todoStore';
import {
  ensureNotificationPermission,
  loadPushPrefs,
  savePushPrefs,
  syncScheduledNotifications,
  type PushPrefs,
} from '../notifications/dailyNotifier';
import { colors, font, layout, radius, shadows, space } from '../theme/tokens';

function AnimatedSwitch({
  testID,
  label,
  checked,
  onToggle,
}: {
  testID: string;
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  const thumbX = useRef(new Animated.Value(checked ? 18 : 0)).current;

  useEffect(() => {
    Animated.spring(thumbX, {
      toValue: checked ? 18 : 0,
      useNativeDriver: true,
      speed: 28,
      bounciness: 6,
    }).start();
  }, [checked, thumbX]);

  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      aria-checked={checked}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      onPress={onToggle}
      style={({ pressed }) => [styles.switchHit, pressed && styles.pressed]}
    >
      <View style={[styles.switchTrack, checked && styles.switchTrackOn]}>
        <Animated.View
          style={[styles.switchThumb, { transform: [{ translateX: thumbX }] }]}
        />
      </View>
    </Pressable>
  );
}

export function SettingsScreen() {
  const navigation = useNavigation();
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [status, setStatus] = useState('');
  const [statusOk, setStatusOk] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [showAdvancedModel, setShowAdvancedModel] = useState(false);
  const [pushNotice, setPushNotice] = useState('');

  const PRESET_MODELS = [
    'deepseek-chat',
    'deepseek-reasoner',
    'qwen-plus',
    'glm-4-flash',
    'gpt-4o-mini',
  ];

  const handleFetchModels = async () => {
    if (fetchingModels) return;
    setFetchingModels(true);
    setStatus('正在拉取可用模型列表…');
    setStatusOk(null);
    try {
      const res = await fetchByoModels(baseUrl, apiKey, fetch);
      if (res.ok && res.models.length > 0) {
        setFetchedModels(res.models.slice(0, 24));
        if (!model.trim()) {
          setModel(res.models[0]);
        }
        setStatus(`已拉取 ${res.models.length} 个模型，点击下方标签即可选用`);
        setStatusOk(true);
      } else {
        setStatus(res.errorMessage || '未能拉取到模型列表，请手动输入或点选常用模型');
        setStatusOk(false);
      }
    } catch (e) {
      setStatus('拉取模型失败：' + (e as Error).message);
      setStatusOk(false);
    } finally {
      setFetchingModels(false);
    }
  };

  const [rememberOptin, setRememberOptin] = useState(true);
  const [hasSavedCreds, setHasSavedCreds] = useState(false);
  const [jwxtStatusText, setJwxtStatusText] = useState('未保存账号密码');
  const [jwxtBusy, setJwxtBusy] = useState(false);

  const [pushPrefs, setPushPrefs] = useState<PushPrefs>({
    enabled: true,
    morningHour: 8,
    morningMinute: 0,
    preClassEnabled: true,
    preClassMinutes: 15,
  });
  const headerTopPad = useHeaderTopPad(14);
  const { bottomPad } = useScreenSafeArea();
  const scrollBottomPad = bottomPad + 28;

  const refreshJwxtState = useCallback(async () => {
    const rawOptin = await secureStoreAdapter.getItemAsync(JWXT_REMEMBER_OPTIN_KEY);
    // v1.8.0 默认开启本机安全保存；仅明确置 '0' 时关闭
    const optin = rawOptin !== '0';
    const pw = await secureStoreAdapter.getItemAsync(PW_KEY);
    const no = await secureStoreAdapter.getItemAsync(NO_KEY);
    if (!optin && (pw !== null || no !== null)) {
      await secureStoreAdapter.deleteItemAsync(PW_KEY);
      await secureStoreAdapter.deleteItemAsync(NO_KEY);
    }
    setRememberOptin(optin);
    const saved = Boolean(optin && pw);
    setHasSavedCreds(saved);
    if (saved) {
      setJwxtStatusText('已保存账号密码');
    } else if (optin) {
      setJwxtStatusText('未保存账号密码');
    } else {
      setJwxtStatusText('未保存账号密码');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refreshJwxtState();
    }, [refreshJwxtState]),
  );

  const handleToggleRemember = async () => {
    if (jwxtBusy) return;
    setJwxtBusy(true);
    try {
      if (rememberOptin) {
        await secureStoreAdapter.deleteItemAsync(PW_KEY);
        await secureStoreAdapter.deleteItemAsync(NO_KEY);
        await secureStoreAdapter.setItemAsync(JWXT_REMEMBER_OPTIN_KEY, '0');
        setRememberOptin(false);
        setHasSavedCreds(false);
        setJwxtStatusText('未保存账号密码');
      } else {
        await secureStoreAdapter.setItemAsync(JWXT_REMEMBER_OPTIN_KEY, '1');
        setRememberOptin(true);
        const pw = await secureStoreAdapter.getItemAsync(PW_KEY);
        setHasSavedCreds(Boolean(pw));
        setJwxtStatusText(pw ? '已保存账号密码' : '未保存账号密码');
      }
    } catch {
      setJwxtStatusText('设置保存失败，请重试');
    } finally {
      setJwxtBusy(false);
    }
  };

  const handleClearJwxtCreds = async () => {
    await secureStoreAdapter.deleteItemAsync(PW_KEY);
    await secureStoreAdapter.deleteItemAsync(NO_KEY);
    setHasSavedCreds(false);
    setJwxtStatusText('已清除已存账号密码');
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const [cfg, key, prefs] = await Promise.all([
        getByoConfig(secureStoreAdapter),
        getByoApiKey(secureStoreAdapter),
        loadPushPrefs(secureStoreAdapter),
      ]);
      if (!active) return;
      setPushPrefs(prefs);
      if (cfg) {
        setBaseUrl(cfg.baseUrl);
        setModel(cfg.model);
        if (key) setApiKey(key);
        setStatus(`当前使用：自定义 API（${cfg.model}）`);
        setStatusOk(true);
      } else {
        // 未配置时保持全部留空，绝不把构建环境里的试用网关预填到用户输入框
        setBaseUrl('');
        setApiKey('');
        setModel('');
        setStatus('');
        setStatusOk(null);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const applyPushPrefs = async (next: PushPrefs) => {
    setPushPrefs(next);
    setPushNotice('');
    await savePushPrefs(secureStoreAdapter, next);
    if (next.enabled || next.preClassEnabled) {
      const granted = await ensureNotificationPermission();
      if (!granted) {
        setPushNotice('未开启系统通知权限，请在手机设置中允许通知');
        return;
      }
    }
    try {
      const [todos, readTitles] = await Promise.all([
        loadTodos(),
        loadReadNoticeTitles(secureStoreAdapter),
      ]);
      const briefing = buildProactiveBriefing(todos, readTitles);
      await syncScheduledNotifications(briefing, next);
    } catch {
      // 忽略通知排程异常
    }
  };

  const handleTogglePush = async () => {
    await applyPushPrefs({ ...pushPrefs, enabled: !pushPrefs.enabled });
  };

  const handleTogglePreClass = async () => {
    await applyPushPrefs({ ...pushPrefs, preClassEnabled: !pushPrefs.preClassEnabled });
  };

  const handleSave = async () => {
    const cleanBase = baseUrl.trim().replace(/\/+$/, '');
    const cleanKey = apiKey.trim();
    if (!/^https?:\/\//i.test(cleanBase)) {
      setStatusOk(false);
      setStatus('请填写以 http:// 或 https:// 开头的 API 地址');
      return;
    }
    if (!cleanKey) {
      setStatusOk(false);
      setStatus('请填写 API Key');
      return;
    }
    setSaving(true);
    try {
      let cleanModel = model.trim();
      let autoDetected = false;
      if (!cleanModel) {
        setStatus('正在自动识别可用模型…');
        setStatusOk(null);
        const resolved = await resolveBestModelForGateway(cleanBase, cleanKey, '', fetch);
        cleanModel = resolved.model;
        autoDetected = resolved.autoDetected;
        if (resolved.availableModels.length > 0) {
          setFetchedModels(resolved.availableModels.slice(0, 24));
        }
        setModel(cleanModel);
      }
      const cfg: ByoConfig = { baseUrl: cleanBase, model: cleanModel };
      const res = await saveByoConfig(secureStoreAdapter, cfg, cleanKey, fetch);
      if (res.ok) {
        setBaseUrl(cleanBase);
        setModel(cleanModel);
        const msText = res.latencyMs !== undefined ? ` · ${res.latencyMs}ms` : '';
        const autoTip = autoDetected ? '（已自动匹配模型）' : '';
        setStatus(`已保存并通过连接测试${msText}${autoTip}：${cleanModel}`);
        setStatusOk(true);
      } else {
        setStatus(
          res.errorMessage
            ? `连接测试失败（${res.errorMessage}），已保留原配置`
            : '连接测试失败，已保留原配置',
        );
        setStatusOk(false);
      }
    } catch (e) {
      setStatus('保存失败：' + (e as Error).message);
      setStatusOk(false);
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    try {
      await clearByoConfig(secureStoreAdapter);
      setBaseUrl('');
      setApiKey('');
      setModel('');
      setFetchedModels([]);
      setStatus('已清除自定义配置');
      setStatusOk(null);
    } catch (e) {
      setStatus('清除失败：' + (e as Error).message);
      setStatusOk(false);
    }
  };

  return (
    <View testID="screen-settings" style={styles.outer}>
      <View style={styles.column}>
        <View style={[styles.header, { paddingTop: headerTopPad }]}>
          <ScalePressable
            testID="settings-back"
            accessibilityRole="button"
            accessibilityLabel="返回"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={() => navigation.goBack()}
            style={styles.backButton}
            pressedStyle={styles.backPressed}
          >
            <Ionicons name="chevron-back" size={24} color={colors.brandInk} />
          </ScalePressable>
          <Text style={styles.pageTitle}>{SETTINGS_TITLE}</Text>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: scrollBottomPad }]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>教务同步</Text>
            <Text testID="settings-jwxt-status" style={styles.jwxtStatusText}>
              {jwxtStatusText}
            </Text>
            <View style={styles.btnRow}>
              <ScalePressable
                testID="settings-jwxt-login-btn"
                accessibilityRole="button"
                accessibilityLabel="登录教务同步数据"
                onPress={() => navigation.navigate('jwxt_login' as never)}
                containerStyle={styles.btnFlex}
                style={styles.loginButton}
              >
                <Text numberOfLines={1} style={styles.loginButtonText}>
                  登录教务
                </Text>
              </ScalePressable>
              {hasSavedCreds ? (
                <ScalePressable
                  testID="settings-jwxt-clear-creds"
                  accessibilityRole="button"
                  accessibilityLabel="清除已存密码"
                  onPress={() => void handleClearJwxtCreds()}
                  containerStyle={styles.btnFlex}
                  style={styles.secondaryButton}
                >
                  <Text numberOfLines={1} style={styles.secondaryButtonText}>
                    清除密码
                  </Text>
                </ScalePressable>
              ) : null}
            </View>
            <View style={styles.rememberRow}>
              <View style={styles.rememberTextWrap}>
                <Text style={styles.rememberLabel}>自动记住密码</Text>
                <Text style={styles.rememberHint}>
                  {rememberOptin ? '开启后下次免输入' : '关闭则每次手动登录'}
                </Text>
              </View>
              <AnimatedSwitch
                testID="settings-remember-password-switch"
                label="记住密码"
                checked={rememberOptin}
                onToggle={() => void handleToggleRemember()}
              />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>每日提醒</Text>
            <View style={styles.rememberRowNoTop}>
              <View style={styles.rememberTextWrap}>
                <Text style={styles.rememberLabel}>早间简报</Text>
                <Text style={styles.rememberHint}>
                  {`每天 ${String(pushPrefs.morningHour).padStart(2, '0')}:${String(pushPrefs.morningMinute).padStart(2, '0')} 汇总今日安排`}
                </Text>
              </View>
              <AnimatedSwitch
                testID="settings-push-switch"
                label="每日自动推送"
                checked={pushPrefs.enabled}
                onToggle={() => void handleTogglePush()}
              />
            </View>
            <View style={styles.rememberRow}>
              <View style={styles.rememberTextWrap}>
                <Text style={styles.rememberLabel}>课前提醒</Text>
                <Text style={styles.rememberHint}>
                  {`上课前 ${pushPrefs.preClassMinutes} 分钟提醒`}
                </Text>
              </View>
              <AnimatedSwitch
                testID="settings-preclass-switch"
                label="课前15分钟提醒"
                checked={pushPrefs.preClassEnabled}
                onToggle={() => void handleTogglePreClass()}
              />
            </View>
            {pushNotice ? (
              <Text testID="settings-push-notice" style={styles.statusErr}>
                {pushNotice}
              </Text>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>自定义 API</Text>
            <TextInput
              testID="settings-byo-base-url"
              accessibilityLabel="API 地址"
              value={baseUrl}
              onChangeText={setBaseUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="API 地址，如 https://api.openai.com/v1"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
            />
            <TextInput
              testID="settings-byo-api-key"
              accessibilityLabel="API Key"
              value={apiKey}
              onChangeText={setApiKey}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder="API Key"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
            />
            <Pressable
              testID="settings-byo-advanced-toggle"
              accessibilityRole="button"
              onPress={() => setShowAdvancedModel((v) => !v)}
              style={styles.advancedToggle}
            >
              <Text style={styles.advancedToggleText}>
                {model.trim()
                  ? `当前模型：${model.trim()} · ${showAdvancedModel ? '收起' : '切换'}`
                  : showAdvancedModel
                    ? '收起模型设置'
                    : '指定模型（可选，默认自动匹配）'}
              </Text>
              <Ionicons
                name={showAdvancedModel ? 'chevron-up' : 'chevron-down'}
                size={15}
                color={colors.textMuted}
              />
            </Pressable>
            {showAdvancedModel ? (
              <>
                <View style={styles.modelRow}>
                  <TextInput
                    testID="settings-byo-model"
                    accessibilityLabel="模型名称"
                    value={model}
                    onChangeText={setModel}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="留空自动识别"
                    placeholderTextColor={colors.textMuted}
                    style={[styles.input, styles.modelInputFlex]}
                  />
                  <ScalePressable
                    testID="settings-byo-fetch-models"
                    accessibilityRole="button"
                    accessibilityLabel="拉取模型列表"
                    disabled={fetchingModels}
                    onPress={() => void handleFetchModels()}
                    style={[styles.fetchModelBtn, fetchingModels && styles.btnDisabled]}
                  >
                    <Text style={styles.fetchModelBtnText}>
                      {fetchingModels ? '拉取中…' : '获取'}
                    </Text>
                  </ScalePressable>
                </View>
                <View style={styles.modelChipsWrap}>
                  {(fetchedModels.length > 0 ? fetchedModels : PRESET_MODELS).map((m) => {
                    const active = model.trim() === m;
                    return (
                      <Pressable
                        key={m}
                        testID={`model-chip-${m}`}
                        accessibilityRole="button"
                        onPress={() => setModel(m)}
                        style={[styles.modelChip, active && styles.modelChipActive]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.modelChipText, active && styles.modelChipTextActive]}
                        >
                          {m}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}
            <View style={styles.btnRow}>
              <ScalePressable
                testID="settings-byo-save"
                accessibilityRole="button"
                accessibilityLabel="保存并测试连接"
                disabled={saving}
                onPress={() => void handleSave()}
                containerStyle={styles.btnFlex}
                style={[styles.loginButton, saving && styles.pressed]}
              >
                <Text numberOfLines={1} style={styles.loginButtonText}>
                  {saving ? '正在测试连接…' : '保存并测试连接'}
                </Text>
              </ScalePressable>
              <ScalePressable
                testID="settings-byo-clear"
                accessibilityRole="button"
                accessibilityLabel="清除自定义 API"
                onPress={() => void handleClear()}
                containerStyle={styles.btnFlex}
                style={styles.secondaryButton}
              >
                <Text numberOfLines={1} style={styles.secondaryButtonText}>
                  清除
                </Text>
              </ScalePressable>
            </View>
            {status.length > 0 ? (
              <Text
                testID="settings-byo-status"
                style={[
                  styles.statusText,
                  statusOk === true ? styles.statusOk : statusOk === false ? styles.statusErr : null,
                ]}
              >
                {status}
              </Text>
            ) : null}
          </View>
        </ScrollView>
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
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backPressed: {
    opacity: 0.6,
  },
  pageTitle: {
    fontFamily: font.pageTitle.fontFamily,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 40,
    gap: 18,
  },
  section: {
    gap: 10,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.card,
    padding: 16,
    ...shadows.card,
  },
  sectionTitle: {
    fontFamily: font.serifSection.fontFamily,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.32,
    color: colors.textPrimary,
  },
  hintText: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.textMuted,
  },
  input: {
    minHeight: 44,
    backgroundColor: colors.bgPage,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.control,
    paddingHorizontal: 12,
    fontSize: 14,
    color: colors.textPrimary,
  },
  btnRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  btnFlex: {
    flex: 1,
  },
  loginButton: {
    backgroundColor: colors.brandInk,
    borderRadius: radius.control,
    paddingHorizontal: 14,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginButtonText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textInverse,
  },
  secondaryButton: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: '#E5E7E1',
    borderRadius: radius.control,
    paddingHorizontal: 14,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.brandInk,
  },
  statusText: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.textMuted,
  },
  statusOkText: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.stateOk,
  },
  jwxtStatusText: {
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.brandInk,
    fontWeight: '600',
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    marginTop: 2,
    borderTopWidth: 1,
    borderTopColor: '#ECEEE9',
  },
  rememberRowNoTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  rememberTextWrap: {
    flex: 1,
    gap: 2,
  },
  rememberLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  rememberHint: {
    fontSize: 12,
    lineHeight: 18,
    color: colors.textMuted,
  },
  switchHit: {
    width: 52,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchTrack: {
    width: 44,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderColor: '#DCDFD9',
    paddingHorizontal: 2,
    justifyContent: 'center',
  },
  switchTrackOn: {
    backgroundColor: colors.brandInk,
    borderColor: colors.brandInk,
  },
  switchThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.bgSurface,
    ...shadows.card,
  },
  statusOk: {
    color: colors.stateOk,
  },
  statusErr: {
    color: colors.brandSeal,
  },
  pressed: {
    opacity: 0.85,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modelInputFlex: {
    flex: 1,
  },
  fetchModelBtn: {
    height: 44,
    paddingHorizontal: 12,
    borderRadius: radius.control,
    backgroundColor: colors.brandSealSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fetchModelBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.brandSeal,
  },
  modelChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  modelChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderColor: '#E0E3DC',
    maxWidth: '100%',
  },
  modelChipActive: {
    backgroundColor: colors.brandInk,
    borderColor: colors.brandInk,
  },
  modelChipText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  modelChipTextActive: {
    color: colors.textInverse,
    fontWeight: '600',
  },
  btnDisabled: {
    opacity: 0.5,
  },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  advancedToggleText: {
    fontSize: 12.5,
    color: colors.textMuted,
    flexShrink: 1,
  },
});
