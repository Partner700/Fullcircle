import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sectionBackDestination } from '../src/lib/appBackNavigation.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), 'utf8');

const hub = read('src/screens/cadet/DailyGamesHub.tsx');
const story = read('src/screens/cadet/story-mode/StoryModeShell.tsx');
const storyUnavailable = read('src/screens/cadet/story-mode/StoryModeUnderDevelopment.tsx');
const activityProfiles = read('src/components/GameActivityProfiles.tsx');
const activityProfilesHook = read('src/hooks/useGameActivityPlayers.ts');
const activityMigration = read('supabase/migrations/20260925110000_game_activity_profiles_and_story_pause.sql');
const queries = read('src/lib/queries.ts');
const routes = read('src/lib/dailyGames.ts');
const cadetApp = read('src/screens/cadet/CadetApp.tsx');
const sentryApp = read('src/screens/sentry/SentryApp.tsx');
const appShell = read('src/components/AppShell.tsx');
const dailyTrivia = read('src/screens/cadet/CadetGame.tsx');
const arena = read('src/screens/cadet/CadetArena.tsx');

for (const category of ['Daily Trivia', 'Arena', 'Story Mode']) {
  assert.ok(hub.includes(category), `Daily Games hub is missing ${category}.`);
}
assert.match(hub, /Master today&apos;s narrative\./);
assert.match(hub, /Compete\. Risk\. Win\./);
assert.match(hub, /Journey through the Bible\./);
assert.match(hub, /onClick=\{onOpenTrivia\}/);
assert.match(hub, /onClick=\{onOpenArena\}/);
assert.doesNotMatch(hub, /onClick=\{onOpenStory\}/);
assert.match(hub, /Under Development/);
assert.match(hub, /disabled aria-disabled="true"/);
assert.match(storyUnavailable, /Under Development/);
assert.match(storyUnavailable, /Back to Daily Games/);
assert.match(hub, /fetchGameAttempts\(profile\.id, today\)/);
assert.match(hub, /GameActivityProfiles activity="daily_game"/);
assert.match(hub, /GameActivityProfiles activity="arena"/);
assert.match(hub, /levelsCompleted} of \{DAILY_GAME_LEVELS\} cleared/);
assert.match(hub, /grid grid-cols-1 gap-4 lg:grid-cols-3/);

for (const routeBoundary of [
  "DAILY_GAMES_HUB_TAB = 'games'",
  "DAILY_TRIVIA_TAB = 'game'",
  "ARENA_TAB = 'arena'",
  "STORY_MODE_TAB = 'story'",
]) {
  assert.ok(routes.includes(routeBoundary), `Missing game route boundary: ${routeBoundary}`);
}

for (const app of [cadetApp, sentryApp]) {
  assert.match(app, /'games'[\s\S]*'game'[\s\S]*'arena'[\s\S]*'story'/);
  assert.match(app, /<DailyGamesHub[\s\S]*onOpenTrivia=\{\(\) => handleNavigate\('game'\)\}[\s\S]*onOpenArena=\{\(\) => handleNavigate\('arena'\)\}/);
  assert.match(app, /<StoryModeUnderDevelopment onBackToDailyGames=\{\(\) => handleNavigate\('games'\)\}/);
  assert.doesNotMatch(app, /<StoryModeShell/);
  assert.match(app, /navActiveKey=\{[^\n]*dailyGamesNavigationKey\(tab\)\}/);
  assert.match(app, /const QUICK_NAV[\s\S]*label:'Chats'/);
}

