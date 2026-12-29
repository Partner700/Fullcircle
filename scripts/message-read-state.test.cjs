const assert = require('node:assert/strict');
(async () => {
  const {messageNotificationMatchesContext: matches, isInboxNotification: inbox} = await import('../src/lib/messageOpenState.ts');
  const note = (notification_type, metadata, actor_id) => ({notification_type, metadata, actor_id});
  const direct = {kind:'direct',senderId:'A'}, tent = {kind:'tent_direct',senderId:'A',tentId:'T'}, group = {kind:'tent_group',tentId:'T'};
  assert(matches(note('direct_message',{sender_id:'A'}),direct));
  assert(matches(note('direct_message',{},'A'),direct));
  assert(!matches(note('direct_message',{sender_id:'B'}),direct));
  assert(matches(note('message',{source_table:'tent_messages',sender_id:'A',tent_id:'T'}),tent));
  assert(!matches(note('message',{source_table:'tent_messages',sender_id:'A',tent_id:'X'}),tent));
  assert(!matches(note('message',{sender_id:'B',tent_id:'T',message_id:'M'}),tent));
  assert(!matches(note('tent_message_request',{sender_id:'A',tent_id:'T'}),tent));
  assert(matches(note('message_mention',{tent_id:'T',group_message_id:'M'}),group));
  assert(!matches(note('message',{sender_id:'A',tent_id:'T',message_id:'M'}),group));
  assert(!matches(note('scripture_insight_reply',{sender_id:'A'}),direct));
  assert(inbox(note('scripture_insight_reply',{})));
  assert(!inbox(note('arena_live',{})));
  console.log('Chat read-state isolation passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
