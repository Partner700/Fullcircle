export const OPEN_PROFILE_CV_EVENT = 'full-circle-open-profile-cv';

type ProfileRequest = { userId: string | null; tentId?: string; onOpenChange?: (open: boolean) => void; requireSubscription?: () => boolean };
let pending: ProfileRequest | null = null;
export function takeProfileRequest() { const request = pending; pending = null; return request; }
export function openProfileCv(userId?: string | null, options: Omit<ProfileRequest, 'userId'> = {}) {
  if (typeof window === 'undefined') return;
  pending = { ...options, userId: userId || null };
  window.dispatchEvent(new CustomEvent(OPEN_PROFILE_CV_EVENT, {
    detail: pending,
  }));
}
