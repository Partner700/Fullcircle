import type { UserNotification } from './types';

export function isMessageArrival(notification: UserNotification) {
  const type = String(notification.notification_type || '').toLowerCase();
  const sourceTable = String(notification.metadata?.source_table || '').toLowerCase();
  return type === 'direct_message'
    || (type === 'message' && Boolean(notification.metadata?.group_message_id || notification.metadata?.tent_id))
    || (type === 'message_mention' && ['direct_messages', 'tent_group_messages', 'tent_messages'].includes(sourceTable));
}

export function isQuizArrival(notification: UserNotification) {
  const type = String(notification.notification_type || '').toLowerCase();
  return type === 'quiz_release' || type === 'weekly_quiz_reminder';
}

export function isTentJoinRequestArrival(notification: UserNotification) {
  const type = String(notification.notification_type || '').toLowerCase();
  return type === 'tent_join_request'
    && typeof notification.metadata?.request_id === 'string'
    && notification.metadata?.approved === undefined;
}

export function isResourceGrantArrival(notification: UserNotification) {
  return String(notification.notification_type || '').toLowerCase() === 'resource_grant';
}

export function isArenaScheduledResultArrival(notification: UserNotification) {
  return String(notification.notification_type || '').toLowerCase() === 'arena_scheduled_result';
}

export const OPEN_TENT_REQUEST_EVENT = 'full-circle-open-tent-request';
export function isTentActionRequest(notification: UserNotification) {
  return ['tent_message_request','tent_removal_request'].includes(notification.notification_type) && typeof notification.metadata?.request_id === 'string';
}
export function isTentMessageAccepted(notification: UserNotification) {
  return notification.notification_type === 'tent_message_request_result' && notification.metadata?.approved === true;
}

export function isDoveArrival(notification: UserNotification) {
  return isMessageArrival(notification)
    || isQuizArrival(notification)
    || isResourceGrantArrival(notification)
    || isArenaScheduledResultArrival(notification)
    || isTentActionRequest(notification)
    || isTentMessageAccepted(notification);
}
