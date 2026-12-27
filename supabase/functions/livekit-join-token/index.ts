import { authorizeRoom, signRoomToken } from './authorization.mjs';
const allowedOrigins = new Set(['https://fullcircle.partnertai.com', 'https://tnsorganization.github.io']);
Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };
  if (origin && allowedOrigins.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers });
  if (origin && !allowedOrigins.has(origin)) return reply(403, { error: 'Origin not allowed' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return reply(401, { error: 'Sign in required' });
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const livekit = Deno.env.get('FULL_CIRCLE_LIVEKIT_URL');
  const apiKey = Deno.env.get('FULL_CIRCLE_LIVEKIT_API_KEY');
  const secret = Deno.env.get('FULL_CIRCLE_LIVEKIT_API_SECRET');
  // Fail closed before any media server is configured.
  if (!url || !anon || !livekit?.startsWith('wss://') || !apiKey || !secret || secret.length < 32)
    return reply(503, { error: 'Calling service unavailable' });
  try {
    const payload = await req.json();
    if (!payload || typeof payload.callId !== 'string') return reply(400, { error: 'Call required' });
    const authHeaders = { apikey: anon, Authorization: authorization, 'Content-Type': 'application/json' };
    // Auth validates the user's JWT; no service-role access or user-supplied identity.
    const userResponse = await fetch(url + '/auth/v1/user', { headers: authHeaders });
    if (!userResponse.ok) return reply(401, { error: 'Sign in required' });
    const user = await userResponse.json();
    if (typeof user?.id !== 'string') return reply(401, { error: 'Sign in required' });
    const callResponse = await fetch(url + '/rest/v1/rpc/get_my_active_audio_calls', {
      method: 'POST', headers: authHeaders, body: '{}'
    });
    if (!callResponse.ok) return reply(503, { error: 'Call unavailable' });
    const allowed = authorizeRoom(await callResponse.json(), payload.callId, user.id);
    if (!allowed) return reply(403, { error: 'You are not authorized to join this call' });
    const token = await signRoomToken(apiKey, secret, allowed);
    return reply(200, { url: livekit, token });
  } catch {
    return reply(503, { error: 'Calling service unavailable' });
  }
});
