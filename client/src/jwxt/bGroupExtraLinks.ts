/**
 * B 组纯链接入口补充表与只读守卫（T-014 / R-17、AC-17，PRD 05 §6.6.4）。
 *
 * B 组 8 个 item_key 全部 link_only：只能用户主动用系统浏览器/只读人类页面 WebView 打开，
 * 永远不触发自动抓取或自动 POST（自动 POST 数恒 0）。补充入口集中放本常量，不进 modules_spec 包体。
 */

export interface BExtraLinkEntry {
  gnmkdm: string;
  entry_path: string;
  menu_name: string;
}

export const B_GROUP_ITEM_KEYS = [
  'course_pre_select', 'course_self_select', 'xk_confirm', 'bk_confirm',
  'cx_apply', 'credit_apply', 'major_change_fx', 'thesis_flow',
] as const;

// 固定 8 个 B 组 item_key 全部显式存在（无补充入口的给空数组 []），查表永不出现 undefined
export const B_GROUP_EXTRA_LINKS: Record<string, BExtraLinkEntry[]> = {
  course_pre_select: [],
  course_self_select: [],
  xk_confirm: [],
  bk_confirm: [],
  cx_apply: [],
  credit_apply: [
    { gnmkdm: 'N306115', entry_path: '/dxyyxfrdgl/dxyyxfrdsq_cxDxyyxfrdsqIndex.html', menu_name: '大学英语学分认定申请' },
  ],
  major_change_fx: [
    { gnmkdm: 'N1053', entry_path: '/fxgl/fxbm_cxXsfxbmIndex.html', menu_name: '辅修报名' },
    { gnmkdm: 'N102020', entry_path: '/xjyd/xjydsq_cxXjydsq.html', menu_name: '学籍异动申请' },
  ],
  thesis_flow: [
    { gnmkdm: 'N532520', entry_path: '/xsbysjgl/tmxgsq_cxTmxgsqIndex.html', menu_name: '题目修改申请' },
    { gnmkdm: 'N532541', entry_path: '/xsbysjgl/xslwcc_cxXslwccIndex.html', menu_name: '毕业设计论文查重' },
  ],
};

/** B 组自动抓取/自动 POST 一律硬拒绝（denied_hard），网络请求数恒 0。 */
export function bGroupAutoFetchDecision(itemKey: string): { allowed: false; reason: string } {
  return { allowed: false, reason: 'denied_hard' };
}

export function isBGroupItemKey(itemKey: string): boolean {
  return (B_GROUP_ITEM_KEYS as readonly string[]).includes(itemKey);
}

/** 用户主动点击才打开的完整人类可读 URL（程序绝不代为自动访问）。 */
export function buildBGroupUrl(entry: BExtraLinkEntry): string {
  return `https://njwxt.swupl.edu.cn/jwglxt${entry.entry_path}?gnmkdm=${entry.gnmkdm}&layout=default`;
}

/** 全部 B 组补充入口条目（5 条）。 */
export function allBGroupExtraEntries(): BExtraLinkEntry[] {
  return B_GROUP_ITEM_KEYS.flatMap((k) => B_GROUP_EXTRA_LINKS[k]);
}