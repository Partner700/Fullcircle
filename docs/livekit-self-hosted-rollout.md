# Full Circle private calling rollout (draft)

This branch is preparation only. Do not deploy or change the current provider until infrastructure and the security checks below are verified.

## Provisioning
- An independent VPS (no Hostinger), preferably ~4 vCPU / 8 GB RAM, Ubuntu LTS, public IPv4, generous transfer allowance.
- Use monthly billing for the pilot and confirm full checkout total and recurring bill. No server has been purchased.
- Select a lawful DNS hostname controlled by TNS independently of the PartnerTAI app address; provision a primary and TURN hostname. Do not assume control of partnertai.com or alter existing DNS.
- Use the official LiveKit VM deployment instructions: https://docs.livekit.io/transport/self-hosting/vm/
- Deploy pinned, maintained container versions, TLS, TURN/TLS, Redis, firewall, SSH key-only access, health checks and log retention. Verify HTTPS/WSS and TURN/TLS connectivity on TCP 443 and configured UDP media ports. Do not put database service-role keys on the VPS.
- Set FULL_CIRCLE_LIVEKIT_URL, FULL_CIRCLE_LIVEKIT_API_KEY and FULL_CIRCLE_LIVEKIT_API_SECRET as Supabase function secrets only. Never commit them or expose them in Vite environment variables. Generate API credentials on the approved server.

## Authorization
The draft join-token endpoint verifies a Supabase user JWT via Supabase Auth, looks up the caller's own active call using the existing RPC, requires an explicit LiveKit provider and joined recipient status, and signs a short-lived audio-only token for that call. The client cannot choose identity or room. Before production deployment, confirm the RPC's server-side authorization, room expiry/role behavior, CORS, and that the function gateway verifies JWT.

## Cutover gates
1. Inspect actual audio_call_rooms provider constraint, existing call start/answer/end RPCs, morning call scheduling, notification links and RLS. Add a provider flag assigned per call (old active calls retain Jitsi). No live DB edits in this draft.
2. Implement the lazily loaded LiveKit client and native Full Circle control panel with mic, leave, active speakers, participant list, reconnect and permission/error handling. Preserve existing notifications, subscription/role permissions and call history. Commit pinned dependencies and lockfile.
3. Add server-side removal/end-room revocation; stopping/ending a call must terminate actual media access. Token expiration only restricts joining and is not a substitute for removing an already-connected participant.
4. Verify denied joins for nonmembers, declined/left users, wrong rooms and expired calls; verify valid shared room calls with two authenticated accounts. Test mute, reconnection, host ending, mobile sleep/foreground and permission denial.
5. Pilot on MTN and Orange, Wi-Fi/mobile hand-off, and realistic simultaneous tent and morning-call load. Compare latency, packet loss, voice quality, CPU and transfer. A single server is a single point of failure; monitor and plan recovery.
6. After acceptance, promote the provider and publish a verified GitHub/PartnerTAI release through the established mirror. Keep a rollback route without reactivating mixed-provider calls.

No recording by default; audio-only first. Video and additional call types can be added after the pilot.