const cadetPremiumTabs = cadetApp.match(/const PREMIUM_TABS = new Set<Tab>\(\[([^\]]+)\]\)/)?.[1];
assert.ok(cadetPremiumTabs, 'Cadet routes must declare their premium access boundary.');
assert.match(cadetPremiumTabs, /'arena'/);
assert.doesNotMatch(cadetPremiumTabs, /'(?:games|game|quiz)'/, 'Resident streak activities stay available without a subscription.');
const sentryPremiumTabs = sentryApp.match(/const PREMIUM_TABS = new Set<Tab>\(\[([^\]]+)\]\)/)?.[1];
assert.ok(sentryPremiumTabs, 'Sentry routes must declare their premium access boundary.');
assert.match(sentryPremiumTabs, /'arena'/);
assert.doesNotMatch(sentryPremiumTabs, /'(?:games|game)'/, 'Sentry Daily Games stay available without a subscription.');
assert.doesNotMatch(sentryApp, /tab === '(?:games|game)' && \(isExpired/, 'Daily Games must render for expired sentries.');
const sharedDestination = read('src/screens/MemberShareDestination.tsx');
assert.match(sharedDestination, /const protectedTarget = target.kind === 'arena';/);
assert.match(sharedDestination, /\(protectedTarget \|\| target.kind === "quiz"\) && loading/);

for (const requiredActivityBoundary of [
  'get_game_activity_players',
  "'daily_game'::text",
  "'arena'::text",
  "room.status IN ('playing', 'completed')",
  "attempt.status IN ('passed', 'failed')",
  "timezone('Africa/Douala', event.played_at)::date = p_activity_date",
  'REVOKE ALL ON FUNCTION public.get_game_activity_players(date) FROM PUBLIC, anon',
  'GRANT EXECUTE ON FUNCTION public.get_game_activity_players(date) TO authenticated, service_role',
]) {
  assert.ok(activityMigration.includes(requiredActivityBoundary), `Missing game activity profile safeguard: ${requiredActivityBoundary}`);
}
assert.doesNotMatch(activityMigration, /attempt\.score|participant\.score|attempt\.reward|participant\.correct_count|question_ids/);
assert.match(queries, /fetchGameActivityPlayers/);
assert.match(activityProfiles, /UserAvatar/);
assert.match(activityProfilesHook, /fetchGameActivityPlayers\(date\)/);
assert.match(activityProfilesHook, /REFRESH_INTERVAL_MS = 60_000/);
assert.match(activityProfilesHook, /startVisiblePolling\(refresh, REFRESH_INTERVAL_MS\)/);
assert.match(activityProfilesHook, /polling.stop\(\)/);
assert.match(cadetApp, /CADET_TABS[^\n]*'games', 'game'/);
assert.doesNotMatch(cadetApp, /CADET_TABS: Tab\[\][^\n]*'(?:arena|story)'/);
assert.match(sentryApp, /SENTRY_TABS[^\n]*'games', 'game'/);
assert.doesNotMatch(sentryApp, /SENTRY_TABS: Tab\[\][^\n]*'(?:arena|story)'/);
assert.match(appShell, /activeKey: string;\s+navActiveKey\?: string;/);
assert.match(appShell, /syncAppBackHistory\(window\.history, activeKey, homeKey, tabUrl, false, sectionBackDestination/, 'A child screen must have its own native history entry and logical parent.');
for (const child of ['game','arena','story']) assert.equal(sectionBackDestination(child, 'games', 'dashboard'), 'games');
assert.equal(sectionBackDestination('games', 'games', 'dashboard'), 'dashboard');

for (const preservedTriviaBoundary of [
  'DAILY_GAME_LEVELS',
  'GAME_QUESTIONS_PER_ROUND',
  'fetchGameAttempts',
  'startDailyGameLevel',
  'submitDailyGameAnswer',
  'completeDailyGameRun',
  'Sunday Game Archive',
  "a.status === 'passed'",
]) {
  assert.ok(dailyTrivia.includes(preservedTriviaBoundary), `Daily Trivia lost: ${preservedTriviaBoundary}`);
}
assert.match(dailyTrivia, /Array\.from\(\{ length: DAILY_GAME_LEVELS \}/);
assert.match(dailyTrivia, /onBackToDailyGames &&[\s\S]*Back to Daily Games/);
assert.match(dailyTrivia, /isQuizDay \|\| isSunday/);
assert.match(dailyTrivia, /Quiz Day Narrative Trivia/);
assert.match(dailyTrivia, /item\.narrative_date >= weekStartDate/);
assert.doesNotMatch(dailyTrivia, /Daily Trivia Paused/);
assert.doesNotMatch(cadetApp, /k === 'narrative'[\s\S]{0,120}setTab\('quiz'\)/);

for (const preservedArenaBoundary of [
  'activeArenaRoomStorageKey',
  "safeStorageGet('local'",
  "safeStorageSet('local'",
  "safeStorageRemove('local'",
  "safeJsonStorageGet<string[]>('local'",
  'Standard Trivia',
  'Ludo Trivia',
  '<RoadHomeGame',
  'fetchArenaRoom(activeRoomId)',
]) {
  assert.ok(arena.includes(preservedArenaBoundary), `Arena lost: ${preservedArenaBoundary}`);
}
assert.match(arena, /if \(phase === 'playing' && activeRoomId\)/);
assert.match(arena, /if \(phase === 'waiting' && activeRoomId\)/);

assert.match(story, /Story Mode/);
assert.match(story, /Back to Daily Games/);
assert.match(story, /StoryModeHome/);
assert.match(story, /StoryLevelPlayer/);
assert.match(story, /findStoryLevel\(attempt\.levelSlug\)/);
assert.match(story, /startStoryModeLevel\(levelSlug\)/);
for (const forbiddenStoryDependency of ['fetchNarrative', 'game_attempts', 'startDailyGameLevel', 'finishArenaGame']) {
  assert.ok(!story.toLowerCase().includes(forbiddenStoryDependency), `Story shell must not depend on ${forbiddenStoryDependency}.`);
}

const phaseTwoSources = `${hub}\n${story}\n${routes}`;
for (const economyMutation of [
  '.from(\'denarii_ledger_entries\')',
  '.from("denarii_ledger_entries")',
  'calculate_normalized_marks',
  'get_marks_board_live',
  'complete_daily_game_level',
  'finish_arena_game',
]) {
  assert.ok(!phaseTwoSources.includes(economyMutation), `Phase 2 must not mutate economy/game authority: ${economyMutation}`);
}

console.log('Daily Games V2 hub checks passed.');
