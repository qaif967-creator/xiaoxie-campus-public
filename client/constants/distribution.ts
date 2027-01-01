/**
 * 安装包分发通道常量（T-018 / R-19、AC-19，PRD 05 §6.7.7）。
 *
 * 正式分发走独立通道（GitHub Release / 官网 / TestFlight），绝不指向试用期内网调试 IP 43.136.53.73。
 * 试用期 IP 仅用于开发联调，与正式分发通道严格隔离。
 */

export const TRIAL_DEBUG_IP = '43.136.53.73'; // 仅试用期内网联调，禁止作为正式分发地址

export const APK_DISTRIBUTION = {
  android: {
    applicationId: 'cn.swupl.campusagent',
    releaseUrl: 'https://github.com/qaif967-creator/campus-agent/releases/latest/download/campus-agent-release.apk',
    channel: 'github-release',
  },
  ios: {
    bundleIdentifier: 'cn.swupl.campusagent',
    channel: 'testflight',
  },
} as const;

/** 正式分发地址是否合规：https 且不含试用调试 IP。 */
export function isDistributionUrlSafe(url: string): boolean {
  return url.startsWith('https://') && !url.includes(TRIAL_DEBUG_IP);
}