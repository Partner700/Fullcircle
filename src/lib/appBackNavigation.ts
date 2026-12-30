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
const PARENT = 'fullCircleSectionBackParent';
// A history.state marker survives refreshes; a guard from an old document
// does not prove that the current installed web app has a same-document parent.
const DOCUMENT_ID = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

// Each new visible section gets a real, distinct browser entry. Its immediate
// predecessor is the section's logical parent, not an unrelated previous tab.
// Popping re-arms the current entry, so repeated Home Back never grows history.
export function syncAppBackHistory(
  history: HistoryPort, active: string, home: string,
  urlFor: (tab: string, anchor?: boolean) => string,
  rearm = false, parent = home, documentId = DOCUMENT_ID,
) {
  const original = history.state && typeof history.state === 'object' ? history.state : {};
  const state = { ...original };
  delete state[GUARD];
  delete state[ANCHOR];
  delete state[PARENT];
  const guard = { ...state, [GUARD]: documentId, [PARENT]: parent, fullCircleTab: active };
  if (!rearm && original[GUARD] === documentId && original.fullCircleTab === active && original[PARENT] === parent) {
    history.replaceState(guard, '', urlFor(active));
    return;
  }
  // Even on Home the anchor URL differs from the visible dashboard URL.
  // Android/iOS history must have a distinct, same-document destination.
  history.replaceState({ ...state, [ANCHOR]: documentId, fullCircleTab: parent }, '', urlFor(parent, true));
  history.pushState(guard, '', urlFor(active));
}
export function isAppBackAnchor(hash: string) {
  return new URLSearchParams(hash.replace(/^#/, '')).has('fc-back-anchor');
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
