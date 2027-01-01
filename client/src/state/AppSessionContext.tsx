import React, { createContext, useContext, useMemo, useReducer } from 'react';
import {
  type AppSessionAction,
  type AppSessionState,
  appSessionReducer,
  initialAppSessionState,
} from './appSessionReducer';

export interface AppSessionContextValue {
  state: AppSessionState;
  dispatch: React.Dispatch<AppSessionAction>;
}

const AppSessionContext = createContext<AppSessionContextValue | null>(null);

export function AppSessionProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(appSessionReducer, initialAppSessionState);
  const value = useMemo(() => ({ state, dispatch }), [state]);

  return <AppSessionContext.Provider value={value}>{children}</AppSessionContext.Provider>;
}

export function useAppSession(): AppSessionContextValue {
  const ctx = useContext(AppSessionContext);
  if (!ctx) {
    throw new Error('useAppSession 必须在 AppSessionProvider 内部调用');
  }
  return ctx;
}
