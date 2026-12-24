import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MORNING_CALL_REWARD_DENARII, morningCallRewardDenarii } from '../src/lib/constants.ts';

assert.equal(MORNING_CALL_REWARD_DENARII, 2000);
assert.equal(morningCallRewardDenarii('2026-12-20'), 200);
assert.equal(morningCallRewardDenarii('2026-12-21'), 1000);
assert.equal(morningCallRewardDenarii('2026-12-23'), 1000);
assert.equal(morningCallRewardDenarii('2026-12-24'), 2000);
assert.equal(morningCallRewardDenarii('2027-01-01'), 2000);
const migration = readFileSync('supabase/migrations/20261224053207_morning_call_reward_2000_denarii.sql', 'utf8');
assert.equal((migration.match(/2026-12-24' THEN 2000/g) || []).length, 2);
assert.equal((migration.match(/pg_advisory_xact_lock/g) || []).length, 2);
assert.match(migration, /entry\.amount IN \(200, 1000, 2000\)/);
console.log('Morning call reward tests passed.');
