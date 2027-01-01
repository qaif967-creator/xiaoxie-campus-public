export type TabRouteName = 'assistant' | 'schedule' | 'library';

export const BRAND_TITLE = '小獬';

export const INITIAL_ROUTE_NAME: TabRouteName = 'assistant';

export const BACK_BEHAVIOR = 'history' as const;

export const UNMOUNT_ON_BLUR = false;

export const FREEZE_ON_BLUR: Record<TabRouteName, boolean> = {
  assistant: false,
  schedule: true,
  library: true,
};

export const CAPSULE_LABEL = '同步 / 设置';

export const SETTINGS_ROUTE_NAME = 'settings';

export const SETTINGS_TITLE = '同步与设置';

export const BOTTOM_TABS: ReadonlyArray<{
  name: TabRouteName;
  label: string;
  title: string;
  testID: string;
}> = [
  { name: 'assistant', label: '小獬', title: '小獬', testID: 'tab-assistant' },
  { name: 'schedule', label: '今日', title: '今日', testID: 'tab-schedule' },
  { name: 'library', label: '资料库', title: '资料库', testID: 'tab-library' },
];

export const TAB_ORDER: readonly TabRouteName[] = BOTTOM_TABS.map((t) => t.name);

export const STACK_ROUTES = ['settings', 'jwxt_login', 'official_link', 'library_doc'] as const;

export function shouldShowBottomTabBar(currentRouteName: string, keyboardVisible: boolean): boolean {
  return currentRouteName !== SETTINGS_ROUTE_NAME && keyboardVisible === false;
}
