// Global profile overlays live outside AppShell but still have first refusal on Back.
export const APP_OVERLAY_BACK_EVENT = 'full-circle:overlay-back';

// The resident's current section, not their browser visit order, determines Back.
export function sectionBackDestination(active: string, navActive: string, home: string): string | null {
  if (active === home) return null;
  if (active === 'tent' && navActive === 'chats') return 'chats';
  if (['game', 'arena', 'story'].includes(active) && navActive === 'games') return 'games';
  return home;
}

type BackAction = () => void;
export function createAppBackLayers() {
  const layers = new Map<symbol, { priority: number; action: BackAction }>();
  return {
    register(priority: number, action: BackAction) {
      const id = Symbol();
      layers.set(id, { priority, action });
      return () => { layers.delete(id); };
    },
    back(): boolean {
      let top: { priority: number; action: BackAction } | undefined;
      for (const layer of layers.values()) {
        if (!top || layer.priority >= top.priority) top = layer;
      }
      if (!top) return false;
      top.action();
      return true;
    },
  };
}
export type AppBackLayers = ReturnType<typeof createAppBackLayers>;

type HistoryPort = Pick<History, 'state' | 'replaceState' | 'pushState'>;
const GUARD = 'fullCircleSectionBackGuard';
const ANCHOR = 'fullCircleSectionBackAnchor';

// One real browser entry catches the native edge/back gesture. All sections
// replace this entry, so switching tabs cannot pile up obsolete destinations.
// Pop re-arms the same slot (including at Home), never an expanding stack.
export function syncAppBackHistory(history: HistoryPort, active: string, home: string, urlFor: (tab: string) => string, rearm = false) {
  const original = history.state && typeof history.state === 'object' ? history.state : {};
  const state = { ...original };
  delete state[GUARD];
  delete state[ANCHOR];
  if (!rearm && original[GUARD] === 1) {
    history.replaceState({ ...state, [GUARD]: 1, fullCircleTab: active }, '', urlFor(active));
    return;
  }
  history.replaceState({ ...state, [ANCHOR]: 1, fullCircleTab: home }, '', urlFor(home));
  history.pushState({ ...state, [GUARD]: 1, fullCircleTab: active }, '', urlFor(active));
}

// Reserve only narrow screen-edge gestures. Interior swipes (e.g. Bible pages)
// and predominantly vertical scrolling retain their existing behavior.
export function isAppBackEdge(x: number, width: number) {
  return x >= 0 && x <= width && (x <= 24 || x >= width - 24);
}
export function appBackSwipeDirection(startX: number, startY: number, endX: number, endY: number, width: number, threshold = 64) {
  if (!isAppBackEdge(startX, width)) return false;
  const inward = startX <= 24 ? endX - startX : startX - endX;
  return inward >= threshold && inward > Math.abs(endY - startY) * 1.5;
}
