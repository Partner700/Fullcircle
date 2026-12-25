const RELEASE_CACHE_KEY = 'full-circle-release-cache-version';
const RELEASE_CACHE_VERSION = '2026-12-25-mirror-safe-v331';

export function prepareFreshReleaseCache() {
  if (typeof window === 'undefined') return;

  try {
    const currentVersion = window.localStorage.getItem(RELEASE_CACHE_KEY);
    if (currentVersion === RELEASE_CACHE_VERSION) return;
    window.localStorage.setItem(RELEASE_CACHE_KEY, RELEASE_CACHE_VERSION);
  } catch {
    // Cache cleanup must still run when a mobile privacy mode blocks storage.
  }

  if (!('caches' in window)) return;

  void window.caches
    .keys()
    .then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((cacheName) => (
            cacheName.startsWith('full-circle-')
            && cacheName !== 'full-circle-public-images-v1'
            && !/^full-circle-target-v(?:17[7-9]|18\d|19\d|[2-9]\d\d|\d{4,})(?:-|$)/.test(cacheName)
          ))
          .map((cacheName) => window.caches.delete(cacheName)),
      ),
    )
    .catch(() => undefined);
}
