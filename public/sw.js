function christmasIconPath(path) { const now=Date.now(); return now>=Date.parse('2026-11-30T23:00:00Z')&&now<Date.parse('2027-01-03T23:00:00Z')?path.replace(/^icons\//,'icons/christmas-'):path; }
// This cache namespace belongs only to the restored Supabase project. Never
// reuse a pre-cutover shell: those bundles still address the restricted
// project and can make an online phone appear permanently offline.
const CACHE_VERSION = 'full-circle-target-v352';
const CACHE_STORAGE_VERSION = 'full-circle-target-v352';
const SHELL_CACHE = `${CACHE_STORAGE_VERSION}-shell`;
const ASSET_CACHE = `${CACHE_STORAGE_VERSION}-assets`;
const PUBLIC_IMAGE_CACHE = 'full-circle-public-images-v1';
const PUBLIC_IMAGE_TTL_MS = 24 * 60 * 60 * 1000;
const PUBLIC_IMAGE_LIMIT = 160;
const publicImageRequests = new Map();
const RECOVERY_MARKER = CACHE_VERSION.split('-v').pop();
const MINIMUM_SAFE_RELEASE = 177;
const RECOVERY_QUERY_KEYS = [
  'fc-asset-recovery',
  'fc-emergency',
  'fc-hard-recovery',
  'fc-recovered',
  'fc-release',
  'fc-repair',
  'fc-worker',
];
const NAVIGATION_FALLBACK_DELAY_MS = 2_500;
const NAVIGATION_MIRROR_DELAY_MS = 800;
const MOBILE_DATA_FALLBACK_DELAY_MS = 3_000;
const SECONDARY_MIRROR_DELAY_MS = 1_200;
const NETWORK_ATTEMPT_TIMEOUT_MS = 18_000;
// Immutable CDN backup must be staged and verified for every release.
const IMMUTABLE_RELEASE_VERSION = 352;
const IMMUTABLE_RELEASE_BASE = 'https://cdn.jsdelivr.net/gh/Partner700/Fullcircle@470535fdcdb25521a133aacedd67eeb9dcd33732/dist/';
// The CDN snapshots have identical assets, manifest and index blob hashes.
const IMMUTABLE_RELEASE_SHELL = 'https://cdn.jsdelivr.net/gh/Partner700/Fullcircle@470535fdcdb25521a133aacedd67eeb9dcd33732/dist/release-shell.txt';
// On the GitHub installation, PartnerTAI is an independent recovery route.
// Do not send a failed GitHub request back to the same GitHub host.
const PAGES_RELEASE_BASE = 'https://tnsorganization.github.io/Full-Circle/';
const PARTNER_RELEASE_BASE = 'https://fullcircle.partnertai.com/';
const MOBILE_DATA_FALLBACK_BASES = [
  new URL(self.registration.scope).origin === new URL(PAGES_RELEASE_BASE).origin
    ? PARTNER_RELEASE_BASE : PAGES_RELEASE_BASE,
  IMMUTABLE_RELEASE_BASE,
];

const NOTIFICATION_SYMBOLS = {
  message: 'notification-symbols/message.svg',
  direct_message: 'notification-symbols/message.svg',
  message_mention: 'notification-symbols/message.svg',
  tent_join_request: 'notification-symbols/message.svg',
  audio_call: 'notification-symbols/call.svg',
  award: 'notification-symbols/award.svg',
  arena: 'notification-symbols/arena.svg',
  streak: 'notification-symbols/streak.svg',
  relic: 'notification-symbols/relic.svg',
  reward: 'notification-symbols/relic.svg',
  treasure: 'notification-symbols/relic.svg',
  purchase: 'notification-symbols/payment.svg',
  payment: 'notification-symbols/payment.svg',
  economy: 'notification-symbols/payment.svg',
  challenge: 'notification-symbols/challenge.svg',
  dove_question: 'notification-symbols/challenge.svg',
  mine: 'notification-symbols/challenge.svg',
  quiz: 'notification-symbols/challenge.svg',
  quiz_release: 'notification-symbols/challenge.svg',
  weekly_quiz_reminder: 'notification-symbols/challenge.svg',
  scripture_alarm: 'notification-symbols/challenge.svg',
  scripture: 'notification-symbols/reading.svg',
  reading: 'notification-symbols/reading.svg',
};

function scopedUrl(path) {
  const value = String(path || '');
  const scope = new URL(self.registration.scope);
  if (/^https?:\/\//i.test(value)) return new URL(value).href;
  if (value.startsWith(scope.pathname)) return new URL(value, scope.origin).href;
  return new URL(value.replace(/^\/+/, ''), scope).href;
}

function notificationSymbol(type) {
  const key = String(type || '').toLowerCase();
  if (key === 'arena' || key.startsWith('arena_')) return scopedUrl('notification-symbols/arena.svg');
  return scopedUrl(NOTIFICATION_SYMBOLS[key] || 'notification-symbols/reading.svg');
}

function isFullCircleCache(cacheName) {
  return cacheName.startsWith('full-circle-');
}

async function clearRetiredFullCircleCaches() {
  const cacheNames = await caches.keys();
  // Keep only the active release and the immediately preceding release,
  // which may still be open in another tab. Accumulated older caches can
  // otherwise exhaust iOS storage and leak outdated CSS into a new install.
  const previousRelease = Number(RECOVERY_MARKER) - 1;
  const retiredCacheNames = cacheNames.filter((cacheName) => {
    if (!isFullCircleCache(cacheName)) return false;
    if (cacheName === SHELL_CACHE || cacheName === ASSET_CACHE || cacheName === PUBLIC_IMAGE_CACHE) return false;
    const match = /^full-circle-target-v(\d+)-(?:shell|assets)$/.exec(cacheName);
    return !match || Number(match[1]) < previousRelease;
  });
  await Promise.all(
    retiredCacheNames.map((cacheName) => caches.delete(cacheName)),
  );
  return retiredCacheNames;
}

async function clearAllFullCircleCaches() {
  const cacheNames = await caches.keys();
  const fullCircleCacheNames = cacheNames.filter(isFullCircleCache);
  await Promise.all(fullCircleCacheNames.map((cacheName) => caches.delete(cacheName)));
  lastWarmAt = 0;
  latestShell = null;
  return fullCircleCacheNames;
}

function wait(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

// The HTML's compatibility helpers do not run in a service worker.
// Implement these locally for Android WebViews without Promise.any/allSettled.
function settleReleaseProbes(promises) {
  return Promise.all(promises.map(promise => Promise.resolve(promise).then(
    value => ({ status: 'fulfilled', value }),
    reason => ({ status: 'rejected', reason })
  )));
}
function firstSuccessfulRelease(promises) {
  return new Promise((resolve, reject) => {
    let failed = 0;
    if (!promises.length) { reject(new Error('No release routes.')); return; }
    promises.forEach(promise => Promise.resolve(promise).then(resolve, error => {
      if (++failed === promises.length) reject(error);
    }));
  });
}

async function fetchWithDeadline(request, options = {}, timeoutMs = NETWORK_ATTEMPT_TIMEOUT_MS) {
  const controller = new AbortController();
  const signal = options && options.signal;
  let timedOut = false;
  const abort = () => controller.abort();
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  }
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(request, { ...options, signal: controller.signal });
    // fetch resolves at headers. Validate that the complete release body can be
    // read before choosing this route and aborting a potentially healthy copy.
    if (response.body) await response.clone().arrayBuffer();
    return response;
  } catch (error) {
    if (timedOut) throw new Error('The network request timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener('abort', abort);
  }
}

function fallbackReleaseUrl(requestOrUrl, fallbackBase) {
  const requestedUrl = new URL(
    typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url,
    self.registration.scope,
  );
  const scopePath = new URL(self.registration.scope).pathname;
  const relativePath = requestedUrl.pathname.startsWith(scopePath)
    ? requestedUrl.pathname.slice(scopePath.length)
    : requestedUrl.pathname.replace(/^\/+/, '');
  const file = relativePath || 'index.html';
  const target = new URL(fallbackBase === IMMUTABLE_RELEASE_BASE && file === 'index.html' ? IMMUTABLE_RELEASE_SHELL : file, fallbackBase);
  target.search = requestedUrl.search;
  return target.href;
}

async function fetchMobileDataFallback(requestOrUrl, signal, minimumDocumentRelease) {
  return new Promise((resolve, reject) => {
    const fallbackBases = MOBILE_DATA_FALLBACK_BASES.filter(base => base !== self.registration.scope);
    const controllers = fallbackBases.map(() => new AbortController());
    let finished = false;
    let started = 0;
    let failures = 0;
    let secondaryTimer;
    const abortAll = () => controllers.forEach((controller) => controller.abort());
    const cleanup = () => {
      clearTimeout(secondaryTimer);
      if (signal) signal.removeEventListener('abort', abortAll);
    };
    const succeed = (winner, response) => {
      if (finished) return;
      finished = true;
      cleanup();
      controllers.forEach((controller, index) => { if (index !== winner) controller.abort(); });
      resolve(response);
    };
    const fail = () => {
      failures += 1;
      if (started < fallbackBases.length) start(started);
      if (!finished && started === fallbackBases.length && failures === started) {
        finished = true;
        cleanup();
        reject(new Error('Every independent release copy is unavailable.'));
      }
    };
    const start = (index) => {
      if (finished || index >= fallbackBases.length || index < started) return;
      started = index + 1;
      const fallbackBase = fallbackBases[index];
      const fallbackUrl = fallbackReleaseUrl(requestOrUrl, fallbackBase);
      fetchWithDeadline(fallbackUrl, { mode: 'cors', cache: 'no-store', signal: controllers[index].signal }).then(async (response) => {
        response = await normalizePinnedDocument(response, fallbackUrl);
        if (await validReleaseResponse(response, requestOrUrl, minimumDocumentRelease)) succeed(index, response);
        else fail();
      }, fail).catch(fail);
    };
    if (signal) {
      if (signal.aborted) abortAll();
      else signal.addEventListener('abort', abortAll, { once: true });
    }
    start(0);
    secondaryTimer = setTimeout(() => start(1), SECONDARY_MIRROR_DELAY_MS);
  });
}

// jsDelivr serves the verified immutable index as text/plain. Only this
// exact trusted document may be normalized; never accept arbitrary text pages.
async function normalizePinnedDocument(response, url) {
  const target = new URL(url);
  if (!response.ok || target.origin + target.pathname !== IMMUTABLE_RELEASE_SHELL
      || !/^text\/plain(?:;|$)/i.test(response.headers.get('content-type') || '')) return response;
  const html = await response.clone().text();
  if (releaseDocumentVersion(html) !== IMMUTABLE_RELEASE_VERSION || !/id=["']root["']/.test(html)) return response;
  const headers = new Headers(response.headers);
  for (const name of ['content-length', 'content-encoding', 'transfer-encoding']) headers.delete(name);
  headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(html, { status: response.status, headers });
}

async function validReleaseResponse(response, requestOrUrl, minimumDocumentRelease = MINIMUM_SAFE_RELEASE) {
  const path = new URL(typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url, self.registration.scope).pathname;
  const contentType = response.headers.get('content-type') || '';
  const documentRequest = (typeof requestOrUrl !== 'string' && requestOrUrl && requestOrUrl.mode === 'navigate')
    || /\.html?$/i.test(path);
  if (!response.ok) return false;
  // A document navigation must never render a JavaScript or CSS response as
  // text. It must also contain this release's marker: generic CDN, proxy and
  // hosting error pages are HTML too, but are never valid application shells.
  if (documentRequest) {
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) return false;
    try {
      const html = await response.clone().text();
      return releaseDocumentVersion(html) >= minimumDocumentRelease && /id=["']root["']/.test(html);
    } catch {
      return false;
    }
  }
  // Some hosts serve their SPA HTML for missing chunks. Require the actual
  // browser MIME for executable/style assets so markup can never become code.
  if (/\.(?:js|mjs)$/i.test(path)) return /(?:java|ecma)script/i.test(contentType);
  if (/\.css$/i.test(path)) return /text\/css/i.test(contentType);
  if (/\.json$/i.test(path)) return /application\/(?:json|manifest\+json)/i.test(contentType);
  if (/\.(?:png|jpe?g|gif|webp|svg)$/i.test(path)) return /image\//i.test(contentType);
  return !/text\/html/i.test(contentType);
}

function releaseDocumentVersion(html) {
  const tags = String(html || '').match(/<meta\b[^>]*>/gi) || [];
  const releaseTag = tags.find((tag) => /\bname=["']full-circle-release["']/i.test(tag));
  const release = releaseTag && releaseTag.match(/\bcontent=["'](\d+)["']/i);
  return release ? Number(release[1]) : 0;
}

function isRecoveryNavigation(url) {
  const target = new URL(url, self.registration.scope);
  return RECOVERY_QUERY_KEYS.some((key) => target.searchParams.has(key));
}

function isReleaseAssetPath(pathname) {
  return /\/assets\//i.test(pathname)
    || /\.(?:js|mjs|css|json|map|png|jpe?g|gif|webp|svg|woff2?|ttf|otf)$/i.test(pathname);
}

function localReleaseResponse(response, requestOrUrl) {
  const requestedUrl = new URL(typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url, self.registration.scope).href;
  if (!response.url || response.url === requestedUrl) return response;
  // A fetched mirror URL becomes the base for module imports unless removed.
  // Re-wrap cached responses too: older workers stored that foreign base URL.
  // The body is already decoded by fetch, so discard transport-only headers.
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.delete('transfer-encoding');
  const pathname = new URL(requestedUrl).pathname;
  if (/\.js$/i.test(pathname)) headers.set('content-type', 'text/javascript; charset=utf-8');
  else if (/\.css$/i.test(pathname)) headers.set('content-type', 'text/css; charset=utf-8');
  else if (/\.json$/i.test(pathname)) headers.set('content-type', 'application/json; charset=utf-8');
  else if (/\.html?$/i.test(pathname)) headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function fetchReleaseWithFallback(requestOrUrl, options = {}) {
  const { minimumDocumentRelease, hedgeDelay = MOBILE_DATA_FALLBACK_DELAY_MS, ...fetchOptions } = options;
  return new Promise((resolve, reject) => {
    const controllers = [new AbortController(), new AbortController()];
    let finished = false;
    let fallbackStarted = false;
    let failures = 0;
    const complete = async (index, response) => {
      if (finished) return;
      const valid = await validReleaseResponse(response, requestOrUrl, minimumDocumentRelease);
      if (finished) return;
      if (!valid) {
        failed(index);
        return;
      }
      finished = true;
      clearTimeout(hedgeTimer);
      controllers[1 - index].abort();
      resolve(localReleaseResponse(response, requestOrUrl));
    };
    const startFallback = () => {
      if (finished || fallbackStarted) return;
      fallbackStarted = true;
      fetchMobileDataFallback(requestOrUrl, controllers[1].signal, minimumDocumentRelease).then(
        (response) => complete(1, response).catch(() => failed(1)), () => failed(1),
      );
    };
    const failed = (index) => {
      if (finished) return;
      failures += 1;
      if (index === 0) startFallback();
      if (failures === 2) {
        finished = true;
        clearTimeout(hedgeTimer);
        reject(new Error('The primary and mobile-data release copies are unavailable.'));
      }
    };
    const hedgeTimer = setTimeout(startFallback, hedgeDelay);
    fetchWithDeadline(requestOrUrl, { ...fetchOptions, signal: controllers[0].signal }).then(
      (response) => complete(0, response).catch(() => failed(0)), () => failed(0),
    );
  });
}

async function cacheRead(read) {
  // Safari storage can be unavailable or stalled. It must not block the network.
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(read).catch(() => null),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), 200); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function safeCachePut(cacheName, url, response) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(url, response);
  } catch {
    // Quota and private-browsing failures must never discard a valid response.
  }
}

function keepAlive(event, promise) {
  const settled = promise.catch(() => undefined);
  if (event) event.waitUntil(settled);
}

async function readReleaseManifest() {
  // Read this host's manifest: another host may use different build hashes.
  const manifestUrl = scopedUrl('release-manifest.json');
  const response = await fetchReleaseWithFallback(manifestUrl, { cache: 'no-cache' });
  if (!response.ok) throw new Error('Release manifest is unavailable.');
  return response.json();
}

function filesForEntry(manifest, entryKey, visited) {
  if (!entryKey || visited.has(entryKey)) return [];
  visited.add(entryKey);
  const entry = manifest[entryKey];
  if (!entry) return [];
  const files = [entry.file, ...(entry.assets || [])].filter(Boolean);
  for (const importedKey of entry.imports || []) {
    files.push(...filesForEntry(manifest, importedKey, visited));
  }
  return files;
}

function criticalReleaseFiles(manifest) {
  return [...new Set(filesForEntry(manifest, 'index.html', new Set()))];
}

let warming = null;
let lastWarmAt = 0;
function warmAppShell() {
  if (warming) return warming;
  if (lastWarmAt && Date.now() - lastWarmAt < 300_000) return Promise.resolve();
  warming = (async () => {
    const manifest = await readReleaseManifest();
    const files = ['offline.html', 'manifest.webmanifest', ...criticalReleaseFiles(manifest)];
    // Two background fetches at most, and never fetch already-cached chunks.
    let next = 0;
    const fill = async () => {
      while (next < files.length) {
        const file = files[next++];
        const url = scopedUrl(file);
        if (await cacheRead(() => caches.match(url, { ignoreVary: true }))) continue;
        try {
          const response = await fetchReleaseWithFallback(url, { minimumDocumentRelease: Number(RECOVERY_MARKER) });
          await safeCachePut(file.startsWith('assets/') ? ASSET_CACHE : SHELL_CACHE, url, response);
        } catch {
          // Normal requests can fill a partially warmed cache later.
        }
      }
    };
    await Promise.all([fill(), fill()]);
    lastWarmAt = Date.now();
  })().catch(() => undefined).finally(() => { warming = null; });
  return warming;
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // An updating worker must not destroy the last working app before it can
    // prove that the new shell is reachable. Retain offline-capable caches
    // during carrier outages; clean the retired set after a current shell
    // is already verified and cached.
    const currentShellReady = Boolean(await cachedAppShell().catch(() => null));
    const retiredCaches = currentShellReady
      ? await clearRetiredFullCircleCaches().catch(() => [])
      : [];
    if (self.registration.navigationPreload) {
      await self.registration.navigationPreload.disable().catch(() => undefined);
    }
    await self.clients.claim();

    // Only clients carrying a retired release are refreshed. A normal worker
    // update never interrupts an active quiz or draft.
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    await Promise.all(windowClients.map(async (client) => {
      if (retiredCaches.length > 0) await recoverFallbackClient(client);
      client.postMessage({
        type: 'FULL_CIRCLE_RECOVERY_READY',
        worker: CACHE_VERSION,
        retiredReleaseRemoved: retiredCaches.length > 0,
      });
    }));
  })());
});

async function recoverFallbackClient(client) {
  if (!client || typeof client.navigate !== 'function') return;
  try {
    const target = new URL(client.url);
    if (target.origin !== self.location.origin) return;
    const scopePath = new URL(self.registration.scope).pathname;
    if (
      !target.pathname.startsWith(scopePath)
      || target.pathname.endsWith('/offline.html')
      || isReleaseAssetPath(target.pathname)
    ) {
      target.pathname = scopePath;
      target.search = '';
      target.hash = '';
    }
    target.searchParams.set('fc-worker', RECOVERY_MARKER);
    target.searchParams.set('fc-recovered-at', String(Date.now()));
    await client.navigate(target.href);
  } catch {
    // A closed fallback tab must not affect recovery for other clients.
  }
}

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  } else if (event.data.type === 'CLEAR_CACHES') {
    event.waitUntil(clearAllFullCircleCaches().catch(() => undefined));
  } else if (event.data.type === 'CLEAR_RETIRED_CACHES') {
    event.waitUntil(clearRetiredFullCircleCaches().catch(() => undefined));
  } else if (event.data.type === 'RESET_APP_SHELL') {
    // An explicit retry may occur on a broken mobile connection. Preserve
    // the last verified shell while attempting to refill missing assets.
    lastWarmAt = 0;
    event.waitUntil(discoverLatestShell(true).then(() => warmAppShell()));
  } else if (event.data.type === 'WARM_APP_SHELL') {
    // Warm only the entry shell. Fetching every lazy game and admin screen at
    // launch can saturate a mobile connection and delay the screen being used.
    event.waitUntil(warmAppShell());
  } else if (event.data.type === 'OFFLINE_FALLBACK_VISIBLE') {
    event.waitUntil((async () => {
      await warmAppShell();
      if (await discoverLatestShell(true)) await recoverFallbackClient(event.source);
    })());
  } else if (event.data.type === 'GET_CACHE_STATUS') {
    event.waitUntil((async () => {
      const cacheNames = await caches.keys();
      if (event.source) event.source.postMessage({ type: 'CACHE_STATUS', status: { cacheNames, worker: CACHE_VERSION } });
    })());
  }
});

