import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MEDITATION_REWARD_DENARII, MORNING_CALL_REWARD_DENARII } from '../src/lib/constants.ts';

assert.equal(MEDITATION_REWARD_DENARII, 500);
assert.equal(MORNING_CALL_REWARD_DENARII + MEDITATION_REWARD_DENARII, 2500);
const sql = readFileSync('supabase/migrations/20261224054750_daily_meditation_reward_500_denarii.sql', 'utf8');
assert.match(sql, /CREATE UNIQUE INDEX meditation_reward_once_per_user_date[\s\S]*?WHERE source_type = 'meditation_reward'/);
assert.match(sql, /\(v_user_id, 500, 'meditation_reward', p_record_date::text,[\s\S]*?ON CONFLICT \(user_id, source_reference\)[\s\S]*?WHERE source_type = 'meditation_reward'\s*DO NOTHING/);
const submit = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.submit_daily_meditation'));
assert.ok(submit.indexOf('meditation_submission_is_timely') < submit.indexOf('INSERT INTO public.denarii_ledger_entries'));
assert.ok(submit.indexOf('v_meditation_words < 50') < submit.indexOf('INSERT INTO public.denarii_ledger_entries'));
assert.match(sql, /meditation_reward_amount_and_date_check/);
console.log('Meditation reward tests passed.');
