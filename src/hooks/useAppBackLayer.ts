import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { AppBackLayers } from '../lib/appBackNavigation';

export const AppBackLayersContext = createContext<AppBackLayers | null>(null);

// Each nested screen registers the same close action as its own Back button.
// Higher priorities close overlays before returning to their parent screen.
export function useAppBackLayer(enabled: boolean, action: () => void, priority = 10) {
  const layers = useContext(AppBackLayersContext);
  const latest = useRef(action);
  latest.current = action;
  useLayoutEffect(() => {
    if (!enabled || !layers) return;
    return layers.register(priority, () => latest.current());
  }, [enabled, layers, priority]);
}
