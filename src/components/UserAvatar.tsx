import { useMemo } from 'react';
import { AvatarDove } from './Dove';
import { cn } from '../lib/utils';
import { VallumAvatarBadge, type AvatarBadgeSize } from './VallumAvatarBadge';
import { useResilientImage } from '../lib/useResilientImage';
import { openProfileCv } from '../lib/profileCv';
import { useAuth } from '../context/AuthContext';
import { useMessaging } from '../context/MessagingContext';

const AVATAR_BACKGROUNDS = [
  '#315a99',
  '#a8466c',
  '#2f7b65',
  '#7556a4',
  '#ad6a2f',
  '#24758c',
  '#9a4f45',
  '#607c35',
];

function avatarColour(identity: string) {
  let hash = 0;
  for (let index = 0; index < identity.length; index += 1) {
    hash = ((hash << 5) - hash + identity.charCodeAt(index)) | 0;
  }
  return AVATAR_BACKGROUNDS[Math.abs(hash) % AVATAR_BACKGROUNDS.length];
}

export function UserAvatar({
  userId,
  name,
  avatarUrl,
  className,
  imageClassName,
  doveClassName,
  loading = 'lazy',
  showAwardBadge = true,
  awardBadgeSize = 'auto',
  profileClickable = true,
}: {
  userId?: string | null;
  name?: string | null;
  avatarUrl?: string | null;
  className?: string;
  imageClassName?: string;
  doveClassName?: string;
  loading?: 'eager' | 'lazy';
  showAwardBadge?: boolean;
  awardBadgeSize?: AvatarBadgeSize;
  profileClickable?: boolean;
}) {
  const { profile } = useAuth();
  const { unreadBySender } = useMessaging();
  const clickable = profileClickable && !!profile?.id && !!userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId) && !/^00000000-/.test(userId);
  const unread = clickable && userId !== profile?.id ? unreadBySender[userId!] || 0 : 0;
  const resilientImage = useResilientImage(avatarUrl);
  const identity = String(userId || name || 'full-circle-member');
  const backgroundColor = useMemo(() => avatarColour(identity), [identity]);
  const showPhoto = Boolean(avatarUrl) && !resilientImage.failed;

  return (
    <span
      className={cn(
        'full-circle-user-avatar relative inline-flex items-center justify-center overflow-visible rounded-full',
        showAwardBadge && 'full-circle-user-avatar-award-enabled',
        clickable && 'cursor-pointer focus-visible:ring-2 focus-visible:ring-gold',
        className,
      )}
      style={showPhoto ? undefined : { backgroundColor }}
      role={clickable ? 'button' : 'img'}
      tabIndex={clickable ? 0 : undefined}
      aria-label={clickable ? `Open ${name || 'member'} profile` : name ? `${name}'s profile picture` : 'Full Circle member profile picture'}
      onClick={clickable ? (event) => { event.stopPropagation(); openProfileCv(userId); } : undefined}
      onKeyDown={clickable ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); openProfileCv(userId); } } : undefined}
    >
      <span className="absolute inset-0 inline-flex items-center justify-center overflow-hidden rounded-[inherit]">
        {showPhoto ? (
          <img
            src={resilientImage.source}
            alt=""
            loading={loading}
            decoding="async"
            className={cn('h-full w-full object-cover', imageClassName)}
            onError={resilientImage.onError}
            onLoad={resilientImage.onLoad}
          />
        ) : (
          <AvatarDove size={96} className={cn('h-[82%] w-[82%] object-contain drop-shadow-sm', doveClassName)} />
        )}
      </span>
      {showAwardBadge && <VallumAvatarBadge userId={userId} size={awardBadgeSize} />}
      {unread > 0 && <span aria-label={`${unread} unread messages`} className="absolute -right-1 -top-1 z-10 inline-flex min-h-3 min-w-3 items-center justify-center rounded-full border border-bg bg-coral px-0.5 text-[8px] font-black leading-none text-white">{unread > 9 ? '9+' : unread}</span>}
    </span>
  );
}
