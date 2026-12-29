import type { UserNotification } from './types';

export const OPEN_MESSAGE_CONTEXT_EVENT = 'full-circle-open-message-context';
export const CHAT_READ_EVENT = 'full-circle-chat-read';

export type OpenMessageContext =
  | { kind: 'direct'; senderId: string }
  | { kind: 'tent_direct'; senderId: string; tentId: string }
  | { kind: 'tent_group'; tentId: string };
export type ChatReadDetail = { userId?: string; context?: OpenMessageContext; notificationId?: string; readAt: string };
export type MessageNotification = Pick<UserNotification, 'notification_type'> & { metadata?: Record<string, unknown> | null; actor_id?: string | null };

let activeContext: OpenMessageContext | null = null;

export function setOpenMessageContext(context: OpenMessageContext | null) {
  activeContext = context;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_MESSAGE_CONTEXT_EVENT, { detail: context }));
}

export function getOpenMessageContext() { return activeContext; }

export function getMessageNotificationContext(notification: MessageNotification): OpenMessageContext | null {
  const metadata = notification.metadata || {};
  const type = String(notification.notification_type || '').toLowerCase();
  const source = String(metadata.source_table || '').toLowerCase();
  if (!['message','direct_message','message_mention'].includes(type)) return null;
  const senderId = String(metadata.sender_id || notification.actor_id || '').trim();
  const tentId = String(metadata.tent_id || '').trim();
  if (tentId && (metadata.group_message_id || source === 'tent_group_messages')) return {kind:'tent_group',tentId};
  if (senderId && (type === 'direct_message' || source === 'direct_messages' || metadata.direct_message_id)) return {kind:'direct',senderId};
  if (senderId && tentId && (source === 'tent_messages' || metadata.message_id)) return {kind:'tent_direct',senderId,tentId};
  return null;
}

export function messageNotificationMatchesContext(notification: MessageNotification, context: OpenMessageContext | null = activeContext) {
  const target = getMessageNotificationContext(notification);
  if (!context || !target || context.kind !== target.kind) return false;
  if (context.kind === 'tent_group') return target.kind === 'tent_group' && target.tentId === context.tentId;
  if (context.kind === 'tent_direct') return target.kind === 'tent_direct' && target.senderId === context.senderId && target.tentId === context.tentId;
  return target.kind === 'direct' && target.senderId === context.senderId;
}

export function isInboxNotification(notification: MessageNotification) {
  const type = notification.notification_type;
  return !!getMessageNotificationContext(notification) || type === 'direct_message' || type === 'message' ||
    type === 'tent_message_request' || type === 'tent_message_request_result' || type.startsWith('scripture_insight_');
}

export function dismissDeviceNotification(id: string) {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  void navigator.serviceWorker.getRegistration().then(registration => registration?.getNotifications({tag: 'full-circle-'+id}))
    .then(items => items?.forEach(item => item.close())).catch(() => undefined);
}

export function publishChatRead(detail: Omit<ChatReadDetail,'readAt'>) {
  if (detail.notificationId) dismissDeviceNotification(detail.notificationId);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<ChatReadDetail>(CHAT_READ_EVENT, {detail:{...detail,readAt:new Date().toISOString()}}));
}
