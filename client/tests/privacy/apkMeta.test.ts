import { describe, expect, it } from 'vitest';
import type { ExpoConfig } from 'expo/config';
import appConfig from '../../app.config';
import { APK_DISTRIBUTION, TRIAL_DEBUG_IP, isDistributionUrlSafe } from '../../constants/distribution';

describe('Android APK 元数据与分发通道隔离（AC-19）', () => {
  it('applicationId 与 cn.swupl.campusagent 一致', () => {
    const cfg = appConfig({ config: {} as ExpoConfig });
    expect(cfg.android?.package).toBe('cn.swupl.campusagent');
    expect(cfg.ios?.bundleIdentifier).toBe('cn.swupl.campusagent');
    expect(APK_DISTRIBUTION.android.applicationId).toBe('cn.swupl.campusagent');
    expect(APK_DISTRIBUTION.ios.bundleIdentifier).toBe('cn.swupl.campusagent');
  });

  it('分发 URL 不指向 43.136.53.73', () => {
    expect(TRIAL_DEBUG_IP).toBe('43.136.53.73');
    expect(APK_DISTRIBUTION.android.releaseUrl).not.toContain('43.136.53.73');
    expect(APK_DISTRIBUTION.android.releaseUrl.startsWith('https://')).toBe(true);
    expect(isDistributionUrlSafe(APK_DISTRIBUTION.android.releaseUrl)).toBe(true);
    // 试用 IP 地址一律判不安全
    expect(isDistributionUrlSafe('http://43.136.53.73/app.apk')).toBe(false);
    expect(isDistributionUrlSafe('https://43.136.53.73/app.apk')).toBe(false);
  });
});