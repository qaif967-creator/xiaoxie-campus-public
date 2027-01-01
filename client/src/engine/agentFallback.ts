/**
 * 离线/故障本地模板降级（T-013 / R-14，PRD 05 §5.3 异常分支 + 06 §5）。
 *
 * 断网、超配额、模型故障、凭证拦截 4 类场景一律降级本地模板作答，绝不自动重发云端请求。
 * 纯函数：给定场景与本地数据上下文，返回中文模板答案 + mode_label + 副标题。
 */

export type FallbackScenario = 'offline' | 'quota_exceeded' | 'model_unavailable' | 'credential_blocked';

export interface FallbackContext {
  question?: string;
  dataAsOf?: string | null;
  localSummary?: string | null;
}

export interface FallbackResult {
  scenario: FallbackScenario;
  text: string;
  mode_label: string;
  subtitle: string;
}

const MODE_LABELS: Record<FallbackScenario, string> = {
  offline: '离线·本地作答',
  quota_exceeded: '额度用尽·本地作答',
  model_unavailable: 'AI 暂不可用·本地作答',
  credential_blocked: 'AI 暂不可用·本地作答',
};

const SUBTITLES: Record<FallbackScenario, string> = {
  offline: '当前网络不可用，已用本机数据作答',
  quota_exceeded: '今日 AI 对话额度已用完，已用本机数据作答',
  model_unavailable: 'AI 服务暂时开小差，已用本地数据作答',
  credential_blocked: '为保护隐私已切换本地作答',
};

/** 生成本地模板答案（不含分数明细堆砌，给方向性指引 + 本机已有摘要）。 */
export function localTemplateAnswer(scenario: FallbackScenario, ctx: FallbackContext = {}): FallbackResult {
  const parts: string[] = [];
  parts.push('这个问题我先用本机已同步的数据帮你回答：');
  if (ctx.localSummary) {
    parts.push(ctx.localSummary);
  } else {
    parts.push('你可以到「日程」查看课表与考试安排，到「资料库 · 我的学业」查看成绩、学分进度与毕业审核缺口；公开制度条款可在资料库离线检索。');
  }
  if (ctx.dataAsOf) {
    parts.push(`（数据截至 ${ctx.dataAsOf}，非刚刚同步）`);
  }
  parts.push('如需最新数据，请在网络恢复后手动同步，或点下方「重新提问」。');
  return {
    scenario,
    text: parts.join('\n'),
    mode_label: MODE_LABELS[scenario],
    subtitle: SUBTITLES[scenario],
  };
}

/** 把云端错误码/HTTP 状态映射到降级场景（开流前 JSON 错误信封用）。 */
export function fallbackForError(input: {
  httpStatus?: number;
  code?: string | null;
  reason?: string | null;
  networkError?: boolean;
}): FallbackResult {
  if (input.networkError) return localTemplateAnswer('offline');
  const reason = input.reason ?? '';
  if (reason === 'credential_detected' || reason === 'forbidden_key') {
    return localTemplateAnswer('credential_blocked');
  }
  if (input.code === 'quota_exceeded' || input.httpStatus === 429) {
    return localTemplateAnswer('quota_exceeded');
  }
  return localTemplateAnswer('model_unavailable');
}