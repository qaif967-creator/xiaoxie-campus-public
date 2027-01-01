import { shouldShowBottomTabBar } from '../navigation/navConfig';

export type TabName = 'assistant' | 'schedule' | 'library';

export type StackRouteName =
  | 'MainTabs'
  | 'settings'
  | 'jwxt_login'
  | 'official_link'
  | 'library_doc';

export interface AppSessionState {
  activeTab: TabName;
  draftByTab: Record<TabName, string>;
  keyboardVisible: boolean;
  stackRoute: StackRouteName;
}

export const initialAppSessionState: AppSessionState = {
  activeTab: 'assistant',
  draftByTab: {
    assistant: '',
    schedule: '',
    library: '',
  },
  keyboardVisible: false,
  stackRoute: 'MainTabs',
};

export type AppSessionAction =
  | { type: 'SET_DRAFT'; tab: TabName; text: string }
  | { type: 'CLEAR_DRAFT'; tab: TabName }
  | { type: 'SET_ACTIVE_TAB'; tab: TabName }
  | { type: 'NAVIGATE_STACK'; route: Exclude<StackRouteName, 'MainTabs'> }
  | { type: 'POP_STACK' }
  | { type: 'SET_KEYBOARD_VISIBLE'; visible: boolean };

export function appSessionReducer(
  state: AppSessionState,
  action: AppSessionAction
): AppSessionState {
  switch (action.type) {
    case 'SET_DRAFT':
      return {
        ...state,
        draftByTab: {
          ...state.draftByTab,
          [action.tab]: action.text,
        },
      };
    case 'CLEAR_DRAFT':
      return {
        ...state,
        draftByTab: {
          ...state.draftByTab,
          [action.tab]: '',
        },
      };
    case 'SET_ACTIVE_TAB':
      return {
        ...state,
        activeTab: action.tab,
      };
    case 'NAVIGATE_STACK':
      return {
        ...state,
        stackRoute: action.route,
      };
    case 'POP_STACK':
      return {
        ...state,
        stackRoute: 'MainTabs',
      };
    case 'SET_KEYBOARD_VISIBLE':
      return {
        ...state,
        keyboardVisible: action.visible,
      };
    default:
      return state;
  }
}

export function getCurrentRouteForTabBar(state: AppSessionState): string {
  return state.stackRoute === 'MainTabs' ? state.activeTab : state.stackRoute;
}

export function isBottomTabBarVisible(state: AppSessionState): boolean {
  return shouldShowBottomTabBar(getCurrentRouteForTabBar(state), state.keyboardVisible);
}