async function cachedAppShell() {
  // A cached document is safe only when its stylesheet and scripts belong to
  // this same service-worker release. Never serve an old shell from a retired
  // cache: older index.html can otherwise request missing or mismatched chunks.
  return cacheRead(async () => {
    const cache = await caches.open(SHELL_CACHE);
    const response = (await cache.match(scopedUrl('index.html'), { ignoreVary: true }))
      || (await cache.match(scopedUrl(''), { ignoreVary: true }));
    if (!response || !await validReleaseResponse(response, scopedUrl('index.html'), Number(RECOVERY_MARKER) - 1)) return null;
    return localReleaseResponse(response, scopedUrl('index.html'));
  });
}

// Discover the newest reachable, complete startup release before serving it.
const RELEASE_PROBE_MS = 8000;
// A complete body, not only headers, is required. Six seconds is too
// little for the main bundle on a congested cellular network.
const RELEASE_ASSET_MS = NETWORK_ATTEMPT_TIMEOUT_MS;
const VERIFIED_SHELL_GRACE_MS = 800;
const RELEASE_PROBE_INTERVAL_MS = 30000;
let latestShell = null;
let lastProbeAt = 0;
let releaseDiscovery = null;

function trustedReleaseBases() {
  return [...new Set([self.registration.scope, ...MOBILE_DATA_FALLBACK_BASES])];
}
async function fetchFromReleaseBase(base, file, timeout = RELEASE_ASSET_MS) {
  const url = new URL(base === IMMUTABLE_RELEASE_BASE && file === 'index.html' ? IMMUTABLE_RELEASE_SHELL : file, base).href;
  const response = await normalizePinnedDocument(await fetchWithDeadline(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error' }, timeout), url);
  if (!await validReleaseResponse(response, scopedUrl(file))) throw new Error('Invalid release file: ' + file);
  return response;
}
function stylesheetVersion(css) {
  const match = /--full-circle-release-style\s*:\s*["']?(\d+)["']?/.exec(css);
  return match ? Number(match[1]) : 0;
}
async function probeRelease(base) {
  const response = await fetchFromReleaseBase(base, 'index.html', RELEASE_PROBE_MS);
  const html = await response.clone().text();
  const release = releaseDocumentVersion(html);
  if (release < Number(RECOVERY_MARKER) - 1) throw new Error('Retired release');
  return { base, html, response, release };
}
async function verifyReleaseCandidate(candidate, refreshAssets = false) {
  const manifest = await (await fetchFromReleaseBase(candidate.base, 'release-manifest.json')).json();
  const entry = manifest['index.html'];
  if (!entry || !entry.file || !candidate.html.includes('./' + entry.file)) throw new Error('Manifest and release shell disagree');
  const files = new Set();
  const visited = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const item = manifest[key];
    if (!item || !item.file) throw new Error('Incomplete entry graph');
    for (const file of [item.file, ...(item.assets || []), ...(item.css || [])]) {
      if (!/^assets\/[A-Za-z0-9_.-]+$/.test(file)) throw new Error('Invalid release asset path');
      files.add(file);
    }
    for (const dependency of item.imports || []) visit(dependency);
  }
  visit('index.html');
  const cssPath = 'full-circle-release.css?v=' + candidate.release;
  if (!candidate.html.includes(cssPath)) throw new Error('Stylesheet release mismatch');
  const css = await fetchFromReleaseBase(candidate.base, cssPath);
  if (stylesheetVersion(await css.clone().text()) !== candidate.release) throw new Error('Stylesheet marker mismatch');
  const assets = [...files];
  let next = 0;
  // Cache immutable startup dependencies before publishing a new shell.
  const fill = async () => {
    while (next < assets.length) {
      const file = assets[next++];
      const url = scopedUrl(file);
      const cached = await cacheRead(async () => (await caches.open(ASSET_CACHE)).match(url, { ignoreVary: true }));
      if (!refreshAssets && cached && await validReleaseResponse(cached, url)) continue;
      const response = candidate.base === self.registration.scope
        ? await fetchReleaseWithFallback(url)
        : await fetchFromReleaseBase(candidate.base, file);
      await cacheRead(() => safeCachePut(ASSET_CACHE, url, localReleaseResponse(response, url)));
    }
  };
  await Promise.all([fill(), fill()]);
  await cacheRead(() => safeCachePut(ASSET_CACHE, scopedUrl(cssPath), localReleaseResponse(css, scopedUrl(cssPath))));
}
async function discoverLatestShell(force = false) {
  if (releaseDiscovery) return (await releaseDiscovery)?.clone();
  if (!force && latestShell && Date.now() - lastProbeAt < RELEASE_PROBE_INTERVAL_MS) return latestShell.response.clone();
  releaseDiscovery = (async () => {
    const cached = await cachedAppShell();
    if (cached) {
      const release = releaseDocumentVersion(await cached.clone().text());
      if (!latestShell || latestShell.release < release) latestShell = { release, response: cached };
    }
    const results = await settleReleaseProbes(trustedReleaseBases().map(probeRelease));
    const candidates = results.filter(result => result.status === 'fulfilled').map(result => result.value).sort((a,b) => b.release-a.release);
    for (const candidate of candidates) {
      if (latestShell && candidate.release < latestShell.release) break;
      if (latestShell && !force && candidate.release === latestShell.release) {
        if (candidate.base !== self.registration.scope || candidate.html === await latestShell.response.clone().text()) continue;
      }
      try {
        await verifyReleaseCandidate(candidate, force);
        const response = localReleaseResponse(candidate.response, scopedUrl('index.html'));
        latestShell = { release: candidate.release, response };
        await cacheRead(() => safeCachePut(SHELL_CACHE, scopedUrl('index.html'), response.clone()));
        break;
      } catch {
        // A partially published release must not replace the working copy.
      }
    }
    lastProbeAt = Date.now();
    return latestShell?.response || null;
  })().finally(() => { releaseDiscovery = null; });
  return (await releaseDiscovery)?.clone();
}
async function networkFirstNavigation(request, event) {
  const force = isRecoveryNavigation(request.url);
  const networkRequest = discoverLatestShell(force);
  keepAlive(event, networkRequest);
  try {
    // A normal launch should not sit behind a slow mirror probe if a current,
    // previously checked shell is available. Discovery continues in the
    // background; an explicit repair still waits for network verification.
    const network = networkRequest.catch(() => null);
    const response = force ? await network : await Promise.race([
      network,
      wait(VERIFIED_SHELL_GRACE_MS).then(async () => {
        const cached = await cachedAppShell();
        if (!cached) return network;
        return cached;
      }),
    ]);
    if (response) return response;
  } catch {}
  const recovered = await cachedAppShell();
  if (recovered) return recovered;
  const offline = await cacheRead(() => caches.match(scopedUrl('offline.html'), { ignoreVary: true }));
  return offline ? localReleaseResponse(offline, scopedUrl('offline.html')) : emergencyRecoveryResponse();
}

function emergencyRecoveryResponse() {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0f2037"><title>Full Circle</title><style>html,body{min-height:100%;margin:0;background:#0f2037;color:#fff;font-family:system-ui,-apple-system,sans-serif}main{min-height:100vh;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:24px;text-align:center}div{width:min(100%,360px)}button{margin-top:18px;border:0;border-radius:8px;padding:12px 18px;background:#ffd83d;color:#0f2037;font:800 14px system-ui}</style></head><body><main><div><h1 style="font-size:18px">Full Circle is reconnecting.</h1><p style="color:#cbd5e1;font-size:13px;line-height:1.5">Your account and progress are safe.</p><button id="retry" type="button">Try Again</button><p><a style="color:#dde3ff" href="${new URL(self.registration.scope).origin === new URL(PAGES_RELEASE_BASE).origin ? PARTNER_RELEASE_BASE : PAGES_RELEASE_BASE}">Open alternate Full Circle link</a></p></div></main><script>document.getElementById('retry').onclick=async function(){this.disabled=true;this.textContent='Reconnecting...';try{if(navigator.serviceWorker){var reg=await navigator.serviceWorker.getRegistration();if(reg)await Promise.race([reg.update().catch(function(){}),new Promise(function(resolve){setTimeout(resolve,3000)})]);if(reg&&reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'})}}catch(e){}var target=new URL('./',location.href);target.searchParams.set('fc-emergency','${RECOVERY_MARKER}');target.searchParams.set('ts',String(Date.now()));location.replace(target.href)};<\/script></body></html>`;
  return new Response(html, {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function versionedStylesheet(request, event) {
  const params = new URL(request.url).searchParams;
  // Release 331's original HTML generates fc-style=<release>-<timestamp>
  // on CSS retry. Keep those installed clients working without accepting
  // an unversioned stylesheet or a mismatched release.
  const legacyRetry = /^(\d+)-\d+$/.exec(params.get('fc-style') || '');
  const version = Number(params.get('v') || legacyRetry?.[1]);
  if (!Number.isInteger(version) || version < MINIMUM_SAFE_RELEASE) return new Response('', { status: 503 });
  const cacheKey = scopedUrl('full-circle-release.css?v=' + version);
  const matches = async response => response && await validReleaseResponse(response, cacheKey) && stylesheetVersion(await response.clone().text()) === version;
  const cached = await cacheRead(async () => (await caches.open(ASSET_CACHE)).match(cacheKey, { ignoreVary: true }));
  if (await matches(cached)) return localReleaseResponse(cached, request);
  try {
    const response = await firstSuccessfulRelease(trustedReleaseBases().map(async base => {
      const response = await fetchFromReleaseBase(base, 'full-circle-release.css?v=' + version);
      if (!await matches(response)) throw new Error('Incorrect stylesheet release');
      return localReleaseResponse(response, request);
    }));
    keepAlive(event, safeCachePut(ASSET_CACHE, cacheKey, response.clone()));
    return response;
  } catch { return new Response('', { status: 503, headers: { 'content-type': 'text/css' } }); }
}
async function cacheFirstAsset(request, event) {
  // Look in this release's cache only. Global caches.match() could return
  // last month's CSS for the stable full-circle-release.css URL; React then
  // refuses to mount because the release marker does not match.
  const cached = await cacheRead(async () => {
    const cache = await caches.open(ASSET_CACHE);
    return cache.match(request, { ignoreSearch: true, ignoreVary: true });
  });
  if (cached && await validReleaseResponse(cached, request)) return localReleaseResponse(cached, request);
  const response = await fetchReleaseWithFallback(request);
  keepAlive(event, safeCachePut(ASSET_CACHE, request, response.clone()));
  return response;
}

async function cacheFirstShellFile(request, event) {
  const cached = await cacheRead(async () => {
    const cache = await caches.open(SHELL_CACHE);
    return cache.match(request, { ignoreSearch: true, ignoreVary: true });
  });
  if (cached) return localReleaseResponse(cached, request);
  const response = await fetchReleaseWithFallback(request);
  keepAlive(event, safeCachePut(SHELL_CACHE, request, response.clone()));
  return response;
}

// Only immutable, publicly readable image objects from the production bucket.
function isCacheablePublicImage(request, url) {
  return request.method === 'GET' && url.origin === 'https://ovusyeqbmtvfcrlflrbf.supabase.co'
    && request.destination === 'image' && !url.search && !request.headers.has('range')
    && !request.headers.has('authorization')
    && /^\/storage\/v1\/object\/public\/avatars\/(?:[^/]+\/)*[^/]+-\d{10,}(?:-fc-opt-v1-[a-f0-9]+)?\.(?:webp|png|jpe?g)$/i.test(url.pathname);
}

async function cacheFirstPublicImage(request) {
  const key = request.url;
  const existing = publicImageRequests.get(key);
  if (existing) return (await existing).clone();
  const work = (async () => {
    const cache = await caches.open(PUBLIC_IMAGE_CACHE).catch(() => null);
    if (cache) {
      const cached = await cache.match(key).catch(() => null);
      if (cached && Date.now() - Number(cached.headers.get('x-fc-cached-at')) < PUBLIC_IMAGE_TTL_MS) return cached;
    }
    // Read public assets without authentication. Cache only verified image responses;
    // never cache errors, authenticated downloads, or opaque responses.
    let response;
    try {
      response = await fetch(key, { mode: 'cors', credentials: 'omit' });
    } catch {
      return fetch(request);
    }
    if (!response.ok || !/^image\//i.test(response.headers.get('content-type') || '')) return response;
    if (!cache) return response;
    try {
      const body = await response.clone().arrayBuffer();
      const stored = new Response(body, { headers: { 'content-type': response.headers.get('content-type') || 'image/webp', 'x-fc-cached-at': String(Date.now()) } });
      await cache.put(key, stored.clone());
      const keys = await cache.keys();
      if (keys.length > PUBLIC_IMAGE_LIMIT) await Promise.all(keys.slice(0, keys.length - PUBLIC_IMAGE_LIMIT).map(k => cache.delete(k)));
      return stored;
    } catch { return response; }
  })();
  publicImageRequests.set(key, work);
  try { return (await work).clone(); }
  finally { if (publicImageRequests.get(key) === work) publicImageRequests.delete(key); }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (isCacheablePublicImage(request, url)) {
    event.respondWith(cacheFirstPublicImage(request));
    return;
  }
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Public information and legal documents must reach the network directly,
    // not be replaced by the recovered authenticated SPA shell.
    const publicPages = ['about.html', 'privacy.html', 'terms.html'];
    if (publicPages.some(page => url.pathname === new URL(page, self.registration.scope).pathname)) return;
    event.respondWith(networkFirstNavigation(request, event));
    return;
  }

  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;
  if (url.pathname.endsWith('/full-circle-release.css')) {
    event.respondWith(versionedStylesheet(request, event));
  } else if (/\/assets\/[^/]+-[A-Za-z0-9_-]+\.(?:js|css|png|jpe?g|webp|svg|woff2?)$/i.test(url.pathname)) {
    event.respondWith(cacheFirstAsset(request, event));
  } else if (url.pathname.includes('/icons/')) {
    event.respondWith(cacheFirstShellFile(request, event));
  }
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  try {
    const data = event.data.json();
    const title = data.title || 'Full Circle';
    const notificationType = String(data.type || data.notification_type || '').toLowerCase();
    const isScriptureAlarm = notificationType === 'scripture_alarm';
    const isAudioCall = notificationType === 'audio_call';
    const arenaRoom = notificationType==='arena_live' && typeof data.metadata?.room_id==='string' ? data.metadata.room_id : null;
    const arenaUrl = arenaRoom ? new URL(safeAppNavigationUrl(data.url)) : null;
    if(arenaUrl){arenaUrl.hash=new URLSearchParams({'fc-tab':'arena','fc-room':arenaRoom,'fc-intent':'witness'}).toString();}
    const isUrgent = isScriptureAlarm || isAudioCall;
    if (isUrgent && data.metadata && data.metadata.expires_at
      && Date.parse(data.metadata.expires_at) <= Date.now()) return;
    const options = {
      body: data.body || '',
      icon: scopedUrl(christmasIconPath('icons/icon-192.png')),
      badge: scopedUrl(christmasIconPath('icons/icon-96.png')),
      image: data.image || notificationSymbol(data.type || data.notification_type),
      vibrate: isAudioCall
        ? [900, 150, 900, 150, 1200]
        : isScriptureAlarm ? [1200, 120, 1200, 120, 1600] : [200, 100, 200],
      data: {
        url: arenaUrl ? arenaUrl.href : safeAppNavigationUrl(data.url),
        dateOfArrival: Date.now(),
      },
      actions: arenaRoom ? [{action:"witness",title:"Witness"},{action:"challenge",title:"Challenge"}] : data.actions || [],
      tag: data.tag || 'default',
      renotify: isUrgent || data.renotify || false,
      requireInteraction: isUrgent || data.requireInteraction || false,
      silent: false,
    };

    event.waitUntil(self.registration.showNotification(title, options));
  } catch {
    event.waitUntil(self.registration.showNotification('Full Circle', {
      body: event.data.text(),
      icon: scopedUrl(christmasIconPath('icons/icon-192.png')),
      badge: scopedUrl(christmasIconPath('icons/icon-96.png')),
      image: notificationSymbol('message'),
    }));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = (event.notification.data && event.notification.data.url) || self.registration.scope;

  event.waitUntil((async () => {
    const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const targetUrl = new URL(safeAppNavigationUrl(urlToOpen));
    if(event.action==="witness"||event.action==="challenge"){const params=new URLSearchParams(targetUrl.hash.slice(1));if(params.get("fc-tab")==="arena"&&params.get("fc-room")){params.set("fc-intent",event.action);targetUrl.hash=params.toString();}}

    for (const client of windowClients) {
      if (new URL(client.url).pathname !== targetUrl.pathname) continue;
      await client.focus();
      if ('navigate' in client && client.url !== targetUrl.href) await client.navigate(targetUrl.href);
      return;
    }

    if (windowClients.length > 0) {
      await windowClients[0].focus();
      if ('navigate' in windowClients[0]) await windowClients[0].navigate(targetUrl.href);
      return;
    }

    if (clients.openWindow) await clients.openWindow(targetUrl.href);
  })());
});

function safeAppNavigationUrl(value) {
  const scopeUrl = new URL(self.registration.scope);
  try {
    const target = new URL(value || scopeUrl.href, scopeUrl);
    if (
      target.origin !== scopeUrl.origin
      || !target.pathname.startsWith(scopeUrl.pathname)
      || target.pathname.endsWith('/offline.html')
      || isReleaseAssetPath(target.pathname)
    ) return scopeUrl.href;
    return target.href;
  } catch {
    return scopeUrl.href;
  }
}

self.addEventListener('notificationclose', (event) => {
  event.waitUntil(Promise.resolve());
});



