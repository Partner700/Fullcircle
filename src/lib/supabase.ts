import { createClient } from '@supabase/supabase-js';
import { createEgressDiagnostics } from './egressDiagnostics';
import { connectionError, readableFetch } from './connectionErrors';
import { isSlowArenaRead, networkAttemptTimeout } from './networkRequestTimeout';
import { SUBSCRIPTION_REQUIRED_EVENT, isSubscriptionRequired } from './commentInteractions';

const diagnostics = import.meta.env.DEV ? createEgressDiagnostics() : null;
if (diagnostics && typeof window !== 'undefined') {
  Object.assign(window, { fullCircleEgress: diagnostics });
}

// These are public browser credentials, not service-role secrets. Pinning the
// production project here prevents a stale hosting environment variable from
// ever rebuilding Full Circle against the retired, quota-restricted project.
export const supabaseUrl = 'https://ovusyeqbmtvfcrlflrbf.supabase.co';
export const supabaseAnonKey = 'sb_publishable_HeGFIazo0kNZ53gf1eKuRA_bpfKORje';
export const supabaseConfigError: string | null = null;

// Don't multiply load on an overloaded Supabase API: 429/503/504 are
// explicit backpressure or upstream/database errors, not safe retry signals.
const RETRYABLE_RESPONSE_STATUSES = new Set([408, 425, 502]);

function requestMethod(input: RequestInfo | URL, init?: RequestInit) {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== 'undefined' && input instanceof Request) return input.method.toUpperCase();
  return 'GET';
}

function pause(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));
}

async function waitForApiBody(response: Response, method: string) {
  if (method === 'HEAD' || !response.body) return;
  const contentType = response.headers.get('content-type') || '';
  if (!/(?:json|text\/|vnd\.pgrst)/i.test(contentType)) return;
  // fetch() resolves when headers arrive. Reading a clone keeps the deadline
  // active until the small Auth/REST/Function payload has actually arrived,
  // while preserving the original Response for supabase-js to consume.
  await response.clone().arrayBuffer();
}

/**
 * Mobile carriers occasionally leave a request pending instead of reporting a
 * disconnect. Bound every attempt and retry read-only requests once so screens
 * recover without asking the person to refresh the whole application.
 */
async function networkFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = requestMethod(input, init);
  const canRetry = method === 'GET' || method === 'HEAD';
  // An extra slow Arena GET doubles traffic when the gateway is already overloaded.
  const attempts = isSlowArenaRead(input, method) ? 1 : canRetry ? 2 : 1;
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const upstreamSignal = init?.signal
      || (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
    const relayAbort = () => controller.abort(upstreamSignal?.reason);
    if (upstreamSignal?.aborted) relayAbort();
    else upstreamSignal?.addEventListener('abort', relayAbort, { once: true });

    const timeout = window.setTimeout(() => controller.abort(), networkAttemptTimeout(input, method));
    try {
      const requestInput = typeof Request !== 'undefined' && input instanceof Request
        ? input.clone()
        : input;
      const response = await readableFetch(requestInput, { ...init, signal: controller.signal });
      await waitForApiBody(response, method);
      void diagnostics?.record(input, method, response, Date.now() - startedAt).catch(() => undefined);
      if (canRetry && attempt === 0 && RETRYABLE_RESPONSE_STATUSES.has(response.status)) {
        await pause(350);
        continue;
      }
      // Only failed write attempts can surface an entitlement checkout. Background reads stay silent.
      if (!response.ok && method !== 'GET' && method !== 'HEAD' && typeof window !== 'undefined') {
        const rawUrl = typeof Request!=='undefined' && input instanceof Request ? input.url : String(input);
        try {
          const url=new URL(rawUrl);
          const rpc=url.pathname.match(/\/rpc\/([^/]+)$/)?.[1];
          const mutation=!rpc || /^(?:add|edit|save|set|toggle|comment|create|join|submit|purchase|use|ask|reply|post|start|react|send|record|claim|buy|register)_/.test(rpc);
          if (url.origin===supabaseUrl && mutation) {
            const payload=await response.clone().json();
            const message=String(payload?.message||payload?.error||'');
            if (isSubscriptionRequired(message)) window.dispatchEvent(new CustomEvent(SUBSCRIPTION_REQUIRED_EVENT,{detail:{feature:message.replace(/^SUBSCRIPTION_REQUIRED:\s*/i,'')}}));
          }
        } catch { /* Leave the original response and its error untouched. */ }
      }
      return response;
    } catch (error) {
      void diagnostics?.record(input, method, null, Date.now() - startedAt).catch(() => undefined);
      lastError = error;
      // A timed-out request may still be executing on PostgreSQL. Retrying it
      // immediately is unsafe during an incident and doubles connection load.
      if (!canRetry || controller.signal.aborted || attempt === attempts - 1 || upstreamSignal?.aborted) {
        throw connectionError(error, { timedOut: controller.signal.aborted && !upstreamSignal?.aborted });
      }
      await pause(350);
    } finally {
      window.clearTimeout(timeout);
      upstreamSignal?.removeEventListener('abort', relayAbort);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('The network request could not finish.');
}

// Coalesce identical non-game REST reads that overlap. Keep every request's
// authorization, representation and filters in the key, and never retain
// completed responses or coalesce writes, Auth or live-game requests.
const coalescedReadPaths = new Set(['daily_records','profiles','tent_members','tents','role_assignments','scheduled_announcements','daily_narratives','awards','award_reactions']);
const pendingReads = new Map<string, Promise<Response>>();
function duplicateReadKey(input: RequestInfo | URL, init?: RequestInit): string | null {
  if (typeof Request !== 'undefined' && input instanceof Request) return null;
  if (init?.signal || requestMethod(input,init)!=='GET') return null;
  try {
    const url=new URL(String(input));
    if (url.origin!==supabaseUrl || !url.pathname.startsWith('/rest/v1/') || !coalescedReadPaths.has(url.pathname.slice('/rest/v1/'.length))) return null;
    const headers=new Headers(init?.headers);
    // Explicit representation and authorization differences must never share.
    return JSON.stringify([url.href,Array.from(headers.entries()).sort(),init?.credentials,init?.cache,init?.mode,init?.redirect]);
  } catch { return null; }
}
async function resilientFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const key=duplicateReadKey(input,init);
  if (!key) return networkFetch(input,init);
  const existing=pendingReads.get(key);
  if (existing) return (await existing).clone();
  const work=networkFetch(input,init);
  pendingReads.set(key,work);
  try { return (await work).clone(); }
  finally { if (pendingReads.get(key)===work) pendingReads.delete(key); }
}

export const supabase = createClient(supabaseUrl || 'https://example.supabase.co', supabaseAnonKey || 'missing-anon-key', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  global: {
    fetch: resilientFetch,
  },
});
