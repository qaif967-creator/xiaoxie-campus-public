import type { ExpoConfig } from 'expo/config';

export default ({ config }: { config: ExpoConfig }): ExpoConfig => {
  const isTrialIpHttp = process.env.CAMPUS_TRIAL_IP_HTTP === '1';
  return {
    ...config,
    name: '小獬',
    slug: 'campus-agent',
    scheme: 'campusagent',
    version: '2.6.0',
    orientation: 'portrait',
    userInterfaceStyle: 'light',
    icon: './assets/icon.png',
    extra: {
      trialHttpIpEnabled: isTrialIpHttp,
      defaultServerBaseUrl: isTrialIpHttp ? 'http://43.136.53.73' : '',
    },
    android: {
      package: 'cn.swupl.campusagent',
      versionCode: 17,
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        backgroundColor: '#B23A2E',
      },
      // usesCleartextTraffic=false 与 networkSecurityConfig 由 ./plugins/withCampusNetworkSecurity
      // 在 prebuild 时写进 AndroidManifest（Expo 52 的 android 配置类型不接受该键）
    },
    ios: {
      bundleIdentifier: 'cn.swupl.campusagent',
      buildNumber: '1',
      infoPlist: {
        NSAppTransportSecurity: isTrialIpHttp
          ? {
              NSAllowsArbitraryLoads: false,
              NSExceptionDomains: {
                '43.136.53.73': { NSExceptionAllowsInsecureHTTPLoads: true, NSIncludesSubdomains: false },
              },
            }
          : { NSAllowsArbitraryLoads: false },
      },
    },
    plugins: [
      'expo-sqlite',
      'expo-secure-store',
      'expo-notifications',
      'expo-asset',
      'expo-font',
      // 本地插件：字符串路径由 plugins/withCampusNetworkSecurity.js 提供运行时实现
      ['./plugins/withCampusNetworkSecurity', { isTrialIpHttp }],
      [
        'expo-build-properties',
        {
          android: { minSdkVersion: 24, compileSdkVersion: 34, targetSdkVersion: 34 },
          ios: { deploymentTarget: '15.1' },
        },
      ],
    ],
  };
};
