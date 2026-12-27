import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { authorizeRoom, signRoomToken } from '../supabase/functions/livekit-join-token/authorization.mjs';
const id = '11111111-2222-3333-4444-555555555555';
const now = Date.parse('2026-12-27T12:00:00Z');
const call = { id, provider: 'livekit', recipient_status: 'joined', status: 'active', expires_at: new Date(now + 600000).toISOString() };
const allow = authorizeRoom([call], id, 'resident-a', now);
assert.deepEqual(allow, { room: 'fullcircle-'+id, userId:'resident-a', exp: Math.floor(now/1000)+120 });
for (const denied of [
  {...call, provider: 'jitsi'}, {...call, recipient_status: 'ringing'},
  {...call, recipient_status: 'left'}, {...call, status: 'ended'},
  {...call, expires_at: new Date(now-1000).toISOString()}, {...call, expires_at: 'invalid'}
]) assert.equal(authorizeRoom([denied], id, 'resident-a', now), null);
assert.equal(authorizeRoom([call], 'different', 'resident-a', now), null);
assert.equal(authorizeRoom([], id, 'resident-a', now), null);
assert.equal(authorizeRoom([call], id, '', now), null);
assert.equal(authorizeRoom([{...call, expires_at:new Date(now+30000).toISOString()}],id,'resident-a',now).exp, Math.floor(now/1000)+30);
const secret = 'test-only-not-a-real-secret-123456';
const token = await signRoomToken('test-key',secret,allow,now);
const [h,b,s] = token.split('.');
const claims = JSON.parse(Buffer.from(b,'base64url').toString());
assert.equal(s,createHmac('sha256',secret).update(h+'.'+b).digest('base64url'));
assert.equal(claims.sub,'resident-a');
assert.equal(claims.video.room,'fullcircle-'+id);
assert.equal(claims.video.roomAdmin,false);
assert.equal(claims.video.roomRecord,false);
assert.deepEqual(claims.video.canPublishSources,['microphone']);
assert.equal(claims.video.canPublishData,false);
await assert.rejects(()=>signRoomToken('test-key','short',allow,now));
console.log('LiveKit token authorization tests passed');
