// Draft: invoke only after the database marks an explicitly enabled call as LiveKit.
export function authorizeRoom(calls, callId, userId, now = Date.now()) {
  if (!Array.isArray(calls) || !userId || typeof callId !== 'string') return null;
  const call = calls.find(c => c?.id === callId);
  if (!call || call.provider !== 'livekit' || call.recipient_status !== 'joined' ||
      !['active', 'ringing'].includes(call.status)) return null;
  const expires = Date.parse(call.expires_at);
  if (!Number.isFinite(expires) || expires <= now) return null;
  // The authorized call ID, not client input, determines the room.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(call.id)) return null;
  const room = 'fullcircle-' + call.id;
  const exp = Math.min(Math.floor(expires / 1000), Math.floor(now / 1000) + 120);
  if (exp <= Math.floor(now / 1000)) return null;
  return { room, userId, exp };
}
const encoder = new TextEncoder();
function base64url(data) {
  const bytes = typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function signRoomToken(apiKey, apiSecret, allowed, now = Date.now()) {
  if (!apiKey || typeof apiSecret !== 'string' || apiSecret.length < 32 || !allowed) throw Error('Unavailable');
  const head = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify({
    iss: apiKey, sub: allowed.userId, nbf: Math.floor(now / 1000) - 5,
    exp: allowed.exp, video: { room: allowed.room, roomJoin: true, roomAdmin: false,
      roomCreate: false, roomList: false, roomRecord: false, ingressAdmin: false,
      canPublish: true, canSubscribe: true, canPublishData: false,
      canPublishSources: ['microphone'], canUpdateOwnMetadata: false }
  }));
  const key = await crypto.subtle.importKey('raw', encoder.encode(apiSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(head + '.' + body));
  return head + '.' + body + '.' + base64url(sig);
}
