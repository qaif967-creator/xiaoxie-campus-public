import { createContext, useContext, useMemo, useState } from 'react';
import type { SectionRoute } from './swipeNavigation';

interface LibrarySectionValue {
  section: SectionRoute;
  setSection: (section: SectionRoute) => void;
}

const LibrarySectionContext = createContext<LibrarySectionValue | null>(null);

/** 资料库分段状态提到主 Tab 层，便于父子手势层协调认领方向并保留切页后的分段。 */
export function LibrarySectionProvider({ children }: { children: React.ReactNode }) {
  const [section, setSection] = useState<SectionRoute>('public');
  const value = useMemo(() => ({ section, setSection }), [section]);
  return (
    <LibrarySectionContext.Provider value={value}>
      {children}
    </LibrarySectionContext.Provider>
  );
}

export function useLibrarySection(): LibrarySectionValue {
  const ctx = useContext(LibrarySectionContext);
  if (!ctx) {
    throw new Error('useLibrarySection 必须在 LibrarySectionProvider 内使用');
  }
  return ctx;
}
