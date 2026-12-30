import assert from 'node:assert/strict';
import { searchChatPeople } from '../src/lib/chatPeopleSearch.ts';

const people = [
  { user_id: 'viewer', display_name: 'Lael Nono', avatar_url: null, role: 'cadet' },
  { user_id: 'one', display_name: 'Laël Nono', avatar_url: 'avatar-one', role: 'cadet' },
  { user_id: 'two', display_name: 'Nono Abena', avatar_url: null, role: 'sentry' },
  { user_id: 'one', display_name: 'Laël Nono', avatar_url: 'avatar-one', role: 'cadet' },
  { user_id: 'three', display_name: 'Samuel Mutia', avatar_url: null, role: 'cadet' },
];
assert.deepEqual(searchChatPeople(people, '  NONO lael ', 'viewer').map(p => p.user_id), ['one']);
assert.deepEqual(searchChatPeople(people, 'nono', 'viewer').map(p => p.user_id), ['one', 'two']);
assert.equal(searchChatPeople(people, 'lael', 'viewer')[0].avatar_url, 'avatar-one');
assert.deepEqual(searchChatPeople(people, 'missing', 'viewer'), []);
assert.deepEqual(searchChatPeople(people, '   ', 'viewer'), []);
assert.deepEqual(searchChatPeople(people, 'nono', ''), []);
assert.deepEqual(searchChatPeople(people, 'nono', 'viewer', 1).map(p => p.user_id), ['one']);
assert.deepEqual(searchChatPeople(people.filter(p => p.user_id !== 'one'), 'lael', 'viewer'), []);
console.log('Chat people search: partial and accent-insensitive names, self-exclusion, deduplication, result limits and authorized-directory boundary passed.');
