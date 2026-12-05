const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

const closure = read('supabase/migrations/20260810144000_final_rpc_security_closure.sql');
const release = read('supabase/migrations/20260810143000_release_integrity_followup.sql');
const streakIntegrity = read('supabase/migrations/20260810145000_deterministic_streak_calculator.sql');
const serviceWorker = read('public/fc-worker.js');
const legacyServiceWorker = read('public/sw.js');
const offlinePage = read('public/offline.html');
const serviceWorkerRegistration = read('src/registerServiceWorker.ts');
const staleBundleRecovery = read('src/lib/staleBundleRecovery.ts');
const releaseCache = read('src/lib/releaseCache.ts');
const supabaseClient = read('src/lib/supabase.ts');
const appIndex = read('index.html');
const builtAppIndex = read('dist/index.html');
const postbuildScript = read('scripts/copy-hostinger-fallback.cjs');
const environmentExample = read('.env.example');
const hostingerHeaders = read('public/.htaccess');
const packageManifest = read('package.json');
const viteConfig = read('vite.config.ts');
const rootApp = read('src/App.tsx');
const authenticatedOverlays = read('src/components/AuthenticatedOverlays.tsx');
const indexCss = read('src/index.css');
const cadetApp = read('src/screens/cadet/CadetApp.tsx');
const pagesWorkflow = read('.github/workflows/deploy-pages.yml');
const supabaseConfig = read('supabase/config.toml');
const campayWebhook = read('supabase/functions/campay-webhook/index.ts');
const campayCheckout = read('supabase/functions/create-checkout-session/index.ts');
const campayShared = read('supabase/functions/_shared/campay.ts');
const campaySubscriptions = read('supabase/migrations/20260824110000_campay_subscriptions.sql');
const campayDemoSubscription = read('supabase/migrations/20260824113000_campay_demo_subscription_price.sql');
const subscriptionAccess = read('supabase/migrations/20260824120000_enforce_subscription_feature_access.sql');
const subscriptionScreen = read('src/components/SubscriptionScreen.tsx');
const subscriptionAccessContext = read('src/context/SubscriptionAccessContext.tsx');
const tentMessenger = read('src/components/TentMessenger.tsx');
const cadetNarrative = read('src/screens/cadet/CadetNarrative.tsx');
const cadetSettings = read('src/screens/cadet/CadetSettings.tsx');
const calendarUtilities = read('src/lib/utils.ts');
const toolbarStats = read('supabase/migrations/20260814172000_authoritative_toolbar_stats.sql');
const cadetDashboard = read('src/screens/cadet/CadetDashboard.tsx');
const cadetAwards = read('src/screens/cadet/CadetAwards.tsx');
const sentryApp = read('src/screens/sentry/SentryApp.tsx');
const arenaGenerator = read('supabase/functions/generate-arena-questions/index.ts');
const cadetArena = read('src/screens/cadet/CadetArena.tsx');
const frenchUi = read('src/lib/frenchUi.ts');
const relicRecovery = read('supabase/migrations/20260817120000_relic_recovery_and_denarii_only.sql');
const sentryStreakRecovery = read('supabase/migrations/20260817121000_preserve_sentry_duty_and_relic_recovery.sql');
const authoritativeRestitution = read('supabase/migrations/20260817122000_make_streak_restitutions_authoritative.sql');
const materializedRestitution = read('supabase/migrations/20260817123000_neutral_sunday_and_materialized_restitution.sql');
const verifiedStreakBaseline = read('supabase/migrations/20260817124000_preserve_verified_streak_baselines.sql');
const scriptureDeepLinks = read('supabase/migrations/20260817183000_scripture_notification_deep_links.sql');
const messageMentions = read('supabase/migrations/20260817190000_notify_mentions_in_messages.sql');
const directMessageNotifications = read('supabase/migrations/20260818123000_direct_message_notifications.sql');
const pushDelivery = read('supabase/functions/send-push-notification/index.ts');
const targetPushRouting = read('supabase/migrations/20261004100000_target_push_endpoint_routing.sql');
const scriptureNavigation = read('src/lib/scriptureNavigation.ts');
const appShell = read('src/components/AppShell.tsx');
const vallumAvatarBadge = read('src/components/VallumAvatarBadge.tsx');
const currentUserAvatarMarker = read('src/components/CurrentUserAvatarMarker.tsx');
const freezerLifecycle = read('supabase/migrations/20260818113000_freezer_lifecycle_and_rare_rewards.sql');
const quoteReactions = read('src/components/QuoteReactions.tsx');
const awardReactions = read('src/components/AwardReactions.tsx');
const reactionState = read('src/lib/reactionState.ts');
const quoteQueries = read('src/lib/queries.ts');
const liveStatsParser = read('src/lib/liveStats.ts');
const fastMemberStats = read('supabase/migrations/20260918100000_fast_complete_member_stats.sql');
const weekDayReminderLabel = read('supabase/migrations/20260918103000_week_day_reminder_label.sql');
const tentGroupChat = read('supabase/migrations/20260819100000_tent_group_chat.sql');
const quoteCommentReplies = read('supabase/migrations/20260819103000_quote_comment_replies.sql');
const scriptureInsightReactions = read('supabase/migrations/20260821160000_scripture_insight_reactions.sql');
const doveComponent = read('src/components/Dove.tsx');
const boardRow = read('src/components/BoardRow.tsx');
const cadetLeaderboard = read('src/screens/cadet/CadetLeaderboard.tsx');
const boardMovementResolver = read('src/lib/boardMovement.ts');
const boardMovements = read('supabase/migrations/20260821210000_authoritative_board_movements.sql');
const statFirstBoardMovements = read('supabase/migrations/20260822100000_stat_first_board_movements.sql');
const saturdayQuizReminders = read('supabase/migrations/20260822110000_saturday_quiz_reminders.sql');
const weeklyQuizRelease = read('supabase/migrations/20260822120000_weekly_quiz_4pm_release.sql');
const externalQuestionMetadata = read('supabase/migrations/20260822130000_external_question_import_metadata.sql');
const atomicGameQuestionImport = read('supabase/migrations/20261007100000_atomic_game_question_import.sql');
const reliableGameQuestionRefresh = read('supabase/migrations/20261007110000_reliable_game_question_refresh.sql');
const questionImportPanel = read('src/components/QuestionImportPanel.tsx');
const quizLifecycle = read('supabase/migrations/20260822140000_quiz_lifecycle_startup_and_streak_repairs.sql');
const authoritativeStreakLifecycle = read('supabase/migrations/20260823100000_authoritative_streak_lifecycle.sql');
const verifiedStreakRollForward = read('supabase/migrations/20260823110000_roll_verified_streaks_forward.sql');
const persistentBoardMovements = read('supabase/migrations/20260823120000_persist_board_movements_all_day.sql');
const fcxExperienceRegistration = read('supabase/migrations/20260824100000_fcx_experience_registration.sql');
const fcxGuestPhotos = read('supabase/migrations/20260825120000_fcx_guest_photos.sql');
const fcxExperience = read('src/components/FcxExperience.tsx');
const profilePhotoEditor = read('src/components/ProfilePhotoEditor.tsx');
const atomicStreakSnapshots = read('supabase/migrations/20260824130000_courage_28_and_atomic_streak_snapshots.sql');
const accountBootstrapAndLiveActivity = read('supabase/migrations/20260825100000_account_bootstrap_and_live_activity.sql');
const accountAccessBootstrapRepair = read('supabase/migrations/20260826100000_account_access_bootstrap_repair.sql');
const repairedBoardMovements = read('supabase/migrations/20260825110000_repair_board_movement_visibility.sql');
const normalizedEconomy = read('supabase/migrations/20260826110000_normalize_full_circle_economy.sql');
const cumulativeStreakEconomy = read('supabase/migrations/20260826120000_cumulative_streak_achievement_marks.sql');
const correctedStreakAchievement = read('supabase/migrations/20260826123000_close_streak_achievement_loophole.sql');
const attendanceCorrection = read('supabase/migrations/20260827100000_preserve_attendance_corrections.sql');
const spadesStreakRestoration = read('supabase/migrations/20260827103000_restore_spades_streaks.sql');
const spadesStreakAdvancement = read('supabase/migrations/20260827104000_advance_restored_spades_streaks.sql');
const quizRespondersAndMonthlyWatch = read('supabase/migrations/20260829100000_quiz_responders_and_monthly_vallum_watch.sql');
const instructorApp = read('src/screens/instructor/InstructorApp.tsx');
const cadetQuiz = read('src/screens/cadet/CadetQuiz.tsx');
const quizIntegrity = read('src/lib/quizIntegrity.ts');
const quizResponders = read('src/components/QuizResponders.tsx');
const weeklyQuizRankings = read('src/components/WeeklyQuizRankings.tsx');
const roadHomeGame = read('src/screens/cadet/RoadHomeGame.tsx');
const chiRhoMark = read('src/components/ChiRhoMark.tsx');
const authContext = read('src/context/AuthContext.tsx');
const authScreen = read('src/screens/AuthScreen.tsx');
const quoteAuthorStats = read('src/components/QuoteAuthorStats.tsx');
const quoteReleaseTime = read('src/components/QuoteReleaseTime.tsx');
const pwaInstallPrompt = read('src/components/PWAInstallPrompt.tsx');
const sundayPublicReading = read('supabase/migrations/20260830120000_sunday_readings_public_conversations.sql');
const sundayBiblicalOrder = read('supabase/migrations/20260830123000_sunday_biblical_order_and_streak_ranking.sql');
const sundayMostLikedVerse = read('supabase/migrations/20260906100000_sunday_most_liked_verse_of_week.sql');
const publicShareScreen = read('src/screens/PublicShareScreen.tsx');
const publicQuizResultClaim = read('src/components/PublicQuizResultClaim.tsx');
const panelImageTypes = read('src/lib/types.ts');
const panelImages = read('src/lib/panelImages.ts');
const panelImageBackdrop = read('src/components/PanelImageBackdrop.tsx');
const foundersGiftRestoration = read('supabase/migrations/20260830130000_first_fcx_founders_streak_gift.sql');
const foundersGiftPopup = read('src/components/FoundersGiftPopup.tsx');
const messagingContext = read('src/context/MessagingContext.tsx');
const readingDrafts = read('src/lib/readingDrafts.ts');
const appContinuity = read('src/lib/appContinuity.ts');
const batchedStreakHydration = read('supabase/migrations/20260831100000_batched_streak_hydration.sql');
const phStreakContinuity = read('supabase/migrations/20260902090000_preserve_ph_verified_streak_continuity.sql');
const meganSpadesStreakAndExplicitReactions = read('supabase/migrations/20260907120000_megan_spades_streak_and_explicit_reactions.sql');
const exactTentAssignmentAndVerifiedStreakRepair = read('supabase/migrations/20260907130000_exact_tent_assignment_and_verified_streak_repair.sql');
const doveQuestions = read('supabase/migrations/20260902100000_dove_questions.sql');
const resilientQuizAttempts = read('supabase/migrations/20260902110000_resilient_quiz_attempts.sql');
const doveQuestionApi = read('src/lib/doveQuestions.ts');
const doveQuestionManager = read('src/components/DoveQuestionManager.tsx');
const doveQuestionOverlay = read('src/components/DoveQuestionOverlay.tsx');
const appErrorBoundary = read('src/components/AppErrorBoundary.tsx');
const nonBlockingErrorBoundary = read('src/components/NonBlockingErrorBoundary.tsx');
const clientErrorReporting = read('src/lib/clientErrorReporting.ts');
const clientErrorReportsMigration = read('supabase/migrations/20260925100000_authenticated_client_error_reports.sql');
const safeStorage = read('src/lib/safeStorage.ts');
const soundscape = read('src/lib/soundscape.ts');
const noahArkConstruction = read('supabase/migrations/20260901100000_story_mode_noah_ark_construction.sql');
const noahFloodBook = read('supabase/migrations/20260901150000_story_mode_flood_book_completion.sql');
const paymentAndPublicShareRecovery = read('supabase/migrations/20260903100000_payment_and_public_share_recovery.sql');
const hiddenChallengeHardening = read('supabase/migrations/20260903101000_hidden_challenge_timer_and_mine_relics.sql');
const quizDoveArrivals = read('supabase/migrations/20260903120000_dove_message_and_quiz_arrivals.sql');
const mineVerseTags = read('supabase/migrations/20260903143000_forty_second_mines_and_scripture_tags.sql');
const resultsReleaseRankingsAndWeeklyAwards = read('supabase/migrations/20260905110000_results_release_rankings_and_weekly_awards.sql');
const roleSeparatedQuizRankings = read('supabase/migrations/20260906150000_role_separated_weekly_quiz_rankings.sql');
const avatarAwardsAndQuizExit = read('supabase/migrations/20260906153000_avatar_awards_public_rest_day_and_quiz_exit.sql');
const sentryHonorsBenefitsAndHiddenStatus = read('supabase/migrations/20260906160000_sentry_honors_benefits_and_hidden_status.sql');
const redemptionAccountAge = read('supabase/migrations/20260906170000_redemption_account_age_and_identity_ui.sql');
const tentMembershipReactionsAndStreakAudit = read('supabase/migrations/20260907100000_tent_membership_reactions_and_streak_audit.sql');
const relativeTime = read('src/components/RelativeTime.tsx');
const hiddenItemsMarket = read('src/components/HiddenItemsMarket.tsx');
const appSelect = read('src/components/AppSelect.tsx');
const arenaDieButton = read('src/components/ArenaDieButton.tsx');
const scrollBoundaryFades = read('src/lib/useScrollBoundaryFades.ts');
const hiddenChallengeOverlay = read('src/components/HiddenChallengeOverlay.tsx');
const doveNotificationArrival = read('src/components/DoveNotificationArrival.tsx');
const notificationArrival = read('src/lib/notificationArrival.ts');
const appNavigation = read('src/lib/appNavigation.ts');
const hiddenChallengeStatus = read('src/components/HiddenChallengeStatus.tsx');
const scriptureAlarms = read('supabase/migrations/20260907150000_scripture_alarms_and_reversible_reactions.sql');
const accurateAlarmsAndStreakReconciliation = read('supabase/migrations/20260907160000_accurate_loud_alarms_and_streak_reconciliation.sql');
const scriptureAlarmOverlay = read('src/components/ScriptureAlarmOverlay.tsx');
const scriptureAlarmApi = read('src/lib/scriptureAlarms.ts');
const cadetTent = read('src/screens/cadet/CadetTent.tsx');
const punctualAlarmsAndGuidance = read('supabase/migrations/20260908100000_ten_minute_alarms_and_newcomer_guidance.sql');
const tentlessCadetGuidance = read('supabase/migrations/20260908110000_guide_existing_tentless_cadets.sql');
const contextualAllMentions = read('supabase/migrations/20260908120000_contextual_all_mentions.sql');
const confirmedPresenceStreak = read('supabase/migrations/20260908130000_confirmed_presence_streak_continuity.sql');
const forwardOnlyStreak = read('supabase/migrations/20260908140000_forward_only_streak_engine.sql');
const persistentRevivalRelicStreaks = read('supabase/migrations/20260916100000_persistent_revival_relic_streaks.sql');
const instructorTreasuryAndRecoveryAnchors = read('supabase/migrations/20260916113000_instructor_treasury_and_recovery_anchors.sql');
const bulkInstructorResourceGrants = read('supabase/migrations/20261005090338_bulk_instructor_resource_grants.sql');
const fortuneAndInstructorCompetition = read('supabase/migrations/20261005120000_fortune_and_instructor_competition.sql');
const instructorBoardsGrantCelebrationsAndVallum = read('supabase/migrations/20261006162107_instructor_boards_grant_celebrations_and_vallum.sql');
const guaranteedInstructorCampTotals = read('supabase/migrations/20261006184005_guarantee_current_instructor_camp_totals.sql');
const fastAuthoritativeInstructorCampTotals = read('supabase/migrations/20261006193000_fast_authoritative_instructor_camp_totals.sql');
const schemaSafeRoleHelpers = read('supabase/migrations/20261006194500_schema_safe_role_helpers.sql');
const instructorTreasury = read('src/components/InstructorTreasury.tsx');
const resilientAccountInheritance = read('supabase/migrations/20260908143000_resilient_account_inheritance.sql');
const guaranteedTentlessTour = read('supabase/migrations/20260909093000_guarantee_tentless_newcomer_tour.sql');
const welcomeSocialNewcomerTour = read('supabase/migrations/20260909113000_welcome_social_newcomer_tour.sql');
const reliableScriptureAlarms = read('supabase/migrations/20260909202000_restore_reliable_scripture_alarms.sql');
const deleteAccountSection = read('src/components/DeleteAccountSection.tsx');
const deleteAccountFunction = read('supabase/functions/delete-account/index.ts');
const newcomerGuide = read('src/components/NewcomerGuide.tsx');
const newcomerGuidanceApi = read('src/lib/newcomerGuidance.ts');
const alarmPreferences = read('src/lib/alarmPreferences.ts');
const browserNotificationSettings = read('src/components/BrowserNotificationSettings.tsx');
const doveNotificationArrivalComponent = read('src/components/DoveNotificationArrival.tsx');
const userAvatar = read('src/components/UserAvatar.tsx');
const resilientImage = read('src/lib/useResilientImage.ts');
const resilientImport = read('src/lib/importWithRetry.ts');
const profileCvModal = read('src/components/ProfileCvModal.tsx');
const messageOpenState = read('src/lib/messageOpenState.ts');
const profilesAndOpenedMessageDelivery = read('supabase/migrations/20260910100000_profiles_and_opened_message_delivery.sql');
const profileCompletionGuidance = read('supabase/migrations/20260910103000_profile_completion_guidance.sql');
const personalScriptureAlarms = read('supabase/migrations/20260913103000_personal_scripture_alarms.sql');
const alarmPushRetries = read('supabase/migrations/20260913110000_alarm_push_retries.sql');
const closedAppAlertsAndAudioCalls = read('supabase/migrations/20260913120000_closed_app_alerts_and_audio_calls.sql');
const audioCallManager = read('src/components/AudioCallManager.tsx');
const audioCallApi = read('src/lib/audioCalls.ts');
const backgroundAlertPrompt = read('src/components/BackgroundAlertPrompt.tsx');
const notificationCenter = read('src/components/NotificationCenter.tsx');
const pushNotifications = read('src/lib/pushNotifications.ts');
const playerNumbers = read('supabase/migrations/20260914100000_player_numbers_birthday_sharing_fcx_ticket.sql');
const playerNumberMarket = read('supabase/migrations/20260914130000_profile_photos_and_player_number_market.sql');
const playerNumberPicker = read('src/components/PlayerNumberPicker.tsx');
const birthdayReactions = read('src/components/BirthdayReactions.tsx');
const birthdayApi = read('src/lib/birthdays.ts');
const cadetStore = read('src/screens/cadet/CadetStore.tsx');
const retainPreviousPagesAssets = read('scripts/retain-previous-pages-assets.cjs');
const orderedAnswersAndMarketContinuity = read('supabase/migrations/20260917100000_ordered_answers_and_market_continuity.sql');
const reliableTentDeletion = read('supabase/migrations/20260917110000_reliable_tent_deletion.sql');
const roadHomeEngine = read('supabase/functions/_shared/road-home-engine.ts');
const weekendQuotesQuizExtensions = read('supabase/migrations/20260919130000_weekend_quotes_quiz_extensions_and_response_board.sql');
const completeDailyQuotesAndOptionalTour = read('supabase/migrations/20260921130000_complete_daily_quotes_and_optional_tour.sql');
const persistentOptionalTourDismissal = read('supabase/migrations/20260921140000_persist_optional_tour_dismissal.sql');
const restoredDailyQuoteExecution = read('supabase/migrations/20260921173000_restore_daily_quote_feed_execution.sql');
const fastDailyQuoteFeeds = read('supabase/migrations/20260921180000_fast_daily_quote_feeds.sql');
const quoteFeedLifetimeTotals = read('supabase/migrations/20260921183000_quote_feed_lifetime_figs_and_rhudes.sql');
const sentryQualification100 = read('supabase/migrations/20260923100000_sentry_qualification_100_streaks.sql');
const tenPersonTentCapacity = read('supabase/migrations/20260923120000_ten_person_tent_join_capacity.sql');
const globalTentDirectionAndQuoteTime = read('supabase/migrations/20260924100000_global_tent_direction_and_quote_release_time.sql');
const tenCadetsPerTentAndShanaAssignment = read('supabase/migrations/20260924130000_ten_cadets_per_tent_and_shana_assignment.sql');
const awardCadenceVisibilityAndRhetoric = read('supabase/migrations/20260920100000_award_cadence_visibility_and_rhetoric.sql');
const storageUploads = read('src/lib/storageUploads.ts');

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.story_mode_world_builds',
  'CREATE TABLE IF NOT EXISTS public.story_mode_world_build_stages',
  'CREATE TABLE IF NOT EXISTS public.story_mode_user_build_progress',
  'CREATE TABLE IF NOT EXISTS public.story_mode_attempt_build_progress',
  'ALTER TABLE public.story_mode_attempt_build_progress ENABLE ROW LEVEL SECURITY',
  'FROM PUBLIC, anon, authenticated',
  'Story Mode construction stages cannot be skipped or duplicated',
  'Every mandatory construction milestone must be settled before level completion',
  "'denarii_earned', 0",
]) {
  assert.ok(noahArkConstruction.includes(required), `Missing Noah/Ark authority boundary: ${required}`);
}
assert.doesNotMatch(noahArkConstruction, /story_mode_marks|INSERT INTO public\.[a-z_]*marks/);
for (const externalSystem of ['game_attempts', 'arena_rooms', 'denarii_ledger_entries', 'daily_game_runs']) {
  assert.doesNotMatch(noahArkConstruction, new RegExp(`(?:INSERT INTO|UPDATE|DELETE FROM) public\\.${externalSystem}`));
}

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.story_mode_environment_sequences',
  'CREATE TABLE IF NOT EXISTS public.story_mode_environment_stages',
  'CREATE TABLE IF NOT EXISTS public.story_mode_attempt_environment_progress',
  'CREATE TABLE IF NOT EXISTS public.story_mode_book_completions',
  'ALTER TABLE public.story_mode_attempt_environment_progress ENABLE ROW LEVEL SECURITY',
  'FROM PUBLIC, anon, authenticated',
  'Story Mode environment stages cannot be skipped or duplicated',
  'Every mandatory Story Mode environment milestone must be settled before level completion',
  'Book I cannot complete before the covenant and rainbow sequence',
  'get_my_story_mode_environment_state',
  'get_my_story_mode_book_completion',
]) {
  assert.ok(noahFloodBook.includes(required), `Missing Flood/Book I authority boundary: ${required}`);
}
assert.doesNotMatch(noahFloodBook, /story_mode_marks|INSERT INTO public\.[a-z_]*marks/);
for (const externalSystem of ['game_attempts', 'arena_rooms', 'denarii_ledger_entries', 'daily_game_runs']) {
  assert.doesNotMatch(noahFloodBook, new RegExp(`(?:INSERT INTO|UPDATE|DELETE FROM) public\\.${externalSystem}`));
}

for (const required of [
  'CREATE OR REPLACE FUNCTION public.ensure_sunday_highlight_reading',
  "'Sunday Scripture Highlights'",
  "'auto_sunday_highlights', true",
  "'5 23 * * 6'",
  'CREATE OR REPLACE FUNCTION public.get_previous_muralis',
  'CREATE OR REPLACE FUNCTION public.get_shared_daily_reading_v2',
  'CREATE TABLE IF NOT EXISTS public.public_scripture_insight_reactions',
  'REVOKE ALL ON TABLE public.public_scripture_insight_reactions FROM PUBLIC, anon, authenticated',
  'CREATE OR REPLACE FUNCTION public.toggle_public_scripture_insight_reaction',
]) {
  assert.ok(sundayPublicReading.includes(required), `Missing Sunday/public-reading boundary: ${required}`);
}
assert.match(quoteQueries, /ensure_sunday_highlight_reading/);
assert.match(sundayPublicReading, /item\.ordinality::text \|\| '\. ' \|\| \(item\.value->>'text'\)/);
assert.match(fcxExperience, /fetchPreviousMuralis/);
assert.match(publicShareScreen, /function SharedReadingView/);
assert.match(publicShareScreen, /toggleSharedInsightReaction/);
assert.match(publicShareScreen, /insight\.comments\.map/);
assert.match(publicShareScreen, /Join Full Circle to share an insight, comment, or reply/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.bible_reference_sort_key',
  'ORDER BY public.bible_reference_sort_key(reference)',
  'LIMIT 10',
  "'source_narrative_id', item.value->>'narrative_id'",
  "scripture_reference = 'Sunday Scripture Highlights'",
  "reflection_prompts = '[]'::jsonb",
  'ORDER BY\n    coalesce(nullif(item.value->>\'engagement_score\'',
]) {
  assert.ok(sundayBiblicalOrder.includes(required), `Missing Sunday biblical-order boundary: ${required}`);
}
assert.match(cadetNarrative, /isSundayRest \? 'Verse of the Week' : 'Verse of the Day'/);
assert.match(cadetNarrative, /isSundayRest \? 'max-h-\[60svh\] p-4'/);
assert.match(cadetNarrative, /max-h-\[calc\(60svh-7\.5rem\)\] overflow-y-auto/);
assert.match(cadetNarrative, /sourceNarrativeId: verse\.source_narrative_id \|\| passage\.source_narrative_id/);
assert.match(cadetNarrative, /item\.narrative_id === sourceNarrativeId/);
assert.match(cadetNarrative, /closedSundayInsights/);
assert.match(cadetNarrative, /setClosedSundayInsights\(\(current\) => current\.filter/);
assert.doesNotMatch(cadetNarrative, /const userExpanded = isSundayRest \|\|/);
assert.doesNotMatch(cadetNarrative, /fetchWeeklyVerseHighlights|setArchiveDate\(highlight\.narrative_date/);
assert.match(publicShareScreen, /isSundayReading \? 'Verse of the Week' : 'Verse of the Day'/);
assert.match(publicShareScreen, /isSundayReading \? 'max-h-\[60svh\] p-4'/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.ensure_sunday_highlight_reading(',
  "reaction.reaction_type = 'amen'",
  'narrative.narrative_date BETWEEN p_reading_date - 6 AND p_reading_date - 1',
  'coalesce(reactions.like_count, 0) DESC',
  "'verse_of_week_rule', 'most_liked_verse_of_day'",
  'SELECT public.ensure_sunday_highlight_reading',
]) {
  assert.ok(sundayMostLikedVerse.includes(required), `Missing most-liked Verse of the Week boundary: ${required}`);
}
assert.match(quoteReactions, /size="xs"/);
assert.match(awardReactions, /size="xs"/);
assert.match(quoteReactions, /fill=\{data\.reacted \? 'currentColor' : 'none'\}/);
assert.match(awardReactions, /fill=\{reaction\.reacted \? 'currentColor' : 'none'\}/);
assert.match(reactionState, /updateReactionOptimistically/);
assert.match(reactionState, /count: Math\.max\(0, Number\(previous\.count \|\| 0\) \+ \(reacted \? 1 : -1\)\)/);
assert.match(cadetDashboard, /setQuoteReactions\(\(current\) => updateReactionOptimistically/);
assert.match(cadetDashboard, /slide\.kind === 'quiz_podium' \? 'quiz-podium-slide-veil'/);
assert.match(read('src/index.css'), /\.quiz-podium-slide-veil[\s\S]*?rgba\(7, 18, 38, 0\.64\)/);
assert.match(read('src/index.css'), /\[data-artwork-theme="day"\]\) \.quiz-podium-slide-veil[\s\S]*?rgba\(255, 255, 255, 0\.66\)/);
assert.match(cadetNarrative, /fill=\{reaction\.reacted \? 'currentColor' : 'none'\}/);
assert.match(publicShareScreen, /setPendingReaction\(key\);\s*applyReaction\(optimisticReacted\);\s*try \{\s*const reacted = await/);
assert.match(tentMessenger, /size === 'xs' \? 'h-4 w-4 text-\[7px\]'/);
assert.match(cadetNarrative, /<MessageAvatar[\s\S]*?profile=\{messageProfile\(item\.user_id/);
assert.match(cadetNarrative, /profile=\{messageProfile\(comment\.user_id/);
assert.match(cadetNarrative, /profile=\{messageProfile\(actor\.user_id/);
assert.match(cadetNarrative, /const participants = insightParticipants\(userInsights\)/);
assert.match(cadetNarrative, /!userExpanded && participants\.length > 0/);
assert.match(cadetNarrative, /reader insight participant/);
assert.match(publicShareScreen, /relative inline-flex h-4 w-4[\s\S]*?<UserAvatar/);
assert.match(instructorApp, /panel_image_honors', label: 'Monthly Honors'/);
// Panel lists may gain new artwork keys without invalidating required panels.
for (const dashboard of [cadetDashboard, sentryApp]) {
  const panels = dashboard.match(/fetchPanelImageSettings\(\[([\s\S]*?)\]/)?.[1] ?? '';
  for (const key of ['welcome', 'arena', 'intertent_welcome', 'fcx', 'honors', 'verse']) {
    assert.ok(panels.includes("'" + key + "'"), 'Missing dashboard artwork key: ' + key);
  }
}
assert.match(cadetSettings, /fetchUserLiveStats\(profile\.id\)/);
assert.match(cadetSettings, /label: 'Figs', value: stats\.figs\.toLocaleString\(\)/);
assert.match(cadetSettings, /label: 'Rhudes', value: stats\.rhudes\.toLocaleString\(\)/);
assert.match(quoteQueries, /\.sort\(\(left, right\) => \(/);
assert.match(quoteQueries, /Number\(right\.current_streak\)[\s\S]*Number\(left\.current_streak\)/);
assert.match(quoteQueries, /\.map\(\(row, index\) => \(\{ \.\.\.row, rank: index \+ 1 \}\)\)/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_quiz_responders',
  "attempt.status IN ('submitted', 'timed_out')",
  'FROM public.question_responses response',
  'REVOKE ALL ON FUNCTION public.get_quiz_responders(uuid) FROM PUBLIC, anon',
  'CREATE OR REPLACE FUNCTION public.get_monthly_vallum_watch',
  "assignment.role = 'instructor'",
  'punctual_actions',
  'insights_written',
  'comments_written',
  'reactions_given',
]) {
  assert.ok(quizRespondersAndMonthlyWatch.includes(required), `Missing quiz/monthly-watch boundary: ${required}`);
}
assert.doesNotMatch(quizRespondersAndMonthlyWatch, /RETURNS TABLE[\s\S]{0,500}(question_payload|correct_answer|response\.answer|talents_scored|score)/i);
assert.match(quizResponders, /fetchQuizResponders/);
assert.match(quizResponders, /Already answered/);
assert.match(quizResponders, /table: 'quiz_attempts'/);
assert.match(quizResponders, /fetchQuizResponseBoard/);
assert.match(quizResponders, /visibleBoard\.map\(\(member\)/);
assert.match(quizResponders, /TENT_HOUSES\.map\(\(house\)/);
assert.match(quizResponders, /answeredByTent\.get\(house\.id\)/);
assert.match(cadetDashboard, /announcement_type === 'weekly_quiz_reminder'[\s\S]*<QuizResponders/);
assert.match(cadetQuiz, /<QuizResponders[\s\S]*sessionId=\{session\.id\}[\s\S]*quizType=\{session\.quiz_type\}/);
assert.match(instructorApp, /title: 'Bethel Stone', description: 'Overall Best Tent of the Month'/);
assert.match(instructorApp, /title: 'Lumen Domus', description: 'Overall Best Tent of the Year'/);
assert.match(instructorApp, /<MonthlyAwardNominees month=\{watchMonth\}/);
const monthlyNominees = read('src/components/MonthlyAwardNominees.tsx');
const monthlyNomineeSql = read('supabase/migrations/20260927072202_monthly_award_nominees.sql');
assert.match(monthlyNominees, /get_monthly_award_nominees/);
assert.match(monthlyNominees, /Potential winner/);
assert.match(monthlyNominees, /role="alert"/);
assert.match(monthlyNominees, /result\?\.month === month/);
assert.match(monthlyNomineeSql, /Instructor access required/);
assert.doesNotMatch(monthlyNomineeSql, /get_marks_board_live|compute_strict_streak/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.fcx_events',
  'CREATE TABLE IF NOT EXISTS public.fcx_registrations',
  'capacity integer NOT NULL DEFAULT 30',
  'FOR UPDATE',
  'Only the instructor can add FCX registrations',
  'REVOKE INSERT, UPDATE, DELETE ON public.fcx_registrations FROM anon, authenticated',
]) {
  assert.ok(fcxExperienceRegistration.includes(required), `Missing FCX registration boundary: ${required}`);
}
assert.match(fcxExperience, /const FCX_START_HOUR = 12/);
assert.match(fcxExperience, /getAppDateTimeMs\(countdownDate, FCX_START_HOUR\)/);
assert.match(fcxExperience, /fullcircle-dove-clean\.png/);
assert.match(fcxExperience, /fullcircle-dove-clean\.png[\s\S]*\{displayTitle\}[\s\S]*text-\[#ffd400\][\s\S]*\(FCX\)/);
assert.doesNotMatch(fcxExperience, /<h2[^>]*>\{visibleExperience\.title\}<\/h2>/);
assert.match(fcxExperience, /min-w-0 whitespace-nowrap text-center text-sm font-black tabular-nums/);
assert.match(profilePhotoEditor, /createPortal\(dialog, document\.body\)/);
assert.match(profilePhotoEditor, /type="range"[\s\S]*aria-label="Profile photo zoom"/);
assert.match(profilePhotoEditor, /context\.drawImage\(/);
assert.match(profilePhotoEditor, /await uploadAvatar\(profile\.id, file\)/);
assert.match(profilePhotoEditor, /readableFetch\(avatarUrl, \{ cache: 'no-store' \}\)/);
assert.match(profilePhotoEditor, /accept="image\/\*,\.heic,\.heif"/);
assert.match(profilePhotoEditor, /setSavedAvatarUrl\(uploadedUrl\)/);
assert.match(profilePhotoEditor, /Crop and adjust current profile photo/);
assert.match(profilePhotoEditor, /setCropFile\(await prepareImageForCropping\(selected\)\)/);
assert.doesNotMatch(profilePhotoEditor, /setCropFile\(selected\)/);
assert.match(profilePhotoEditor, /event\.currentTarget\.value = ''/);
assert.match(profilePhotoEditor, /z-\[2147483645\]/);
assert.doesNotMatch(profilePhotoEditor, /12 \* 1024 \* 1024/);
assert.match(profileCvModal, /bg-bg\/\[0\.45\]/);
assert.match(profileCvModal, /opacityOverride=\{Math\.max\(58/);
assert.equal((tentMessenger.match(/opacityOverride=\{Math\.max\(58/g) || []).length, 2);
assert.match(indexCss, /\.message-space-veil,[\s\S]*\.profile-cv-veil \{[\s\S]*rgba\(7, 20, 43, 0\.34\)/);
assert.match(fcxExperience, /uploadFcxGuestAvatar/);
assert.match(fcxExperience, /Crop participant photo/);
for (const required of [
  'ADD COLUMN IF NOT EXISTS guest_avatar_url text',
  "'avatar_url', COALESCE(profile.avatar_url, entry.guest_avatar_url)",
  'p_guest_avatar_url text DEFAULT NULL',
  'Only the instructor can add FCX registrations',
]) {
  assert.ok(fcxGuestPhotos.includes(required), `Missing FCX guest-photo boundary: ${required}`);
}

for (const required of [
  "v_caller IS NULL OR v_caller IS DISTINCT FROM p_sentry_id",
  "v_reactor_id IS NULL OR v_reactor_id IS DISTINCT FROM p_reactor_user_id",
  "v_caller IS NULL OR v_caller IS DISTINCT FROM p_sentry_id",
  "REVOKE ALL ON FUNCTION public.complete_daily_game_level",
  "REVOKE ALL ON FUNCTION public.use_relic",
]) {
  assert.ok(closure.includes(required), `Missing RPC boundary: ${required}`);
}

for (const table of [
  'denarii_ledger_entries',
  'game_attempts',
  'quiz_attempts',
  'daily_records',
  'role_assignments',
  'relic_inventory',
  'mobile_money_payments',
  'question_responses',
  'daily_game_runs',
  'daily_game_responses',
  'arena_question_decks',
  'arena_trivia_responses',
  'arena_machine_trivia_responses',
]) {
  assert.ok(
    release.includes(`REVOKE INSERT, UPDATE, DELETE ON public.${table} FROM anon, authenticated;`),
    `Authoritative table is not sealed: ${table}`,
  );
}

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const item = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(item);
    return /\.(?:ts|tsx|js|jsx)$/.test(entry.name) ? [item] : [];
  });
}

const sealedTables = [
  'denarii_ledger_entries', 'game_attempts', 'quiz_attempts', 'daily_records',
  'role_assignments', 'relic_inventory', 'mobile_money_payments', 'question_responses',
  'daily_game_runs', 'daily_game_responses', 'daily_game_question_aids',
  'arena_question_decks', 'arena_trivia_responses', 'arena_machine_trivia_responses',
  'relic_usage_log', 'arena_rooms', 'arena_participants', 'scripture_insight_reactions',
  'fcx_events', 'fcx_registrations',
  'denarii_achievement_entries', 'full_circle_economy_rules',
  'streak_achievement_days', 'streak_achievement_baselines',
  'public_scripture_insight_reactions',
  'story_mode_user_build_progress', 'story_mode_attempt_build_progress',
];

for (const file of sourceFiles(path.join(root, 'src'))) {
  const source = fs.readFileSync(file, 'utf8');
  for (const table of sealedTables) {
    const directWrite = new RegExp(
      `\\.from\\(['\"]${table}['\"]\\)[\\s\\S]{0,242}?\\.(?:insert|update|upsert|delete)\\(`,
    );
    assert.ok(!directWrite.test(source), `Direct write to ${table} in ${path.relative(root, file)}`);
  }
}

const installHandler = serviceWorker.match(/addEventListener\('install',[\s\S]*?\n\}\);/)?.[0] || '';
const startupRelease = appIndex.match(/name="full-circle-release" content="(\d+)"/)?.[1];
assert.match(startupRelease || '', /^[1-9]\d*$/, 'Startup shell must declare a positive integer release.');
assert.ok(Number.isSafeInteger(Number(startupRelease)) && Number(startupRelease) >= 270, 'Startup shell must not regress below release 270.');
assert.ok(installHandler.includes('skipWaiting'), 'Service worker must activate the repaired release for the next launch.');
assert.ok(serviceWorker.includes('self.clients.claim()'), 'The repaired worker must replace legacy phone controllers immediately.');
assert.ok(!installHandler.includes('cache.addAll'), 'Optional shell assets must not make service-worker installation all-or-nothing.');
assert.ok(serviceWorker.includes(`CACHE_VERSION = 'full-circle-target-v${startupRelease}'`));
assert.ok(serviceWorker.includes(`CACHE_STORAGE_VERSION = 'full-circle-target-v${startupRelease}'`));
assert.doesNotMatch(serviceWorker, /ROLLBACK_CACHE_PREFIXES/);
assert.ok(serviceWorker.includes(`RECOVERY_MARKER = '${startupRelease}'`) || serviceWorker.includes("RECOVERY_MARKER = CACHE_VERSION.split('-v').pop();"), 'Recovery marker must equal the startup release, directly or through the verified cache version.');
assert.ok(serviceWorker.includes('MINIMUM_SAFE_RELEASE = 177'));
assert.ok(177 <= Number(startupRelease), 'The minimum safe worker release cannot exceed the current release.');
assert.match(serviceWorker, /function releaseDocumentVersion/);
assert.match(serviceWorker, /NAVIGATION_FALLBACK_DELAY_MS = 2_500/);
assert.match(serviceWorker, /MOBILE_DATA_FALLBACK_DELAY_MS = 3_000/);
assert.match(serviceWorker, /response\.clone\(\)\.arrayBuffer\(\)/);
assert.match(serviceWorker, /cdn\.jsdelivr\.net\/gh\/Partner700\/Fullcircle@main\/dist/);
assert.match(serviceWorker, /client\.navigate\(target\.href\)/);
assert.match(serviceWorker, /FULL_CIRCLE_RECOVERY_READY/);
assert.match(serviceWorker, /async function networkFirstNavigation/);
assert.match(serviceWorker, /const releaseRequest = isReleaseAssetPath\(requestedPath\) \? scopedUrl\('index\.html'\) : request/);
assert.match(serviceWorker, /if \(documentRequest\) \{/);
assert.match(serviceWorker, /releaseDocumentVersion\(html\) >= minimumDocumentRelease/);
assert.match(serviceWorker, /isReleaseAssetPath\(target\.pathname\)/);
assert.match(serviceWorker, /Promise\.race\(\[networkRequest, fallbackAfterDelay\]\)/);
assert.match(serviceWorker, /const forceNetwork = isRecoveryNavigation\(request\.url\)/);
assert.match(serviceWorker, /const fallbackAfterDelay = forceNetwork/);
assert.match(serviceWorker, /minimumDocumentRelease: Number\(RECOVERY_MARKER\)/);
assert.match(serviceWorker, /RESET_APP_SHELL/);
assert.match(serviceWorker, /clearAllFullCircleCaches/);
assert.doesNotMatch(serviceWorker, /onclick="location\.reload\(\)"/);
assert.match(serviceWorker, /function fetchReleaseWithFallback/);
assert.match(serviceWorker, /fetchReleaseWithFallback\(releaseRequest, \{\s*cache: 'no-store'/);
assert.doesNotMatch(serviceWorker, /refreshInstalledClient/);
assert.doesNotMatch(serviceWorker, /if \(!installedLaunch && previousWorker === null\) return/);
assert.match(serviceWorker, /async function cacheFirstAsset/);
assert.match(serviceWorker, /function criticalReleaseFiles/);
assert.doesNotMatch(serviceWorker, /entry\.dynamicImports/);
assert.match(serviceWorker, /const cached = await cacheRead\(\(\) => caches\.match\(request, \{ ignoreSearch: true/);
assert.match(serviceWorker, /WARM_APP_SHELL/);
assert.match(serviceWorker, /event\.waitUntil\(warmAppShell\(\)\)/);
assert.match(serviceWorker, /clearTimeout\(hedgeTimer\)/);
assert.match(serviceWorker, /release-manifest\.json/);
assert.ok(serviceWorker.includes("addEventListener('fetch'"), 'The app shell must survive an interrupted phone connection.');
assert.doesNotMatch(installHandler, /clearRetiredFullCircleCaches/);
assert.ok(!offlinePage.includes('.unregister('), 'The fallback must not unregister the worker that is rescuing the phone.');
assert.ok(offlinePage.includes(`RECOVERY_VERSION = '${startupRelease}'`));
assert.ok(!offlinePage.includes('waitForCurrentController'), 'A delayed service-worker handoff must not trap an online phone.');
assert.match(offlinePage, /fetch\(new URL\('index\.html\?fc-connectivity=/);
assert.match(offlinePage, /window\.caches\.match\(indexUrl/);
assert.match(offlinePage, /window\.location\.replace\(new URL\('\.\/\?fc-recovered=/);
assert.match(offlinePage, /isVerifiedAppShell/);
assert.match(offlinePage, /clearBrokenShells/);
assert.ok(serviceWorkerRegistration.includes(`register(\`${'${import.meta.env.BASE_URL}'}fc-worker.js?v=${startupRelease}\``));
assert.match(serviceWorkerRegistration, /postMessage\(\{ type: 'WARM_APP_SHELL' \}\)/);
assert.ok(staleBundleRecovery.includes(`RELEASE_MARKER = '${startupRelease}'`));
assert.doesNotMatch(staleBundleRecovery, /void reloadFreshApp\(true\)/);
assert.doesNotMatch(staleBundleRecovery, /raw\.githack\.com/);
assert.match(staleBundleRecovery, /window\.caches\.delete/);
assert.match(staleBundleRecovery, /lastRecoveryInMemory/);
assert.ok(releaseCache.includes(`2026-10-29-target-v${startupRelease}`));
assert.ok(releaseCache.includes(`full-circle-target-v${startupRelease}`));
assert.doesNotMatch(releaseCache, /full-circle-v147-v15[1-9]/);
assert.match(releaseCache, /mobile privacy mode blocks storage/);
assert.ok(appIndex.includes(`%BASE_URL%manifest.webmanifest?v=${startupRelease}`));
assert.match(appIndex, /href="https:\/\/ovusyeqbmtvfcrlflrbf\.supabase\.co" crossorigin/);
assert.doesNotMatch(appIndex, /kckzqsafzemeijxfohuy/);
assert.ok(appIndex.includes(`var release = '${startupRelease}'`));
assert.ok(appIndex.includes(`var currentCachePrefix = 'full-circle-target-v${startupRelease}'`));
assert.ok(appIndex.includes(`register('%BASE_URL%fc-worker.js?v=${startupRelease}'`));
assert.equal(legacyServiceWorker, serviceWorker, 'The legacy worker URL must install without a second network request.');
assert.match(appIndex, /__fullCircleBootWatchdog/);
assert.match(appIndex, /__repairFullCircleBoot/);
assert.doesNotMatch(appIndex, /registration\.unregister\(\)/);
assert.match(appIndex, /window\.caches\.delete/);
assert.match(appIndex, /verifiedNetworkShell/);
assert.match(appIndex, /force \|\| cacheName\.indexOf\(currentCachePrefix\) !== 0/);
assert.match(appIndex, /searchParams\.set\(marker, release\)/);
assert.match(appIndex, /searchParams\.get\(marker\) === release/);
assert.match(appIndex, /__fullCircleBootRelease/);
assert.match(appIndex, /__loadFullCircleMirror/);
assert.match(appIndex, /tnsorganization\.github\.io\/Full-Circle\//);
assert.match(appIndex, /cdn\.jsdelivr\.net/);
assert.match(appIndex, /onerror="window\.__loadFullCircleMirror\(this\.src\)"/);
assert.match(appIndex, /data-fc-boot-shell/);
assert.ok(appIndex.includes(`name="full-circle-release" content="${startupRelease}"`));
assert.ok(appIndex.includes(`data-full-circle-critical-styles="${startupRelease}"`));
assert.match(appIndex, /html::before\{content:"Opening Full Circle"/);
assert.match(appIndex, /__markFullCircleStylesReady/);
assert.match(appIndex, /__loadFullCircleStyleMirror/);
assert.match(appIndex, /__showFullCircleRecovery/);
assert.match(postbuildScript, /data-full-circle-release-styles/);
assert.match(postbuildScript, /__loadFullCircleMirror/);
assert.ok(builtAppIndex.includes(`<link rel="stylesheet" href="./full-circle-release.css?v=${startupRelease}" data-full-circle-release-styles="true"`));
assert.doesNotMatch(builtAppIndex, /<style data-full-circle-release-styles="true">/);
assert.ok(Buffer.byteLength(builtAppIndex) < 40_000, 'index.html must stay compact enough for weak mobile connections.');
assert.ok(read('dist/full-circle-release.css').includes(`--full-circle-release-style:"${startupRelease}"`));
assert.match(postbuildScript, /relocatedCss/);
assert.match(read('dist/full-circle-release.css'), /url\(\.\/assets\/nunito-latin-wght-normal-[^)]+\.woff2\)/);
assert.match(read('dist/full-circle-release.css'), /url\(\.\/assets\/baloo-2-latin-wght-normal-[^)]+\.woff2\)/);
assert.ok(read('src/main.tsx').includes(`RELEASE_STYLE_MARKER = '${startupRelease}'`));
assert.match(read('src/main.tsx'), /fullcircle:styles-ready/);
assert.match(serviceWorker, /await validReleaseResponse\(response, scopedUrl\('index\.html'\)\)/);
assert.match(serviceWorker, /safeAppNavigationUrl\(urlToOpen\)/);
assert.match(serviceWorker, /'full-circle-release\.css'/);
assert.doesNotMatch(appIndex, /fonts\.(?:googleapis|gstatic)\.com/);
assert.doesNotMatch(builtAppIndex, /fonts\.(?:googleapis|gstatic)\.com/);
assert.match(indexCss, /--font-body: 'Nunito'/);
assert.match(indexCss, /--font-display: 'Baloo 2', 'Nunito'/);
assert.match(indexCss, /@font-face \{[\s\S]{0,250}?font-family: 'Nunito'[\s\S]{0,250}?nunito-latin-wght-normal\.woff2/);
assert.match(indexCss, /@font-face \{[\s\S]{0,250}?font-family: 'Baloo 2'[\s\S]{0,250}?baloo-2-latin-wght-normal\.woff2/);
assert.match(indexCss, /h1,\s*h2,\s*h3,\s*h4,\s*h5,\s*h6[\s\S]{0,120}?font-family: var\(--font-display\)/);
assert.match(indexCss, /\.font-display \{\s*font-family: var\(--font-display\) !important/);
assert.equal(fs.readFileSync(path.join(root, 'src/assets/fonts/nunito-latin-wght-normal.woff2')).subarray(0, 4).toString(), 'wOF2');
assert.equal(fs.readFileSync(path.join(root, 'src/assets/fonts/baloo-2-latin-wght-normal.woff2')).subarray(0, 4).toString(), 'wOF2');
assert.match(read('src/assets/fonts/OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
assert.match(read('public/fonts/OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
assert.match(read('dist/fonts/OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
assert.match(indexCss, /html \{[\s\S]{0,160}?font-family: var\(--font-body\)/);
assert.match(read('tailwind.config.js'), /display: \['var\(--font-display\)'\]/);
assert.match(read('tailwind.config.js'), /sans: \['var\(--font-body\)'\]/);
assert.match(builtAppIndex, /onerror="window\.__loadFullCircleMirror\(this\.src\)"/);
assert.match(offlinePage, /failedRecoveryAttempts >= 2/);
assert.doesNotMatch(offlinePage, /Open Mobile-Data Copy|raw\.githack\.com/);
assert.ok(read('public/manifest.webmanifest').includes(`"start_url": "./?fc-launch=${startupRelease}"`));
assert.match(read('public/manifest.webmanifest'), /"prefer_related_applications": false/);
assert.match(environmentExample, /VITE_SUPABASE_URL=https:\/\/your-project-ref\.supabase\.co/);
assert.match(environmentExample, /VITE_SUPABASE_ANON_KEY=sb_publishable_your_project_key/);
assert.doesNotMatch(environmentExample, /kckzqsafzemeijxfohuy|eyJhbGciOi/);
assert.match(instructorApp, /\$\{supabaseUrl\}\/functions\/v1\/campay-webhook/);
assert.doesNotMatch(instructorApp, /kckzqsafzemeijxfohuy/);
assert.match(supabaseClient, /export const supabaseUrl = 'https:\/\/ovusyeqbmtvfcrlflrbf\.supabase\.co'/);
assert.match(supabaseClient, /export const supabaseAnonKey = 'sb_publishable_/);
assert.doesNotMatch(supabaseClient, /import\.meta\.env\.VITE_SUPABASE/);
assert.doesNotMatch(quoteQueries, /import\.meta\.env\.VITE_SUPABASE/);
assert.doesNotMatch(authContext, /import\.meta\.env\.VITE_SUPABASE/);
assert.doesNotMatch(instructorApp, /import\.meta\.env\.VITE_SUPABASE/);
assert.match(pwaInstallPrompt, /Install \/ Reinstall/);
assert.match(pwaInstallPrompt, /Open in Chrome/);
assert.match(viteConfig, /target: 'es2017'/);
assert.match(appIndex, /Array\.prototype\.flatMap/);
assert.match(appIndex, /Object\.fromEntries/);
assert.match(appIndex, /String\.prototype\.matchAll/);
assert.match(appIndex, /Promise\.allSettled/);
assert.match(authContext, /function storeRoleHint/);
assert.match(authContext, /IDENTITY_CACHE_PREFIX = 'full-circle-identity:'/);
assert.match(authContext, /readCachedIdentity\(data\.session\.user\.id\)/);
assert.match(authContext, /waitForAbortable/);
assert.match(supabaseClient, /async function resilientFetch/);
assert.match(supabaseClient, /const attempts = canRetry \? 2 : 1/);
assert.ok(!pwaInstallPrompt.includes('DISMISSAL_WINDOW_MS'), 'Install access must not disappear for days after dismissal.');
assert.match(pwaInstallPrompt, /Install Full Circle on this device/);
assert.match(pwaInstallPrompt, /Install app[\s\S]*Add to Home Screen/);
assert.match(pwaInstallPrompt, /if \(!isInstalledApp\(\)\) showSoon\(\)/);
assert.match(pwaInstallPrompt, /useState\(isInstalledApp\)/);
assert.match(appIndex, /rel="canonical" href="https:\/\/fullcircle\.partnertai\.com\/"/);
assert.match(appIndex, /hostname\.toLowerCase\(\) === 'www\.fullcircle\.partnertai\.com'/);
assert.match(appIndex, /canonicalUrl\.hostname = 'fullcircle\.partnertai\.com'/);
assert.match(hostingerHeaders, /\^www\\\.fullcircle\\\.partnertai\\\.com\$/);
assert.match(hostingerHeaders, /https:\/\/fullcircle\.partnertai\.com%\{REQUEST_URI\}/);
assert.ok(
  hostingerHeaders.lastIndexOf('^(index\\.html|sw\\.js|fc-worker\\.js|manifest\\.webmanifest|offline\\.html)$')
    > hostingerHeaders.indexOf('^(?!(?:sw|fc-worker)\\.js$).*\\.(js|css)$'),
  'Hostinger must override immutable JS caching for the service worker.',
);
assert.match(hostingerHeaders, /<Files "fc-worker\.js">[\s\S]*Service-Worker-Allowed "\/"/);
assert.match(hostingerHeaders, /<Files "index\.html">[\s\S]*Content-Type "text\/html; charset=UTF-8"/);
assert.match(saturdayQuizReminders, /extract\(isodow[\s\S]*= 6/);
assert.match(saturdayQuizReminders, /'weekly_quiz_reminder'[\s\S]*time '09:15'/);
assert.match(saturdayQuizReminders, /'15 8 \* \* 6'/);
assert.match(weeklyQuizRelease, /time '16:00'/);
assert.match(weeklyQuizRelease, /CREATE TABLE IF NOT EXISTS public\.weekly_quiz_result_releases/);
assert.match(weeklyQuizRelease, /REVOKE ALL ON TABLE public\.weekly_quiz_result_releases FROM PUBLIC, anon, authenticated/);
assert.match(weeklyQuizRelease, /CREATE OR REPLACE FUNCTION public\.release_due_weekly_quiz_results/);
assert.match(weeklyQuizRelease, /v_session\.quiz_type = 'saturday'[\s\S]*weekly_quiz_result_releases/);
assert.match(weeklyQuizRelease, /'\*\/5 15 \* \* 6'/);
assert.match(externalQuestionMetadata, /ADD COLUMN IF NOT EXISTS accepted_answers jsonb/);
assert.match(externalQuestionMetadata, /ADD COLUMN IF NOT EXISTS scripture_reference text/);
assert.match(externalQuestionMetadata, /public\.is_instructor\(auth\.uid\(\)\)/);
assert.match(externalQuestionMetadata, /jsonb_array_elements_text\(coalesce\(v_question\.accepted_answers/);
assert.match(externalQuestionMetadata, /REVOKE ALL ON FUNCTION public\.daily_game_answer_is_correct/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.import_custom_game_questions(p_questions jsonb)',
  "SET search_path = ''",
  'FROM public.role_assignments assignment',
  'jsonb_array_length(p_questions) NOT BETWEEN 1 AND 300',
  'octet_length(p_questions::text) > 2000000',
  'pg_advisory_xact_lock',
  'FROM public.daily_narratives narrative',
  'FROM public.custom_questions existing',
  "'external import'",
  'REVOKE ALL ON FUNCTION public.import_custom_game_questions(jsonb) FROM PUBLIC, anon',
  'GRANT EXECUTE ON FUNCTION public.import_custom_game_questions(jsonb) TO authenticated',
]) {
  assert.ok(atomicGameQuestionImport.includes(required), `Missing atomic game-question import safeguard: ${required}`);
}
assert.doesNotMatch(atomicGameQuestionImport, /existing\.instructor_id = v_user_id/);
assert.equal((atomicGameQuestionImport.match(/\$\$/g) || []).length % 2, 0);
assert.match(quoteQueries, /supabase\.rpc\('import_custom_game_questions', \{ p_questions: payload \}\)/);
assert.match(quoteQueries, /importCustomGameQuestions[\s\S]*supabase\.auth\.refreshSession\(\)/);
assert.doesNotMatch(quoteQueries, /insertCustomQuestions/);
assert.match(instructorApp, /const importedCount = await importCustomGameQuestions\(rowsToInsert\)/);
assert.doesNotMatch(instructorApp, /fetchCustomGameQuestionsForNarrative/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_instructor_custom_game_questions(',
  'SECURITY INVOKER',
  "SET search_path = ''",
  'public.is_instructor(v_user_id)',
  'p_level NOT BETWEEN 1 AND 7',
  'FROM public.custom_questions question',
  'LIMIT 500',
  'REVOKE ALL ON FUNCTION public.get_instructor_custom_game_questions(integer, date, boolean)',
  'GRANT EXECUTE ON FUNCTION public.get_instructor_custom_game_questions(integer, date, boolean)',
]) {
  assert.ok(reliableGameQuestionRefresh.includes(required), `Missing reliable game-question refresh safeguard: ${required}`);
}
assert.match(quoteQueries, /fetchCustomGameQuestions[\s\S]*supabase\.rpc\('get_instructor_custom_game_questions'/);
assert.match(quoteQueries, /get_instructor_custom_game_questions[\s\S]*supabase\.auth\.refreshSession\(\)/);
assert.match(instructorApp, /Promise\.allSettled\(\[[\s\S]*fetchNarratives\(60, true\)[\s\S]*fetchCustomGameQuestions/);
assert.match(instructorApp, /const focusDate = firstQuestion\.narrativeDate \|\| selectedNarrativeDate/);
assert.match(instructorApp, /setSelectedNarrativeDate\(focusDate\)[\s\S]*setSelectedLevel\(focusLevel\)[\s\S]*setSelectedRound\('all'\)/);
assert.match(instructorApp, /The questions were saved, but the list could not refresh/);
assert.match(instructorApp, /rows\.length === 0 && !loadError/);
assert.match(instructorApp, /Retry list/);
assert.match(instructorApp, /const load = useCallback\(async \(\) => \{[\s\S]*?Promise\.allSettled[\s\S]*?setLoadError\(errors\.length > 0 \? errors\.join\(' '\) : null\);/);
assert.match(questionImportPanel, /noticeTone === 'error' \? 'alert' : 'status'/);
assert.match(orderedAnswersAndMarketContinuity, /CREATE OR REPLACE FUNCTION public\.normalize_order_sequence_answer/);
assert.match(orderedAnswersAndMarketContinuity, /IF v_type = 'order_sequence'/);
assert.match(orderedAnswersAndMarketContinuity, /CREATE OR REPLACE FUNCTION public\.quiz_answer_is_correct/);
assert.equal((orderedAnswersAndMarketContinuity.match(/normalize_order_sequence_answer\(/g) || []).length >= 7, true);
assert.match(orderedAnswersAndMarketContinuity, /room\.status = 'waiting'/);
assert.match(orderedAnswersAndMarketContinuity, /DELETE FROM public\.arena_question_decks/);
assert.match(reliableTentDeletion, /CREATE OR REPLACE FUNCTION public\.delete_tent/);
assert.match(reliableTentDeletion, /UPDATE public\.streakboard_snapshots[\s\S]*SET tent_id = NULL/);
assert.match(reliableTentDeletion, /UPDATE public\.leaderboard_weekly_snapshots[\s\S]*SET tent_id = NULL/);
assert.match(reliableTentDeletion, /assignment\.role = 'instructor'/);
assert.match(reliableTentDeletion, /GRANT EXECUTE ON FUNCTION public\.delete_tent\(uuid\) TO authenticated, service_role/);
assert.match(instructorApp, /That tent no longer exists/);
assert.match(instructorApp, /was deleted\. Its members are now available for reassignment/);
assert.match(quizLifecycle, /CREATE OR REPLACE FUNCTION public\.get_my_app_bootstrap/);
assert.match(quizLifecycle, /CREATE OR REPLACE FUNCTION public\.launch_quiz_session/);
assert.match(quizLifecycle, /CREATE OR REPLACE FUNCTION public\.delete_quiz_session_cascade/);
assert.match(quizLifecycle, /v_session\.status = 'scheduled'/);
assert.match(quizLifecycle, /greatest\(25,[\s\S]*Vedette/);
assert.match(quizLifecycle, /Courage Webnjoh/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_my_quiz_runtime_state',
  "'server_now', v_server_now",
  'CREATE OR REPLACE FUNCTION public.prevent_early_quiz_timeout',
  'CREATE TRIGGER trg_prevent_early_quiz_timeout',
  'Quiz time is still running. Your attempt remains open.',
  'Backgrounding the app does not forfeit a quiz attempt.',
  'CREATE TEMP TABLE quiz_attempts_to_resume',
  'CREATE TEMP TABLE quiz_false_forfeit_recovery',
  'public.release_due_weekly_quiz_results()',
  'public.refresh_user_streak_snapshot(recovered.user_id)',
]) {
  assert.ok(resilientQuizAttempts.includes(required), `Missing resilient quiz boundary: ${required}`);
}
for (const required of [
  'fetchMyQuizRuntimeState',
  'serverClockOffsetMs',
  'verifyQuizDeadline',
  'withQuizNetworkRetry',
  'full-circle-quiz-draft:',
  "document.addEventListener('visibilitychange', reconcile)",
  'Saved answers remain safe if the app sleeps or reconnects',
]) {
  assert.ok(cadetQuiz.includes(required), `Missing resilient quiz client behavior: ${required}`);
}
assert.match(cadetQuiz, /forfeitQuizAttemptOnExit/);
assert.match(cadetQuiz, /wakeLock\.request\('screen'\)/);
assert.match(cadetQuiz, /window\.addEventListener\(ACTIVE_QUIZ_EXIT_INTENT_EVENT, forfeitOnExit\)/);
assert.match(cadetQuiz, /document\.addEventListener\('visibilitychange', forfeitWhenHidden\)/);
assert.doesNotMatch(cadetQuiz, /window\.addEventListener\('pagehide', forfeitOnExit\)/);
assert.doesNotMatch(cadetQuiz, /document\.removeEventListener\('visibilitychange', forfeitWhenHidden\);\s*forfeitOnExit\(\)/);
assert.match(quizIntegrity, /full-circle:active-quiz-exit-intent/);
assert.match(appShell, /signalQuizExitFor\(key\)/);
assert.match(cadetApp, /tab === 'quiz' && k !== 'quiz'/);
assert.match(sentryApp, /tab === 'quiz' && next !== 'quiz'/);
assert.match(appErrorBoundary, /window\.addEventListener\('online', this\.retryAfterResume\)/);
assert.match(appErrorBoundary, /document\.addEventListener\('visibilitychange', this\.retryAfterResume\)/);
assert.match(authoritativeStreakLifecycle, /CREATE OR REPLACE FUNCTION public\.streak_day_is_restored/);
assert.match(authoritativeStreakLifecycle, /CREATE OR REPLACE FUNCTION public\.streak_day_is_purchased/);
assert.match(authoritativeStreakLifecycle, /CREATE OR REPLACE FUNCTION public\.streak_day_is_protected/);
assert.match(authoritativeStreakLifecycle, /marked\.attendance_marked_by = p_user_id/);
assert.match(authoritativeStreakLifecycle, /p_record_date < date '2026-08-10'[\s\S]*historical\.streak_valid IS TRUE/);
assert.match(authoritativeStreakLifecycle, /v_credited := v_requirement_met OR v_restored OR v_purchased/);
assert.match(authoritativeStreakLifecycle, /CREATE OR REPLACE FUNCTION public\.use_simons_coin/);
assert.match(authoritativeStreakLifecycle, /Today is already earned\. Simon''s Coin was not used/);
assert.match(authoritativeStreakLifecycle, /Simon''s Coin added one streak day for today/);
assert.match(authoritativeStreakLifecycle, /ELSIF v_protected THEN[\s\S]*A freezer holds the number exactly where it was/);
assert.match(authoritativeStreakLifecycle, /A genuine miss resets the current chain[\s\S]*v_current := 0/);
assert.match(authoritativeStreakLifecycle, /THEN 27[\s\S]*THEN 26/);
assert.match(authoritativeStreakLifecycle, /Restored verified Courage Webnjoh 26-day streak/);
assert.match(authoritativeStreakLifecycle, /SELECT public\.refresh_all_streak_snapshots\(\)/);
assert.match(authoritativeStreakLifecycle, /full-circle-streak-snapshots/);
for (const required of [
  'v_manual_baseline_date',
  'v_snapshot_baseline_date',
  'snapshot.snapshot_date < v_today',
  'snapshot.snapshot_date > v_manual_baseline_date',
  'ORDER BY snapshot.snapshot_date DESC',
  "date '2026-09-01'",
  "= 'ph'",
  "attendance_status = 'present'",
  'Restored PH continuity after verified 1 September weekday completion',
  'public.refresh_user_streak_snapshot(v_ph_user_id)',
]) {
  assert.ok(phStreakContinuity.includes(required), `Missing PH streak continuity boundary: ${required}`);
}
for (const required of [
  'CREATE TABLE IF NOT EXISTS public.dove_questions',
  'CREATE TABLE IF NOT EXISTS public.dove_question_targets',
  'CREATE TABLE IF NOT EXISTS public.dove_question_answers',
  'CREATE TABLE IF NOT EXISTS public.dove_question_participants',
  'ALTER TABLE public.dove_question_answers ENABLE ROW LEVEL SECURITY',
  'REVOKE ALL ON TABLE public.dove_question_answers FROM PUBLIC, anon, authenticated',
  'CREATE OR REPLACE FUNCTION public.publish_dove_question',
  'CREATE OR REPLACE FUNCTION public.get_pending_dove_question',
  'CREATE OR REPLACE FUNCTION public.submit_dove_question_answer',
  'CREATE OR REPLACE FUNCTION public.dismiss_dove_question',
  'CREATE OR REPLACE FUNCTION public.close_dove_question',
  'FOR UPDATE',
  'pg_advisory_xact_lock',
  "'dove_question_cost'",
  "'dove_question_reward'",
  'uq_dove_question_ledger_settlement',
  "v_question.delivery_mode = 'required'",
  'A mandatory question must never lock a low-balance user out forever',
  "notification_type = 'dove_question'",
  "'dove_question_participants'",
]) {
  assert.ok(doveQuestions.includes(required), `Missing Dove Question authority boundary: ${required}`);
}
const pendingDoveQuestionFunction = doveQuestions.match(/CREATE OR REPLACE FUNCTION public\.get_pending_dove_question\(\)[\s\S]*?(?=CREATE OR REPLACE FUNCTION public\.get_dove_question_participants)/)?.[0] || '';
assert.ok(pendingDoveQuestionFunction, 'Pending Dove Question RPC could not be inspected.');
assert.doesNotMatch(pendingDoveQuestionFunction, /'correct_answer'/, 'Pending users must not receive the correct answer.');
for (const required of [
  'publishDoveQuestion',
  'fetchPendingDoveQuestion',
  'submitDoveQuestionAnswer',
  'dismissDoveQuestion',
  'closeDoveQuestion',
]) {
  assert.ok(doveQuestionApi.includes(required), `Missing typed Dove Question operation: ${required}`);
}
for (const required of [
  'Send a Dove Question',
  'Send with the Dove',
  "setDeliveryMode('optional')",
  "setDeliveryMode('required')",
  'sound-assets/dove-questions/',
  'ParticipantStack',
  'fetchInstructorDoveQuestionParticipants',
]) {
  assert.ok(doveQuestionManager.includes(required), `Missing instructor Dove Question behavior: ${required}`);
}
for (const required of [
  'createPortal',
  'fetchPendingDoveQuestion',
  'submitDoveQuestionAnswer',
  'dove_question_targets',
  'dove_question_participants',
  'Answer to continue',
  'z-[2147483600]',
  'isSoundscapeEnabled',
  'audio.loop = true',
]) {
  assert.ok(doveQuestionOverlay.includes(required), `Missing global Dove Question behavior: ${required}`);
}
assert.match(pushDelivery, /"challenge", "dove_question", "mine", "quiz", "quiz_release", "weekly_quiz_reminder"/);
assert.match(authenticatedOverlays, /DoveQuestionOverlay/);
assert.match(instructorApp, /DoveQuestionManager/);
for (const required of [
  'streakboard_one_user_per_day_idx',
  'ON CONFLICT (snapshot_date, user_id) DO UPDATE',
  "date '2026-08-24'",
  'current_streak = 28',
  'Verified Courage Webnjoh at 28 through 2026-08-24',
  'SELECT public.refresh_all_streak_snapshots()',
  "'7 * * * *'",
]) {
  assert.ok(atomicStreakSnapshots.includes(required), `Missing atomic streak repair: ${required}`);
}
assert.match(verifiedStreakRollForward, /date '2026-08-22'/);
assert.match(verifiedStreakRollForward, /THEN 27[\s\S]*THEN 26/);
assert.match(verifiedStreakRollForward, /replay later evidence/);
assert.match(verifiedStreakRollForward, /refresh_user_streak_snapshot\(baseline\.user_id\)/);
assert.ok(
  !verifiedStreakRollForward.includes('verified_streak - CASE'),
  'Verified close-of-day totals must not subtract a later completed day.',
);
assert.match(quoteQueries, /current_streak: visibleStreak/);
assert.ok(!quoteQueries.includes('streak.current_streak === 0'), 'A canonical zero must not trigger a local streak reconstruction.');
assert.match(quoteQueries, /if \(!liveStats\) throw error/);
assert.ok(!quoteAuthorStats.includes('Math.max(feedStreak'), 'Quote streaks must use the canonical public value exactly.');
assert.match(authContext, /get_my_app_bootstrap/);
const signInHandler = authContext.match(/const signIn = useCallback\([\s\S]*?const signUp = useCallback/)?.[0] || '';
assert.ok(!signInHandler.includes("supabase.auth.signOut"), 'Sign-in must replace retained sessions without a SIGNED_OUT race.');
assert.match(authContext, /if \(!sess && authOperationRef\.current\) return/);
assert.match(authContext, /if \(sess && authOperationRef\.current && event !== 'TOKEN_REFRESHED'\) return/);
assert.match(authContext, /Account creation',/);
assert.match(authContext, /Account setup',/);
assert.match(authContext, /Primary account setup failed; trying profile bootstrap/);
assert.match(authContext, /profileRef\.current\?\.id === userId/);
assert.match(authContext, /supabase\.auth\.resend\(\{/);
assert.match(authContext, /emailRedirectTo: emailConfirmationRedirectUrl\(\)/);
assert.match(rootApp, /<AuthScreen[\s\S]*initialMode="signin"/);
assert.match(authScreen, /initialMode = 'signin'/);
assert.match(authScreen, /<form[\s\S]*noValidate/);
assert.match(authScreen, /password\.length < 6/);
assert.match(authScreen, /signupNotice[\s\S]*setMode\('signin'\)[\s\S]*setConfirmPassword\(''\)/);
assert.match(authScreen, /role="alert" aria-live="assertive"/);
assert.match(readingDrafts, /full-circle-reading-draft-v1/);
assert.match(readingDrafts, /openVerse: number \| null/);
assert.match(appContinuity, /fc-app-continuity-/);
assert.match(appContinuity, /excludedTabs\.includes\(tab\)/);
assert.match(appShell, /persistContinuedScroll/);
assert.match(appShell, /document\.visibilityState === 'hidden'/);
assert.match(cadetNarrative, /readReadingDraft\(profileId, activeDate\)/);
assert.match(cadetNarrative, /writeReadingDraft\(profile\.id, activeDate, draftSnapshotRef\.current\)/);
assert.match(cadetNarrative, /document\.addEventListener\('visibilitychange', persistWhenHidden\)/);
assert.doesNotMatch(cadetNarrative, /drafts\[item\.verse_reference\] = item\.body/);
assert.match(cadetQuiz, /Update Answer/);
assert.ok(!cadetQuiz.includes('if (showFeedback) return;'), 'Saved quiz answers must remain editable until final submission.');
assert.match(cadetQuiz, /session\.status === 'scheduled'/);
assert.ok(!instructorApp.includes('Countdown (minutes)'), 'Quiz countdown must be derived from the programmed start time.');
assert.ok(!instructorApp.includes('Wait Time (min before quiz opens)'), 'Quiz builder must not expose a manual countdown setting.');
assert.match(instructorApp, /deleteQuizSession/);
assert.match(instructorApp, /destination="quiz"/);
assert.match(instructorApp, /destination="game"/);
assert.ok(!packageManifest.includes('preserve-release-assets'), 'Builds must not accumulate obsolete release chunks.');
assert.doesNotMatch(viteConfig, /inlineDynamicImports:\s*true/);
assert.match(viteConfig, /manualChunks/);
assert.match(rootApp, /const CadetApp = lazy/);
assert.match(rootApp, /const SentryApp = lazy/);
assert.match(rootApp, /const InstructorApp = lazy/);
assert.match(rootApp, /const AuthenticatedOverlays = lazy/);
assert.ok(!cadetApp.includes('lazy('), 'Cadet workspaces must not depend on later Hostinger chunk uploads.');
assert.match(pagesWorkflow, /cp dist\/index\.html dist\/404\.html/);
assert.ok(!pagesWorkflow.includes('npm ci'), 'The emergency mirror must publish the verified build without rebuilding it.');
assert.match(pagesWorkflow, /actions\/deploy-pages@v4/);
assert.match(doveComponent, /stableDoveArtwork = publicAsset\('icons\/fullcircle-dove-clean\.png'\)/);
assert.match(doveComponent, /fallbackLoaded/);
assert.match(boardRow, /<span>\{value\}<\/span>[\s\S]*?<ArrowUp/);
assert.match(cadetLeaderboard, /baseline_value/);
assert.match(cadetLeaderboard, /snapshot_date: today/);
assert.match(persistentBoardMovements, /ADD COLUMN IF NOT EXISTS day_movement/);
assert.match(persistentBoardMovements, /ELSE snapshot\.day_movement/);
assert.match(persistentBoardMovements, /day_record = snapshot\.day_record OR live\.is_new_record/);
assert.match(persistentBoardMovements, /timezone\('Africa\/Douala', now\(\)\)::date/);
assert.match(cadetLeaderboard, /get_competitive_board_movements/);
assert.match(cadetLeaderboard, /rowsFromBoardPayload/);
assert.match(cadetLeaderboard, /resolveBoardMovement/);
assert.match(cadetLeaderboard, /useState<BoardTab>\(\(\) => instructorMode \? 'instructor_narratives' : 'streak'\)/);
assert.match(cadetLeaderboard, /Streak board recovery/);
assert.match(cadetLeaderboard, /streakRowsWithHistory\.length === 0/);
assert.match(boardMovementResolver, /if \(current > previous\) return 1/);
assert.match(boardMovementResolver, /if \(rank > priorRank\) return -1/);
assert.match(boardRow, /data-board-movement="up"/);
assert.match(boardRow, /data-board-movement="down"/);
assert.match(repairedBoardMovements, /FOR v_live IN/);
assert.match(repairedBoardMovements, /WHEN v_live\.current_value > v_live\.previous_value THEN 1/);
assert.match(repairedBoardMovements, /ELSE snapshot\.day_movement/);
assert.match(repairedBoardMovements, /timezone\('Africa\/Douala', now\(\)\)::date/);
assert.match(boardMovements, /CREATE TABLE IF NOT EXISTS public\.challenge_board_daily_snapshots/);
assert.match(boardMovements, /row_data jsonb/);
assert.match(boardMovements, /WHEN row\.current_value > COALESCE\(prior\.current_value, saved\.opening_value\) THEN 1/);
assert.match(boardMovements, /WHEN row\.current_rank > COALESCE\(prior\.current_rank, saved\.opening_rank, row\.current_rank\) THEN -1/);
assert.match(boardMovements, /REVOKE ALL ON TABLE public\.challenge_board_daily_snapshots FROM PUBLIC, anon, authenticated/);
assert.match(statFirstBoardMovements, /WHEN ranked\.current_value > ranked\.previous_value THEN 1/);
assert.match(statFirstBoardMovements, /WHEN ranked\.current_value < ranked\.previous_value THEN -1/);
assert.match(statFirstBoardMovements, /WHEN ranked\.current_position < ranked\.previous_position THEN 1/);
assert.match(statFirstBoardMovements, /WHEN ranked\.current_position > ranked\.previous_position THEN -1/);
assert.match(statFirstBoardMovements, /entry\.created_at < v_midnight/);
assert.match(statFirstBoardMovements, /attempt\.completed_at < v_midnight/);
assert.match(instructorApp, /Rumor is the weekly Vallum/);
assert.match(instructorApp, /fetchMarksBoard\(\)/);
assert.match(scriptureInsightReactions, /reaction_type IN \('heart', 'lightbulb'\)/);
assert.match(scriptureInsightReactions, /v_user_id uuid := auth\.uid\(\)/);
assert.match(scriptureInsightReactions, /REVOKE ALL ON TABLE public\.scripture_insight_reactions FROM PUBLIC, anon, authenticated/);
assert.ok(!cadetDashboard.includes('setHeroIndex(0)'), 'Cadet background refresh must not reset the slideshow.');
assert.ok(!sentryApp.includes('setQuoteIndex(0)'), 'Sentry background refresh must not reset the slideshow.');
assert.ok(!cadetApp.includes('fetchLedgerTotal'), 'Cadet toolbar refresh must not duplicate the reliable balance request.');
const cadetToolbarRefresh = cadetApp.slice(cadetApp.indexOf('const loadToolbarStats ='), cadetApp.indexOf('const refreshWallet ='));
assert.ok(!cadetToolbarRefresh.includes('fetchStrictStreak'), 'Cadet toolbar refresh must not duplicate the reliable streak request.');
assert.match(cadetApp, /toolbarRequestRef/);
assert.match(cadetApp, /notificationRefreshQueuedRef/);
assert.match(cadetDashboard, /fetchNarrative\(today\)\.then\(\(narrative\) =>/);
assert.match(cadetDashboard, /void fetchDailyVerseReactions/);
assert.ok(
  !cadetDashboard.includes("setNarrative(narr.status === 'fulfilled' ? narr.value : null)"),
  'A transient dashboard request failure must not erase confirmed content.',
);
assert.match(sentryApp, /fetchPublicStreakDetails\(memberIds\)/);
assert.ok(!sentryApp.includes('Promise.all(memberIds.map'), 'Sentry startup must batch cadet streak reads.');
assert.match(batchedStreakHydration, /CREATE OR REPLACE FUNCTION public\.get_public_streak_details/);
assert.match(batchedStreakHydration, /LEFT JOIN LATERAL public\.get_authoritative_streak/);
assert.match(batchedStreakHydration, /REVOKE ALL ON FUNCTION public\.get_public_streak_details\(uuid\[\]\) FROM PUBLIC, anon/);
assert.match(batchedStreakHydration, /GRANT EXECUTE ON FUNCTION public\.get_public_streak_details\(uuid\[\]\)[\s\S]*authenticated, service_role/);
assert.match(sentryApp, /scheduleMemberRefresh/);
assert.match(quoteQueries, /bootstrapDailyRemindersInBackground\(\)/);
assert.ok(
  !quoteQueries.includes("try { await supabase.rpc('ensure_daily_reminders')"),
  'Reading announcements must not wait for reminder maintenance.',
);
assert.match(messagingContext, /if \(error\) return/);
assert.match(messagingContext, /window\.addEventListener\('online', refreshWhenVisible\)/);
assert.match(instructorApp, /if \(t\.status === 'fulfilled'\) setTents\(t\.value\)/);
assert.match(frenchUi, /const lastAppliedText = new WeakMap<Text, string>\(\)/);
assert.match(frenchUi, /current !== lastApplied/);
assert.match(relicRecovery, /denarii_cost = 60000/);
assert.match(relicRecovery, /money_price_usd = NULL/);
assert.match(relicRecovery, /restore_thiefs_request_history\(v_use\.user_id, v_cutoff\)/);
assert.match(relicRecovery, /CREATE OR REPLACE FUNCTION public\.get_authoritative_streak/);
assert.match(sentryStreakRecovery, /marked\.attendance_marked_by = p_user_id/);
assert.ok(!sentryStreakRecovery.includes('JOIN public.tent_members cadet_member'), 'Historical sentry duty must not depend on current tent membership.');
assert.match(authoritativeRestitution, /historical\.streak_valid IS TRUE/);
assert.match(authoritativeRestitution, /restitution\.source = 'thiefs_request'/);
assert.match(authoritativeRestitution, /LIKE ANY \(ARRAY\['%thiefsrequest%', '%thievesrequest%'\]\)/);
assert.match(authoritativeRestitution, /v_complete := public\.streak_requirement_met\(p_user_id, v_check\)/);
assert.ok(!authoritativeRestitution.includes('JOIN public.tent_members cadet_member'), 'Restitution must preserve historical sentry duty after tent changes.');
assert.match(materializedRestitution, /ON CONFLICT \(user_id, record_date\) DO UPDATE/);
assert.match(materializedRestitution, /SET streak_valid = true/);
assert.match(materializedRestitution, /WHEN extract\(dow FROM v_check\) = 0 THEN v_complete/);
assert.match(materializedRestitution, /restoration\.source IN \('relic', 'redemption', 'thiefs_request'\)/);
assert.match(verifiedStreakBaseline, /coalesce\(snapshot\.current_streak, 0\) > 0/);
assert.match(verifiedStreakBaseline, /v_current := greatest\(v_current, v_baseline_current\)/);
assert.match(verifiedStreakBaseline, /v_longest := greatest\(v_longest, v_baseline_longest, v_current\)/);
assert.ok(!read('src/components/PanelImageBackdrop.tsx').includes('panel-image-mode-veil absolute inset-0'), 'Panel images must not stack a second full-card mode veil.');
assert.match(scriptureDeepLinks, /'verse_reference', v_verse_reference/);
assert.match(scriptureDeepLinks, /'narrative_id', v_narrative_id/);
assert.match(pushDelivery, /destinationParams\.set\("fc-verse"/);
assert.match(scriptureNavigation, /scrollIntoView|SCRIPTURE_TARGET_KEY/);
assert.match(appShell, /app-safe-header fixed left-0 right-0 top-0/);
assert.match(appShell, /style=\{\{ height: headerHeight \}\}/);
for (const messageTable of [
  'tent_messages',
  'direct_messages',
  'arena_room_messages',
  'quiz_waiting_messages',
  'daily_quote_comments',
  'daily_verse_comments',
]) {
  assert.match(messageMentions, new RegExp(`AFTER INSERT ON public\\.${messageTable}`));
}
assert.match(messageMentions, /'message_mention'/);
assert.match(messageMentions, /PERFORM public\.notify_user/);
assert.match(directMessageNotifications, /CREATE OR REPLACE FUNCTION public\.notify_direct_message_recipient/);
assert.match(directMessageNotifications, /AFTER INSERT ON public\.direct_messages/);
assert.match(directMessageNotifications, /'direct_message'/);
assert.match(quoteQueries, /\.from\('daily_quote_comments'\)/);
assert.match(quoteReactions, /previewLimit = 2/);
assert.match(quoteReactions, /previewComments = scrollableCommentPreview \? comments : comments\.slice\(0, Math\.max\(0, previewLimit\)\)/);
assert.match(toolbarStats, /CREATE OR REPLACE FUNCTION public\.get_my_toolbar_stats\(\)/);
assert.match(read('supabase/migrations/20260816090000_versioned_toolbar_stats.sql'), /CREATE OR REPLACE FUNCTION public\.get_my_toolbar_stats_v2\(\)/);
assert.match(toolbarStats, /SECURITY DEFINER/);
assert.match(toolbarStats, /public\.get_user_denarii_total\(caller\.user_id\)/);
assert.match(toolbarStats, /public\.compute_strict_streak\(caller\.user_id\)/);
assert.ok(!toolbarStats.includes('get_marks_board_live'), 'Toolbar counters must not depend on a board RPC.');

assert.match(arenaGenerator, /\? 120 : 19/);
assert.match(arenaGenerator, /get_arena_quiz_question_pool/);
assert.match(arenaGenerator, /previous Weekly or Fortune quizzes/);
assert.match(arenaGenerator, /type === "standard_text" && !isSingleWordAnswer\(correctAnswer\)/);
assert.doesNotMatch(arenaGenerator, /OPENAI_API_KEY|chat\/completions|FALLBACK_FACTS|ARENA_BANKS/);
assert.match(roadHomeEngine, /type === 'standard_text' && correctAnswer\.split\(\/\\s\+\//);
const arenaQuizArchive = read('supabase/migrations/20260904120000_arena_uses_prior_quiz_questions.sql');
assert.match(arenaQuizArchive, /session\.quiz_type IN \('saturday', 'fortune'\)/);
assert.match(arenaQuizArchive, /session\.live_closes_at < now\(\)/);
assert.match(arenaQuizArchive, /REVOKE ALL ON FUNCTION public\.get_arena_quiz_question_pool\(integer\) FROM PUBLIC, anon, authenticated/);

for (const required of [
  "v_user_id IS NULL OR v_user_id IS DISTINCT FROM p_user_id",
  "v_local_now::time >= time '21:00'",
  'find_latest_recoverable_streak_gap',
  "protection.source IN ('relic', 'redemption')",
  "v_relic.effect_type NOT IN",
  "No unrepaired streak-breaking day was found",
  'relic_recovery_repairs',
]) {
  assert.ok(streakIntegrity.includes(required), `Missing deterministic streak boundary: ${required}`);
}

assert.match(supabaseConfig, /\[functions\.campay-webhook\][\s\S]*?verify_jwt = false/);
assert.match(supabaseConfig, /\[functions\.send-push-notification\][\s\S]*?verify_jwt = false/);
assert.match(targetPushRouting, /nffqohxdelaglrmuzjwb\.supabase\.co\/functions\/v1\/send-push-notification/);
assert.match(targetPushRouting, /CREATE OR REPLACE FUNCTION private\.push_delivery_endpoint\(\)/);
assert.match(targetPushRouting, /pg_get_functiondef\(p\.oid\)/);
assert.match(targetPushRouting, /configured_routes < 3/);
assert.match(targetPushRouting, /remaining_old_routes <> 0/);
assert.match(targetPushRouting, /remaining_direct_routes <> 0/);
assert.match(campayWebhook, /requestedPayment\.user_id !== authenticatedUserId/);
assert.doesNotMatch(campayWebhook, /ageMs >= 35_000/);
assert.match(campayWebhook, /Keep an unconfirmed transaction pending/);
assert.match(campayWebhook, /payment\.purchase_kind === "subscription"/);
assert.match(campayCheckout, /fetchSubscriptionProduct/);
assert.match(campayCheckout, /campayEnvironment === "DEV" \? "demo" : "live"/);
assert.match(campayCheckout, /quote_only === true/);
assert.match(campayCheckout, /displayedAmountXaf[\s\S]*?!== amountXaf/);
assert.match(campayCheckout, /normalizeCampayPhone/);
assert.match(campayCheckout, /from: campayPhone/);
assert.match(campayCheckout, /sender_phone: campayPhone/);
assert.doesNotMatch(campayCheckout, /from: customer_phone/);
assert.match(campayWebhook, /verifyCampayCallbackSignature/);
assert.match(campayShared, /header\.alg !== "HS256"/);
assert.match(campayShared, /return \/\^2376\\d\{8\}\$\//);
assert.match(campayWebhook, /payloadDetails\.signature/);
assert.match(campayWebhook, /query\.get\("signature"\)/);
assert.match(campayWebhook, /to: payoutPhone/);
assert.match(campayDemoSubscription, /demo_amount_xaf integer NOT NULL DEFAULT 25/);
for (const required of [
  'subscription_payment_deliveries',
  'finalize_subscription_payment',
  "purchase_kind <> 'subscription'",
  'REVOKE INSERT, UPDATE, DELETE ON public.subscriptions FROM anon, authenticated',
  'ON CONFLICT (payment_id) DO NOTHING',
]) {
  assert.ok(campaySubscriptions.includes(required), `Missing subscription payment boundary: ${required}`);
}
assert.match(subscriptionScreen, /MTN MoMo/);
assert.match(subscriptionScreen, /Orange Money/);
assert.doesNotMatch(subscriptionScreen, /checkout is not connected yet/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.has_current_subscription_access',
  "subscription.status = 'trial'",
  'subscription.trial_ends_at > now()',
  "subscription.status = 'active'",
  'subscription.current_period_end > now()',
  'SUBSCRIPTION_REQUIRED',
  'enforce_subscription_daily_records',
  'enforce_subscription_daily_game_runs',
  'enforce_subscription_game_attempts',
  'enforce_subscription_quiz_attempts',
  'enforce_subscription_denarii_ledger',
  'enforce_subscription_scripture_insights',
  'enforce_subscription_tent_messages',
  'enforce_subscription_tent_group_messages',
  'enforce_subscription_direct_messages',
  "notification_type NOT IN ('message', 'direct_message', 'message_mention')",
  'public.has_current_subscription_access(auth.uid())',
]) {
  assert.ok(subscriptionAccess.includes(required), `Missing expired-subscription boundary: ${required}`);
}
assert.match(subscriptionAccessContext, /trial_ends_at[\s\S]*getTime\(\) <= nowMs/);
assert.match(subscriptionAccessContext, /current_period_end[\s\S]*getTime\(\) <= nowMs/);
assert.match(tentMessenger, /requireSubscription\(\)/);
assert.match(tentMessenger, /if \(!hasAccess\) return null/);
assert.match(cadetNarrative, /Subscribe to write an insight/);
assert.match(cadetNarrative, /if \(!requireSubscription\(\)\) return/);
assert.match(sentryApp, /DashboardHeroSlideshow/);
assert.match(sentryApp, /kind: 'custom'/);

for (const required of [
  "APP_TIME_ZONE = 'Africa/Douala'",
  'getAppDateTimeMs',
  'getDateDaysAgoISO',
]) {
  assert.ok(
    read('src/lib/constants.ts').includes(required) || calendarUtilities.includes(required),
    `Missing authoritative app-calendar behavior: ${required}`,
  );
}

const appShellBlock = serviceWorker.match(/const APP_SHELL = \[([\s\S]*?)\];/)?.[1] || '';
const appShellPaths = [...appShellBlock.matchAll(/'([^']+)'/g)].map((match) => match[1]);
for (const assetPath of appShellPaths) {
  if (assetPath === '/' || assetPath === '/index.html') continue;
  assert.ok(fs.existsSync(path.join(root, 'public', assetPath)), `Missing service-worker shell asset: ${assetPath}`);
}

const manifest = JSON.parse(read('public/manifest.webmanifest'));
for (const asset of [...(manifest.icons || []), ...(manifest.screenshots || [])]) {
  const assetPath = String(asset.src || '').split('?')[0].replace(/^\//, '');
  assert.ok(assetPath && fs.existsSync(path.join(root, 'public', assetPath)), `Missing manifest asset: ${asset.src}`);
}

for (const migrationName of [
  '20260810130000_identity_streak_security_hardening.sql',
  '20260810131000_server_authoritative_quizzes.sql',
  '20260810132000_economy_and_relic_integrity.sql',
  '20260810133000_atomic_campay_confirmation.sql',
  '20260810134000_private_authoritative_arena_questions.sql',
  '20260810135000_arena_and_balance_integrity.sql',
  '20260810140000_server_authoritative_daily_games.sql',
  '20260810141000_profile_contact_privacy.sql',
  '20260810142000_road_home_atomic_settlement.sql',
  '20260810143000_release_integrity_followup.sql',
  '20260810144000_final_rpc_security_closure.sql',
  '20260810145000_deterministic_streak_calculator.sql',
  '20260818100000_active_answer_figs_and_payment_delivery.sql',
  '20260818113000_freezer_lifecycle_and_rare_rewards.sql',
  '20260819100000_tent_group_chat.sql',
  '20260819103000_quote_comment_replies.sql',
  '20260822110000_saturday_quiz_reminders.sql',
  '20260822120000_weekly_quiz_4pm_release.sql',
  '20260822130000_external_question_import_metadata.sql',
  '20260822140000_quiz_lifecycle_startup_and_streak_repairs.sql',
  '20260823120000_persist_board_movements_all_day.sql',
  '20260824100000_fcx_experience_registration.sql',
  '20260824110000_campay_subscriptions.sql',
  '20260824113000_campay_demo_subscription_price.sql',
  '20260824120000_enforce_subscription_feature_access.sql',
  '20260824130000_courage_28_and_atomic_streak_snapshots.sql',
  '20260825100000_account_bootstrap_and_live_activity.sql',
  '20260825110000_repair_board_movement_visibility.sql',
  '20260825120000_fcx_guest_photos.sql',
  '20260826100000_account_access_bootstrap_repair.sql',
  '20260827100000_preserve_attendance_corrections.sql',
]) {
  const migration = read(`supabase/migrations/${migrationName}`);
  assert.equal((migration.match(/\$\$/g) || []).length % 2, 0, `Unbalanced SQL function delimiter in ${migrationName}`);
}

for (const required of [
  'INSERT INTO public.profiles',
  "VALUES (v_user_id, 'cadet', 'active'",
  "publication_table.pubname = 'supabase_realtime'",
  "'daily_records'",
  "'denarii_ledger_entries'",
  "'scripture_verse_insights'",
]) {
  assert.ok(accountBootstrapAndLiveActivity.includes(required), `Missing account/live-activity repair: ${required}`);
}

assert.match(rootApp, /Restoring your account/);
assert.match(authenticatedOverlays, /DenariiGainAnimation/);
assert.match(authContext, /setSession\(recoveredSession\)/);
for (const required of [
  'ON CONFLICT (id) DO UPDATE',
  "assignment.status IN ('active', 'approved')",
  'NOT EXISTS (',
  'JOIN auth.users auth_user ON auth_user.id = profile.id',
  'GRANT EXECUTE ON FUNCTION public.get_my_app_bootstrap() TO authenticated',
]) {
  assert.ok(accountAccessBootstrapRepair.includes(required), `Missing account-access bootstrap repair: ${required}`);
}

for (const required of [
  "VALUES ('canonical', 1, 6000, 1, 6, 300, now())",
  'CREATE OR REPLACE FUNCTION public.calculate_normalized_marks',
  'CREATE TABLE IF NOT EXISTS public.denarii_achievement_entries',
  'CREATE UNIQUE INDEX IF NOT EXISTS denarii_achievement_reference_uidx',
  'ALTER TABLE public.denarii_achievement_entries ENABLE ROW LEVEL SECURITY',
  'REVOKE ALL ON TABLE public.denarii_achievement_entries FROM PUBLIC, anon, authenticated',
  'CREATE TRIGGER denarii_achievement_capture',
  'public.get_qualifying_denarii_total(active.user_id, NULL)',
  'LEFT JOIN LATERAL public.compute_strict_streak(active.user_id)',
  'public.calculate_normalized_marks(',
  'CREATE TABLE IF NOT EXISTS public.normalized_economy_board_daily_snapshots',
  "snapshot.formula_version = 'phase1-v1'",
]) {
  assert.ok(normalizedEconomy.includes(required), `Missing normalized-economy boundary: ${required}`);
}
assert.doesNotMatch(
  normalizedEconomy.match(/CREATE OR REPLACE FUNCTION public\.get_marks_board_live\(\)[\s\S]*?\$\$;/)?.[0] || '',
  /wallet_denarii\s*\+|total_denarii[^\n]*\+|rhudes[^\n]*\*\s*5000|total_figs[^\n]*\*\s*100/,
);
assert.match(normalizedEconomy, /REVOKE ALL ON FUNCTION public\.calculate_normalized_marks[\s\S]*FROM PUBLIC, anon, authenticated/);
assert.match(normalizedEconomy, /GRANT EXECUTE ON FUNCTION public\.get_marks_board_live\(\) TO authenticated, service_role/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.streak_achievement_days',
  'PRIMARY KEY (user_id, achievement_date)',
  'CREATE TABLE IF NOT EXISTS public.streak_achievement_baselines',
  'ALTER TABLE public.streak_achievement_days ENABLE ROW LEVEL SECURITY',
  'REVOKE ALL ON TABLE public.streak_achievement_days FROM PUBLIC, anon, authenticated',
  'ALTER TABLE public.streak_achievement_baselines ENABLE ROW LEVEL SECURITY',
  'REVOKE ALL ON TABLE public.streak_achievement_baselines FROM PUBLIC, anon, authenticated',
  'CREATE OR REPLACE FUNCTION public.record_streak_achievement_day',
  'CREATE OR REPLACE FUNCTION public.get_lifetime_qualifying_streak_days',
  'public.get_lifetime_qualifying_streak_days(active.user_id, NULL)',
  'raw.lifetime_qualifying_streak_days',
  "snapshot.formula_version = 'phase1b-v2'",
]) {
  assert.ok(
    cumulativeStreakEconomy.includes(required),
    `Missing cumulative Streak economy boundary: ${required}`,
  );
}
assert.match(
  cumulativeStreakEconomy,
  /REVOKE ALL ON FUNCTION public\.record_streak_achievement_day\(uuid, date\)[\s\S]*FROM PUBLIC, anon, authenticated/,
);
assert.match(
  cumulativeStreakEconomy,
  /public\.calculate_normalized_marks\(\s*raw\.lifetime_qualifying_streak_days,/,
);
assert.doesNotMatch(
  cumulativeStreakEconomy.match(
    /CREATE OR REPLACE FUNCTION public\.get_member_mark_components\(\)[\s\S]*?\$\$;/,
  )?.[0] || '',
  /public\.calculate_normalized_marks\(\s*raw\.current_streak,/,
);
for (const required of [
  'CREATE TABLE IF NOT EXISTS public.streak_achievement_verified_restorations',
  'ALTER TABLE public.streak_achievement_verified_restorations ENABLE ROW LEVEL SECURITY',
  'REVOKE ALL ON TABLE public.streak_achievement_verified_restorations',
  'CREATE OR REPLACE FUNCTION public.record_verified_streak_restoration',
  'DROP TRIGGER IF EXISTS capture_streak_achievement_from_freezer',
  'DROP TRIGGER IF EXISTS capture_streak_achievement_baseline_change',
  "CHECK (source_kind IN ('earned', 'restored'))",
  'Legacy phase 1B continuity anchors retained for audit only',
]) {
  assert.ok(
    correctedStreakAchievement.includes(required),
    `Missing corrected Streak-achievement boundary: ${required}`,
  );
}
for (const required of [
  'CREATE OR REPLACE FUNCTION public.mark_cadet_attendance',
  'WHEN public.daily_records.attendance_marked_at IS NOT NULL',
  'THEN public.daily_records.attendance_marked_at',
  'THEN coalesce(public.daily_records.attendance_late, false)',
  "record.record_date = date '2026-08-27'",
  "record.attendance_status = 'present'",
  'coalesce(record.meditation_submitted, false)',
  'public.record_verified_streak_restoration(',
  'public.refresh_user_streak_snapshot(v_user_id)',
]) {
  assert.ok(attendanceCorrection.includes(required), `Missing attendance-correction boundary: ${required}`);
}
for (const required of [
  "IN ('opondelindakarenb', 'geraldine', 'sentinelvedette')",
  "WHEN 'opondelindakarenb' THEN 29",
  "WHEN 'geraldine' THEN 4",
  "WHEN 'sentinelvedette' THEN 29",
  'IF v_target_count <> 3 THEN',
  'streak_manual_adjustments AS adjustment',
  'current_streak = greatest(',
  'public.refresh_user_streak_snapshot(v_target.user_id)',
  'IF v_restored_count <> 3 THEN',
]) {
  assert.ok(spadesStreakRestoration.includes(required), `Missing targeted streak-restoration boundary: ${required}`);
}
assert.doesNotMatch(spadesStreakRestoration, /UPDATE public\.daily_records/);
for (const required of [
  "WHEN 'opondelindakarenb' THEN 30",
  "WHEN 'geraldine' THEN 5",
  "WHEN 'sentinelvedette' THEN 30",
  'IF v_target_count <> 3 THEN',
  'current_streak = greatest(',
  'public.record_verified_streak_restoration(',
  'public.refresh_user_streak_snapshot(v_target.user_id)',
  'IF v_updated_count <> 3 THEN',
]) {
  assert.ok(spadesStreakAdvancement.includes(required), `Missing targeted streak-advancement boundary: ${required}`);
}
assert.doesNotMatch(spadesStreakAdvancement, /UPDATE public\.daily_records/);
assert.match(
  attendanceCorrection,
  /v_caller IS NULL OR v_caller IS DISTINCT FROM p_sentry_id/,
);
assert.match(
  attendanceCorrection,
  /REVOKE ALL ON FUNCTION public\.mark_cadet_attendance\(uuid, uuid, text, text\)[\s\S]*FROM PUBLIC, anon/,
);
const correctedStreakSource = correctedStreakAchievement.match(
  /CREATE OR REPLACE FUNCTION public\.streak_achievement_source\([\s\S]*?\n\$\$;/,
)?.[0] || '';
assert.match(correctedStreakSource, /public\.streak_requirement_met\(p_user_id, p_achievement_date\)/);
assert.match(correctedStreakSource, /public\.streak_achievement_verified_restorations/);
assert.doesNotMatch(
  correctedStreakSource,
  /streak_day_is_(?:purchased|protected|restored)|streak_freezers|streak_manual_adjustments|streakboard_snapshots/,
);
assert.match(
  correctedStreakAchievement,
  /REVOKE ALL ON FUNCTION public\.record_verified_streak_restoration\(uuid, date, text, uuid\)[\s\S]*FROM PUBLIC, anon, authenticated/,
);
assert.doesNotMatch(
  correctedStreakAchievement.match(
    /CREATE OR REPLACE FUNCTION public\.get_lifetime_qualifying_streak_days\([\s\S]*?\n\$\$;/,
  )?.[0] || '',
  /streak_achievement_baselines|current_streak|longest_streak/,
);
assert.equal((cadetNarrative.match(/PanelImageBackdrop image=\{scriptureImage\}/g) || []).length, 2);
assert.match(cadetApp, /data-denarii-target/);

for (const required of [
  'blur: number',
  'roughness: number',
]) {
  assert.ok(panelImageTypes.includes(required), `Missing panel-image adjustment type: ${required}`);
}
for (const required of [
  'blur: 0',
  'roughness: 0',
  'input?.blur',
  'input?.roughness',
  '`blur(${(a.blur / 8).toFixed(2)}px)`',
]) {
  assert.ok(panelImages.includes(required), `Missing persisted panel-image adjustment: ${required}`);
}
for (const required of [
  'adjustments.blur / 1800',
  'adjustments.roughness / 560',
  'adjustments.grain + adjustments.noise + adjustments.roughness',
]) {
  assert.ok(panelImageBackdrop.includes(required), `Missing rendered panel-image adjustment: ${required}`);
}
for (const required of [
  "{ key: 'blur', label: 'Blur'",
  "{ key: 'roughness', label: 'Roughness'",
  "useState<keyof PanelImageAdjustments>('brightness')",
  'Photo adjustment tools',
  'activeImageAdjustmentControl',
]) {
  assert.ok(instructorApp.includes(required), `Missing phone-style image editor behavior: ${required}`);
}
for (const required of [
  'fcx-slide-content',
  'fcx-line',
  'fcx-seat-line',
]) {
  assert.ok(fcxExperience.includes(required), `Missing FCX contrast hook: ${required}`);
  assert.ok(read('src/index.css').includes(required), `Missing FCX light-mode contrast rule: ${required}`);
}

for (const required of [
  "date '2026-08-28'",
  "date '2026-08-29'",
  'baseline.baseline_streak > 0',
  'NOT public.streak_requirement_met(friday.user_id',
  'NOT public.streak_day_is_restored(friday.user_id',
  'NOT public.streak_day_is_purchased(friday.user_id',
  'NOT public.streak_day_is_protected(friday.user_id',
  "'founders_gift'",
  'public.refresh_user_streak_snapshot(v_recipient.user_id)',
  "'gift_key', 'first_fcx_founders_gift_2026'",
  "'Founder''s Gift'",
]) {
  assert.ok(foundersGiftRestoration.includes(required), `Missing first-FCX streak gift boundary: ${required}`);
}
assert.doesNotMatch(foundersGiftRestoration, /INSERT INTO public\.streak_achievement/);
assert.doesNotMatch(foundersGiftRestoration, /INSERT INTO public\.streak_manual_adjustments/);
for (const required of [
  'createPortal',
  'fetchUnreadFoundersGiftNotification',
  "const GIFT_KEY = 'first_fcx_founders_gift_2026'",
  'markNotificationRead',
  'Founder&apos;s Gift',
]) {
  assert.ok(foundersGiftPopup.includes(required), `Missing Founder gift popup behavior: ${required}`);
}
assert.match(authenticatedOverlays, /FoundersGiftPopup/);

for (const required of [
  "v_cost integer := 6000",
  "v_cost integer := 18000",
  "freezer.freezer_type = 'daily'",
  "freezer.freezer_type = 'weekly'",
  "v_deadline + interval '24 hours'",
  'pg_advisory_xact_lock',
  "p_context_type = 'arena'",
  "WHEN v_roll < v_threshold_thief THEN 'thieves-request'",
  'get_my_streak_protection_state',
]) {
  assert.ok(freezerLifecycle.includes(required), `Missing freezer/reward boundary: ${required}`);
}

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.tent_group_messages',
  'CREATE POLICY tent_group_messages_select_members',
  'CREATE POLICY tent_group_messages_insert_members',
  'notify_tent_group_message_insert',
]) {
  assert.ok(tentGroupChat.includes(required), `Missing tent group chat boundary: ${required}`);
}

for (const required of [
  'parent_comment_id',
  'mentioned_user_ids',
  'Quote reply',
  'DROP FUNCTION IF EXISTS public.get_daily_quote_comments(uuid, date)',
]) {
  assert.ok(quoteCommentReplies.includes(required), `Missing quote reply boundary: ${required}`);
}

const activeAnswerIntegrity = read('supabase/migrations/20260818100000_active_answer_figs_and_payment_delivery.sql');
for (const required of [
  'assisted_by_relic',
  'relic_payment_deliveries',
  'v_figs := 0',
  "v_score := 0",
  "payment.relic_slug = 'masters-reward'",
]) {
  assert.ok(activeAnswerIntegrity.includes(required), `Missing active-answer/payment boundary: ${required}`);
}

for (const required of [
  'subscription_payment_deliveries',
  "payment.purchase_kind = 'subscription'",
  'ON CONFLICT (payment_id) DO NOTHING',
  "session.status <> 'scheduled'",
  'now() >= session.live_opens_at',
  'Answer every question before submitting',
  'claim_shared_quiz_result',
  'claimed_by_user_id',
  'This guest quiz has already been claimed by another account.',
  'public_scripture_reaction_summary',
  'public_scripture_insight_reactions',
  "'Guest reader'",
  'get_scripture_insight_reaction_summaries',
]) {
  assert.ok(
    paymentAndPublicShareRecovery.includes(required),
    `Missing payment/public-share recovery boundary: ${required}`,
  );
}
assert.match(paymentAndPublicShareRecovery, /REVOKE ALL ON FUNCTION public\.public_scripture_reaction_summary[\s\S]*FROM PUBLIC, anon, authenticated/);
assert.match(paymentAndPublicShareRecovery, /GRANT EXECUTE ON FUNCTION public\.get_scripture_insight_reaction_summaries[\s\S]*TO authenticated, service_role/);
assert.match(subscriptionScreen, /RECOVERABLE_PAYMENT_AGE_MS/);
assert.match(subscriptionScreen, /activePayment\.payment_id/);
assert.match(campayWebhook, /objectValue\(verifyData\.data\)/);
assert.match(campayWebhook, /authenticatedUserId/);
assert.match(campayCheckout, /payment_id: paymentId/);
assert.match(publicShareScreen, /payload\.question \|\| payload\.question_text/);
assert.match(publicShareScreen, /avatarUrl=\{actor\.is_guest \? null : actor\.avatar_url\}/);
assert.match(publicShareScreen, /\/>\s*Reply/);
assert.match(publicShareScreen, /\/>\s*Add insight/);
assert.match(publicShareScreen, /claim-quiz/);
assert.match(publicShareScreen, /full-circle-pending-quiz-claim/);
assert.match(publicShareScreen, /window\.location\.assign\(signupHref\)/);
assert.match(publicQuizResultClaim, /claimSharedQuizResult/);
assert.match(publicQuizResultClaim, /requestAppNavigation\('quiz'/);
assert.match(publicQuizResultClaim, /Your marked answer sheet stays sealed/);
assert.match(authenticatedOverlays, /<PublicQuizResultClaim \/>/);
assert.match(quoteQueries, /supabase\.rpc\('claim_shared_quiz_result'/);
assert.match(paymentAndPublicShareRecovery, /REVOKE ALL ON FUNCTION public\.claim_shared_quiz_result\(uuid, text\)[\s\S]*FROM PUBLIC, anon/);

for (const required of [
  "'shield-of-faith'",
  "interval '15 seconds'",
  'protection_relic_slug',
  "'mine_blocked', true",
  'settle_hidden_challenge_failure_unprotected',
  'get_my_hidden_challenge_relics',
  'use_hidden_challenge_relic',
]) {
  assert.ok(hiddenChallengeHardening.includes(required), `Missing hidden-challenge hardening boundary: ${required}`);
}
assert.match(hiddenChallengeHardening, /'shield-of-faith'[\s\S]*?100,/);
assert.match(hiddenChallengeHardening, /REVOKE ALL ON FUNCTION public\.settle_hidden_challenge_failure_unprotected/);

for (const required of [
  "interval '40 seconds'",
  'get_my_pending_hidden_verse_markers',
  'notify_scripture_mine_as_verse_tag',
  "challenge.item_type <> 'mine'",
  "'scripture_insight_mention'",
  "'hidden_challenge_claim_id', NEW.id",
  "NEW.placement = 'verse'",
]) {
  assert.ok(mineVerseTags.includes(required), `Missing 40-second/Scripture Mine boundary: ${required}`);
}
assert.match(mineVerseTags, /claim\.current_target_id = auth\.uid\(\)/);
assert.match(mineVerseTags, /REVOKE ALL ON FUNCTION public\.get_my_pending_hidden_verse_markers\(uuid\[\]\)[\s\S]*FROM PUBLIC, anon/);
assert.match(hiddenChallengeOverlay, /HIDDEN_CHALLENGE_SECONDS = 40/);
assert.match(hiddenChallengeOverlay, /You stepped on a Mine/);
assert.match(cadetNarrative, /Tagged for you/);
assert.match(cadetNarrative, /fetchPendingHiddenVerseMarkers/);

for (const required of [
  'deliver_quiz_release_notifications',
  'notify_released_quiz_with_dove',
  "notification.notification_type = 'quiz_release'",
  "'quiz_session_id', v_session.id",
  "'quiz'",
]) {
  assert.ok(quizDoveArrivals.includes(required), `Missing quiz Dove arrival boundary: ${required}`);
}
assert.match(quizDoveArrivals, /AFTER UPDATE OF status ON public\.quiz_sessions/);
assert.match(quizDoveArrivals, /REVOKE ALL ON FUNCTION public\.deliver_quiz_release_notifications\(uuid\) FROM PUBLIC, anon, authenticated/);
assert.match(hiddenItemsMarket, /<AppSelect[\s\S]*No relic/);
assert.match(hiddenItemsMarket, /<AppSelect[\s\S]*No freezer/);
assert.match(hiddenItemsMarket, /Choose the verse/);
assert.match(hiddenItemsMarket, /matchAll/);
assert.doesNotMatch(hiddenItemsMarket, /<select/);
assert.match(appSelect, /z-\[2147483646\]/);
assert.match(tentMessenger, /revealHiddenChallenge\(\{ claimIds: unseen \}\)/);
assert.match(tentMessenger, /fetchConversationHiddenClaims\(senderId, recipient.id\)/);
assert.doesNotMatch(tentMessenger, /Open hidden question/);
assert.match(hiddenChallengeOverlay, /for \(const claimId of detail\.claimIds\)/);
for (const required of [
  'direct_message',
  'weekly_quiz_reminder',
  'quiz_release',
  'resource_grant',
]) {
  assert.ok(notificationArrival.includes(required), `Missing Dove notification classification: ${required}`);
}
for (const required of [
  'Delivered by the Dove',
  '<Mail',
  '<FileQuestion',
  'Instructor gift',
  'View resources',
  'instructor_message',
  'TentMessenger',
  'TentGroupMessenger',
]) {
  assert.ok(doveNotificationArrival.includes(required), `Missing Dove arrival behavior: ${required}`);
}
assert.match(appNavigation, /full-circle:navigate/);
assert.match(cadetApp, /<DoveNotificationArrival/);
assert.match(sentryApp, /<DoveNotificationArrival/);
assert.match(instructorApp, /<DoveNotificationArrival/);

for (const required of [
  "supabase.rpc('get_current_avatar_awards')",
  "from('awards')",
  'loadStandingAwardsDirectly',
  "award_type.ilike.%vallum%",
  'award.cadence === \'monthly\'',
  'full-circle-standing-avatar-awards',
  'full-circle-standing-avatar-awards-target-v2',
  'hydrateCachedAwards',
  'persistCurrentAwards',
  'mergeVerifiedStandingAwards',
  'useSyncExternalStore',
  'window.sessionStorage',
  'visibilitychange',
  'Restore the last verified holders before the first avatar is rendered.',
  "(['vallum', 'centurion'] as const)",
  'left-0 top-0',
  '<AwardBadgeGlyph',
  '<ChiRhoMark',
]) {
  assert.ok(vallumAvatarBadge.includes(required), `Missing prioritized avatar award badge behavior: ${required}`);
}
assert.match(chiRhoMark, /fc-chi-rho-glyph/);
assert.match(chiRhoMark, /viewBox="0 0 160 160"/);
assert.match(chiRhoMark, /fill="currentColor"/);
assert.match(chiRhoMark, /fillRule="evenodd"/);
assert.equal((chiRhoMark.match(/<path\b/g) || []).length, 1, 'The Vallum mark must have one visible glyph.');
const originalLabarumPath = chiRhoMark.match(/const LABARUM_PATH = \[([\s\S]*?)\]\.join\(''\)/)?.[1];
assert.ok(originalLabarumPath, 'The original Vallum outline must be bundled with the component.');
const originalLabarumSegments = [...originalLabarumPath.matchAll(/'([^']*)'/g)].map((match) => match[1]).join('');
assert.equal(createHash('sha256').update(originalLabarumSegments).digest('hex'), 'ea3bcb2179ca60fa8e6f99f60dc44ddb002820aecc04c5c4b1d817ff9f100f65');
assert.doesNotMatch(chiRhoMark, /stroke="currentColor"|fc-chi-rho-fallback/);
assert.doesNotMatch(chiRhoMark, /publicAsset|mask:/);
assert.match(userAvatar, /<VallumAvatarBadge userId=\{userId\}/);
assert.match(userAvatar, /showAwardBadge = true/);
assert.match(indexCss, /\.full-circle-user-avatar-award-enabled \{[\s\S]{0,100}?overflow: visible !important/);
assert.match(indexCss, /\.full-circle-avatar-award-badge \{[\s\S]{0,180}?visibility: visible !important/);
assert.match(boardRow, /<MessageAvatar/);
for (const file of sourceFiles(path.join(root, 'src'))) {
  if (file.endsWith(`${path.sep}UserAvatar.tsx`)) continue;
  assert.doesNotMatch(
    fs.readFileSync(file, 'utf8'),
    /<VallumAvatarBadge\b/,
    `Avatar award rendering must stay centralized in UserAvatar: ${path.relative(root, file)}`,
  );
}
for (const required of [
  'function ArenaBattleBoard',
  'const rollDie = useCallback',
  '!activeQuestion || !questionOpen',
  '<ArenaRoomChat roomId={roomId} userId={userId} compact',
  'aria-label="Arena question"',
]) {
  assert.ok(cadetArena.includes(required), `Missing board-first Arena behavior: ${required}`);
}
assert.doesNotMatch(cadetArena, /Live Answers|Every player’s question, choice, and outcome/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_latest_weekly_quiz_rankings(',
  'pending.release_at <= statement_timestamp()',
  'PERFORM public.release_due_weekly_quiz_results(NULL)',
  "interval '24 hours'",
  'release.released_at IS NOT NULL',
  "attempt.status IN ('submitted', 'timed_out')",
  'row_number() OVER',
  'REVOKE ALL ON FUNCTION public.get_latest_weekly_quiz_rankings(uuid) FROM PUBLIC, anon',
]) {
  assert.ok(resultsReleaseRankingsAndWeeklyAwards.includes(required), `Missing quiz-day ranking boundary: ${required}`);
}
assert.match(resultsReleaseRankingsAndWeeklyAwards, /correct_count DESC[\s\S]*figs_earned DESC[\s\S]*answered_at ASC/);
assert.match(weeklyQuizRankings, /'Weekly Quiz'/);
assert.match(weeklyQuizRankings, /Top Three/);
assert.match(weeklyQuizRankings, /Released with quiz results/);
assert.match(weeklyQuizRankings, /fetchLatestWeeklyQuizRankings/);
assert.match(weeklyQuizRankings, /fetchFortuneQuizRankings/);
assert.match(weeklyQuizRankings, /quizType === 'fortune'/);
assert.match(weeklyQuizRankings, /availableAt/);
assert.match(weeklyQuizRankings, /rankings\[division\]\.slice\(0, 3\)/);
assert.match(weeklyQuizRankings, /\['cadet', 'sentry'\]/);
assert.match(weeklyQuizRankings, /role === 'sentry' \|\| role === 'instructor'/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_latest_weekly_quiz_rankings_by_role(',
  "v_competitor_role NOT IN ('cadet', 'sentry')",
  "v_viewer_role = 'cadet' AND v_competitor_role <> 'cadet'",
  'Cadets can only view Cadet quiz rankings.',
  'competitor.role = v_competitor_role',
  'row_number() OVER',
  'CREATE OR REPLACE FUNCTION public.get_latest_weekly_quiz_rankings(',
  "v_viewer_role = 'sentry' THEN 'sentry' ELSE 'cadet'",
  'REVOKE ALL ON FUNCTION public.get_latest_weekly_quiz_rankings_by_role(uuid, text) FROM PUBLIC, anon',
]) {
  assert.ok(roleSeparatedQuizRankings.includes(required), `Missing role-separated quiz ranking boundary: ${required}`);
}
assert.match(quoteQueries, /get_latest_weekly_quiz_rankings_by_role/);
assert.match(cadetDashboard, /fetchLatestWeeklyQuizRankings\(undefined, 'cadet'\)/);
assert.match(cadetDashboard, /division: 'Cadets'/);
assert.match(sentryApp, /fetchLatestWeeklyQuizRankings\(undefined, 'cadet'\)/);
assert.match(sentryApp, /fetchLatestWeeklyQuizRankings\(undefined, 'sentry'\)/);
assert.match(sentryApp, /division: 'Sentries'/);
assert.match(quizResponders, /placementByUserId/);
assert.match(quizResponders, /Position \$\{placementByUserId\.get\(responder\.user_id\)\}/);
assert.doesNotMatch(cadetQuiz, /\{figs\}\/\{maxFigs\}/);
assert.doesNotMatch(publicQuizResultClaim, /result\.figs/);
assert.match(cadetQuiz, /<WeeklyQuizRankings[\s\S]*sessionId=\{session\.id\}[\s\S]*quizType=\{session\.quiz_type\}/);
assert.match(cadetQuiz, /session\.quiz_type === 'fortune'[\s\S]*session\.live_closes_at/);
assert.match(cadetDashboard, /kind: 'quiz_podium'/);
assert.match(quoteQueries, /return shareReadRequest\(`live-stats:\$\{userId\}`/);
assert.match(quoteQueries, /return parseLiveStats\(data, userId\)/);
assert.doesNotMatch(quoteQueries, /marks: liveStats\?\.marks \?\? toolbar\?\.marks \?\? 0/);
assert.match(liveStatsParser, /String\(value\)\.trim\(\) === '' \|\| !Number\.isFinite/);
assert.match(liveStatsParser, /mergeConfirmedTopbarStats/);
assert.match(fastMemberStats, /CREATE OR REPLACE FUNCTION public\.get_user_live_stats/);
assert.match(fastMemberStats, /public\.get_lifetime_qualifying_streak_days/);
assert.doesNotMatch(fastMemberStats, /get_marks_board_live/);
assert.match(weekDayReminderLabel, /WHEN 'midday_reminder' THEN 'Week-day reminder'/);
assert.match(cadetDashboard, /announcement_type === 'midday_reminder' \? 'Week-day reminder'/);
assert.match(cadetDashboard, /announcement_type === 'midday_reminder' \? 'day'/);
const draggableShortcut = read('src/hooks/useDraggableShortcut.ts');
assert.match(draggableShortcut, /setPointerCapture/);
assert.match(hiddenChallengeStatus, /full-circle-hidden-item-position/);
assert.match(draggableShortcut, /Math\.hypot\(dx, dy\) > 6/);
assert.match(appShell, /className="weekly-app-background fixed z-0"/);
assert.match(indexCss, /\.weekly-app-background-image \{\s*filter: brightness\(1\.72\)/);
assert.match(cadetApp, /<ChiRhoMark size=\{14\}/);
assert.match(cadetApp, /marksTotal\.toLocaleString/);
assert.match(cadetSettings, /label: 'Marks'/);
assert.match(cadetSettings, /rhudes: live\.rhudes, marks: live\.marks/);
assert.match(sentryApp, /sentryMarks\.toLocaleString/);
assert.match(cadetDashboard, /max-h-\[66\.666svh\]/);
assert.match(cadetDashboard, /previewLimit=\{1\}/);
assert.match(quoteReactions, /line-clamp-2/);
assert.match(relativeTime, /formatRelativeActivityTime/);
assert.match(quoteReactions, /<RelativeTime value=\{comment\.created_at\}/);
assert.match(cadetNarrative, /<RelativeTime value=\{comment\.created_at\}/);
assert.match(publicShareScreen, /<RelativeTime value=\{comment\.created_at\}/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_current_avatar_awards()',
  'PARTITION BY coalesce(award.user_id',
  'CASE WHEN award.award_month = cycles.month_cycle THEN 2 ELSE 1 END DESC',
  'CREATE OR REPLACE FUNCTION public.get_public_rest_day_awards',
  'extract(isodow FROM p_reading_date)',
  'CREATE OR REPLACE FUNCTION public.forfeit_quiz_attempt_on_exit',
  "AND status = 'in_progress'",
]) {
  assert.ok(avatarAwardsAndQuizExit.includes(required), `Missing award or quiz-exit boundary: ${required}`);
}
assert.match(publicShareScreen, /isSundayReading && <PublicRestDayAwards/);
assert.match(roadHomeGame, /<ArenaDieButton/);
assert.match(roadHomeGame, /!rollReveal/);
assert.match(roadHomeGame, /Array\.from\(\{ length: 6 \}/);
assert.match(roadHomeGame, /road-home-die-rolling/);
assert.match(roadHomeGame, /remainingSpin = Math\.max\(0, 900/);
assert.match(roadHomeGame, /aria-label="Ludo Trivia question"/);
assert.match(cadetArena, /revealingRoll/);
assert.match(cadetArena, /setQuestionOpen\(true\)[\s\S]*950/);
assert.match(arenaDieButton, /revealing \? 'You played' : 'Roll'/);
assert.match(scrollBoundaryFades, /SCROLL_SELECTOR = '\.overflow-y-auto/);
assert.match(scrollBoundaryFades, /scroll-fade-bottom/);
assert.match(rootApp, /useScrollBoundaryFades\(\)/);
assert.doesNotMatch(quoteReactions, /disabled=\{disabled \|\| data\.reacted\}/);
assert.match(roadHomeGame, /\{spectator && \([\s\S]*?<ArenaWitnessChatDrawer[\s\S]*?allowGameCalls=\{spectatorCanChallenge\}/);
assert.doesNotMatch(roadHomeGame, /OpponentPlayFeed|function EventLog/);
assert.match(chiRhoMark, /size \* 0\.34/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_current_avatar_awards()',
  "award.award_month ~ '^[0-9]{4}-[0-9]{2}$'",
  'standing_vallum AS (',
  "award.award_month = vallum.cycle",
  "WHEN lower(btrim(award.title)) LIKE '%vallum%' THEN 100",
  "assignment.role IN ('cadet', 'sentry')",
  "'weekly-masters-reward-' || v_week_key",
  "'weekly-daily-freezers-' || v_week_key",
  "SELECT p_user_id, 'daily', 'relic'",
  'CREATE OR REPLACE FUNCTION public.get_my_hidden_challenge_status()',
  'WHERE challenge.creator_id = auth.uid()',
  'CREATE TRIGGER hidden_challenge_attempt_creator_notice',
]) {
  assert.ok(sentryHonorsBenefitsAndHiddenStatus.includes(required), `Missing Sentry honor, benefit, or hidden-status boundary: ${required}`);
}
assert.match(sentryApp, /headerSubtitle=\{tent \? undefined : 'No tent assigned yet'\}/);
assert.match(sentryApp, /Welcome Sentry/);
assert.match(sentryApp, /SENTRY_LEADERSHIP_SCRIPTURES/);
assert.doesNotMatch(sentryApp, /3 Freezers weekly/);
assert.doesNotMatch(sentryApp, /3 Master&apos;s Rewards/);
assert.match(hiddenChallengeStatus, /Your Hidden Items/);
assert.match(hiddenChallengeStatus, /Waiting for \$\{item\.current_target_name\} to find it/);
assert.match(hiddenChallengeStatus, /Hide Treasure/);
assert.match(hiddenChallengeStatus, /Hide Mine/);
assert.match(authenticatedOverlays, /<HiddenChallengeStatus \/>/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.apply_redemption_coin_account_age()',
  'v_account_days := greatest(1, v_use_date - v_join_date + 1)',
  'apply_redemption_coin_account_age_after_use',
  "= 'youngrabbi'",
  'PERFORM public.refresh_user_streak_snapshot(v_user_id)',
]) {
  assert.ok(redemptionAccountAge.includes(required), `Missing Redemption Coin account-age repair: ${required}`);
}

for (const required of [
  'CREATE UNIQUE INDEX IF NOT EXISTS tent_members_one_tent_per_user',
  'CREATE OR REPLACE FUNCTION public.review_tent_join_request',
  "member.role = 'sentry'",
  'CREATE OR REPLACE FUNCTION public.get_my_tent_join_requests',
  'CREATE OR REPLACE FUNCTION public.notify_instructors_of_new_member',
  'CREATE OR REPLACE FUNCTION public.react_to_daily_quote',
  'CREATE OR REPLACE FUNCTION public.react_to_daily_verse',
  'PERFORM public.synchronize_daily_record_streak_valid',
]) {
  assert.ok(tentMembershipReactionsAndStreakAudit.includes(required), `Missing tent, reaction, or streak boundary: ${required}`);
}
assert.match(vallumAvatarBadge, /awardType !== 'vallum' && awardType !== 'centurion'/);
assert.match(currentUserAvatarMarker, /current-user-avatar-marker/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.set_daily_quote_reaction',
  'p_reacted boolean',
  'CREATE OR REPLACE FUNCTION public.record_sunday_reading_engagement',
  "p_engagement IS DISTINCT FROM 'reading_interaction'",
  "tent.tent_house_id = 'spades'",
  "IN ('megan', 'ph')",
  "= 'youngrabbi'",
]) {
  assert.ok(meganSpadesStreakAndExplicitReactions.includes(required), `Missing explicit membership, reaction, or streak repair: ${required}`);
}
assert.match(quoteQueries, /set_daily_quote_reaction/);
assert.match(quoteQueries, /p_reacted: reacted/);
assert.match(cadetNarrative, /onPointerDownCapture=\{recordSundayEngagement\}/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.sentry_assign_cadet_to_tent',
  'p_tent_id uuid',
  "'Tent assignment could not be verified.'",
  'CREATE OR REPLACE FUNCTION public.get_my_tent_context()',
  "LIKE 'megan%'",
  "v_day_start + interval '11 hours 59 minutes'",
  "v_day_start + interval '20 hours 59 minutes'",
  'PERFORM public.refresh_user_streak_snapshot(v_user.id)',
]) {
  assert.ok(exactTentAssignmentAndVerifiedStreakRepair.includes(required), `Missing exact tent or verified streak repair: ${required}`);
}
assert.match(quoteQueries, /sentry_assign_cadet_to_tent/);
assert.match(quoteQueries, /receipt\.tent_id !== tentId/);
assert.match(quoteQueries, /get_my_tent_context/);
assert.doesNotMatch(sentryApp, /sentryAddCadetToTent|reviewTentJoinRequest/);
assert.match(cadetApp, /fetchOwnTentContext\(\)/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.external_share_events',
  'CREATE OR REPLACE FUNCTION public.record_external_share(',
  'CREATE OR REPLACE FUNCTION public.get_weekly_award_metrics(',
  'FROM public.game_attempts attempt',
  'FROM public.arena_participants participant',
  'FROM public.quiz_attempts attempt',
  'FROM public.story_mode_fig_entries entry',
  'FROM public.daily_quote_reactions reaction',
  "reaction.reaction_type = 'heart'",
  'record.meditation_public = true',
  'FROM public.external_share_events share',
  "'Angel Award (Angelos)'",
]) {
  assert.ok(resultsReleaseRankingsAndWeeklyAwards.includes(required), `Missing weekly award rule: ${required}`);
}
for (const required of [
  'fetchWeeklyAwardMetrics()',
  "title: 'Scribe Award'",
  'metric.total_figs',
  "title: 'Rhetoric Award (Orator)'",
  'metric.rhetoric_score',
  "title: 'Messenger Award (Nuncio)'",
  '<MonthlyAwardNominees',
  "title: 'Angel Award (Angelos)'",
]) {
  assert.ok(instructorApp.includes(required), `Missing instructor award behavior: ${required}`);
}
for (const required of [
  'CREATE FUNCTION public.get_weekly_award_metrics(',
  'FROM public.daily_quote_comments comment',
  'FROM public.scripture_insight_comments comment',
  'FROM public.public_scripture_insight_reactions reaction',
  'AS rhetoric_score',
  'CREATE OR REPLACE FUNCTION public.get_monthly_messenger_award_metrics(',
  "IF p_title = 'Messenger Award (Nuncio)'",
  "'Rhetoric Award (Orator)', 'Angel Award (Angelos)', 'Rumor Award'",
]) {
  assert.ok(awardCadenceVisibilityAndRhetoric.includes(required), `Missing corrected award cadence or rhetoric metric: ${required}`);
}
assert.match(cadetAwards, /WEEKLY_AWARD_CYCLE/);
assert.match(cadetAwards, /awardMatchesMonth\(award, awardMonth\)/);
assert.match(cadetAwards, /Weekly and monthly honors across cadets, sentries, and tents/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.scripture_alarm_occurrences',
  'CREATE TABLE IF NOT EXISTS public.scripture_alarm_attempts',
  'UNIQUE (user_id, alarm_date, alarm_slot)',
  'CREATE OR REPLACE FUNCTION public.dispatch_scripture_alarm',
  'CREATE OR REPLACE FUNCTION public.ensure_my_due_scripture_alarms',
  'CREATE OR REPLACE FUNCTION public.get_pending_scripture_alarm',
  'CREATE OR REPLACE FUNCTION public.submit_scripture_alarm_answer',
  "record.meditation_submitted, false",
  "'59 4 * * 1-5'",
  "'0 11 * * 1-5'",
  "'0 17 * * 1-5'",
  "'30 19 * * 1-5'",
  'GRANT EXECUTE ON FUNCTION public.dispatch_scripture_alarm(text) TO service_role',
]) {
  assert.ok(scriptureAlarms.includes(required), `Missing Scripture alarm boundary: ${required}`);
}
assert.match(scriptureAlarms, /IF v_is_correct THEN[\s\S]*?status = 'cleared'[\s\S]*?RETURN jsonb_build_object\('is_correct', true, 'cleared', true\)/);
assert.match(scriptureAlarms, /PERFORM private\.assign_scripture_alarm_question\(v_alarm\.id\)[\s\S]*?'is_correct', false/);
assert.match(authenticatedOverlays, /<ScriptureAlarmOverlay \/>/);
assert.match(scriptureAlarmApi, /get_pending_scripture_alarm/);
assert.match(scriptureAlarmApi, /submit_scripture_alarm_answer/);
assert.match(scriptureAlarmOverlay, /startAlarmEffects/);
assert.match(scriptureAlarmOverlay, /createDynamicsCompressor/);
assert.match(scriptureAlarmOverlay, /navigator\.vibrate\(\[1_200, 120, 1_200, 120, 1_600\]\)/);
assert.match(scriptureAlarmOverlay, /z-\[2147483647\]/);
assert.match(scriptureAlarmOverlay, /Finish and send your daily meditation/);
assert.doesNotMatch(scriptureAlarmOverlay, /dismissScriptureAlarm|onClick=\{dismiss/);
assert.match(serviceWorker, /isScriptureAlarm \? \[1200, 120, 1200, 120, 1600\]/);
assert.match(serviceWorker, /requireInteraction: isUrgent/);
assert.match(pushDelivery, /urgency: isScriptureAlarm \|\| isAudioCall \? "high" : "normal"/);
for (const required of [
  'private.daily_meditation_is_submitted',
  'private.clear_completed_meditation_alarms',
  'clear_completed_scripture_alarms',
  "p_alarm_slot = 'morning'",
  'OR record.meditation_submitted_at IS NOT NULL',
  'Finish and send your daily meditation',
  "'*/15 * * * *'",
  'SELECT public.refresh_all_streak_snapshots()',
]) {
  assert.ok(accurateAlarmsAndStreakReconciliation.includes(required), `Missing reliable alarm/streak safeguard: ${required}`);
}
assert.doesNotMatch(accurateAlarmsAndStreakReconciliation, /UPDATE public\.daily_records/);
assert.match(quoteReactions, /max-h-24 overflow-y-auto overscroll-contain/);
assert.match(quoteReactions, /max-h-\[min\(42svh,22rem\)\]/);
assert.doesNotMatch(quoteReactions, /quote-comments-boundary-fade/);
assert.doesNotMatch(cadetTent, /disabled=\{reactingTo === m\.user_id \|\| reacted\}/);
assert.match(cadetTent, /disabled=\{reactingTo === m\.user_id\}/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.newcomer_guidance',
  'CREATE OR REPLACE FUNCTION public.get_my_newcomer_guidance',
  'CREATE OR REPLACE FUNCTION public.advance_my_newcomer_guidance',
  'private.user_is_scripture_alarm_eligible',
  "status IN ('pending', 'cleared', 'missed')",
  "triggered_at + interval '10 minutes'",
  'private.expire_stale_scripture_alarms',
  "now() < v_triggered_at + interval '10 minutes'",
  "'full-circle-scripture-alarm-expiry'",
]) {
  assert.ok(punctualAlarmsAndGuidance.includes(required), `Missing punctual alarm/newcomer safeguard: ${required}`);
}
assert.doesNotMatch(punctualAlarmsAndGuidance, /(?:UPDATE|INSERT INTO) public\.daily_records/);
assert.match(pushDelivery, /TTL: remainingSeconds/);
assert.match(pushDelivery, /Math\.min\(isScriptureAlarm \? 600 : 2700,[\s\S]*metadata\.expires_at/);
assert.match(pushDelivery, /alarm_push_is_current/);
assert.match(personalScriptureAlarms, /CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog/);
assert.doesNotMatch(alarmPushRetries, /CREATE EXTENSION IF NOT EXISTS pg_cron/);
assert.match(alarmPushRetries, /IF NOT EXISTS \(SELECT 1 FROM pg_extension WHERE extname='pg_cron'\)/);
assert.match(pushDelivery, /"full-circle-scripture-alarm"/);
for (const required of [
  'CREATE OR REPLACE FUNCTION private.user_is_scripture_alarm_eligible',
  'FROM public.profiles profile',
  "coalesce(profile.created_at, '-infinity'::timestamptz)",
  "assignment.status IN ('active', 'approved', 'promoted')",
  'CREATE OR REPLACE FUNCTION private.dispatch_due_scripture_alarms',
  "ARRAY['morning', 'midday', 'evening', 'final']::text[]",
  "'59 4 * * 1-5'",
  "'0 11 * * 1-5'",
  "'0 17 * * 1-5'",
  "'30 19 * * 1-5'",
  "'full-circle-scripture-alarm-watchdog'",
  "'full-circle-scripture-alarm-expiry'",
  "'* * * * *'",
  'SELECT private.dispatch_due_scripture_alarms()',
]) {
  assert.ok(reliableScriptureAlarms.includes(required), `Missing restored alarm safeguard: ${required}`);
}
assert.doesNotMatch(reliableScriptureAlarms, /FROM public\.newcomer_guidance/);
assert.doesNotMatch(reliableScriptureAlarms, /(?:UPDATE|INSERT INTO) public\.daily_records/);
assert.match(alarmPreferences, /MAX_ALARM_VOLUME = 200/);
assert.match(alarmPreferences, /DEFAULT_ALARM_VOLUME = 200/);
assert.match(browserNotificationSettings, /<AlarmVolumeControl/);
assert.match(scriptureAlarmOverlay, /startAlarmEffects\(alarmVolume\)/);
assert.match(scriptureAlarmOverlay, /saveAlarmVolume\(MAX_ALARM_VOLUME\)/);
assert.match(scriptureAlarmOverlay, /setAlarmVolumeState\(MAX_ALARM_VOLUME\)/);
assert.match(scriptureAlarmOverlay, /alarmRingingKey/);
assert.match(scriptureAlarmOverlay, /getNotifications\(\{ tag: 'full-circle-scripture-alarm' \}\)/);
assert.match(newcomerGuide, /data-guide-nav/);
assert.match(newcomerGuide, /scroll_reading/);
assert.match(newcomerGuide, /Full Circle Guide/);
assert.match(newcomerGuide, /fetchMyNewcomerGuidance\(profile\.id, role\)/);
assert.match(newcomerGuide, /window\.addEventListener\('online', retryNow\)/);
assert.match(newcomerGuide, /document\.addEventListener\('visibilitychange', retryWhenVisible\)/);
assert.ok(!newcomerGuide.includes('attempts >= 5'), 'The newcomer tour must keep retrying after a slow mobile connection.');
assert.match(newcomerGuidanceApi, /fetchTentlessGuidanceFallback/);
assert.match(newcomerGuidanceApi, /role === 'sentry' \|\| role === 'instructor'/);
assert.match(newcomerGuidanceApi, /\.from\('tent_members'\)/);
assert.match(newcomerGuidanceApi, /\.from\('tent_join_requests'\)/);
assert.match(newcomerGuidanceApi, /Number\(data\.guide_version \|\| 0\) < 4/);
for (const required of [
  'WITH tentless_cadets AS',
  "assignment.role = 'cadet'",
  'NOT EXISTS (',
  'FROM public.tent_members member',
  "WHEN cadet.has_pending_request THEN 'dashboard_after_tent'",
  'guidance.completed_at = guidance.started_at',
  'CREATE OR REPLACE FUNCTION public.get_my_newcomer_guidance',
]) {
  assert.ok(tentlessCadetGuidance.includes(required), `Missing existing tentless-cadet guidance safeguard: ${required}`);
}
for (const required of [
  'ADD COLUMN IF NOT EXISTS guide_version integer',
  'ALTER COLUMN guide_version SET DEFAULT 2',
  'WITH tentless_users AS',
  'AND guidance.guide_version < 2',
  'AND NOT v_has_pending_request',
  "'guide_version', v_guidance.guide_version",
  'CREATE OR REPLACE FUNCTION private.initialize_newcomer_guidance',
  'guide_version = 2',
  'CREATE OR REPLACE FUNCTION public.get_my_newcomer_guidance',
]) {
  assert.ok(guaranteedTentlessTour.includes(required), `Missing guaranteed tentless-tour safeguard: ${required}`);
}
for (const step of [
  'welcome_swipe_to_verse',
  'welcome_like_verse',
  'welcome_comment_verse',
  'welcome_swipe_to_quote',
  'welcome_like_quote',
  'welcome_comment_quote',
]) {
  assert.ok(newcomerGuidanceApi.includes(step), 'Missing Welcome Panel guide API step: ' + step);
  assert.ok(newcomerGuide.includes(step), 'Missing Welcome Panel guide UI step: ' + step);
  assert.ok(welcomeSocialNewcomerTour.includes(step), 'Missing Welcome Panel guide database step: ' + step);
}
for (const required of [
  'ALTER COLUMN guide_version SET DEFAULT 3',
  "WHEN 'dashboard_games' THEN 'welcome_swipe_to_verse'",
  "WHEN 'welcome_comment_quote' THEN 'daily_games'",
  'FROM public.daily_verse_reactions reaction',
  'FROM public.daily_verse_comments verse_comment',
  'FROM public.daily_quote_reactions reaction',
  'FROM public.daily_quote_comments quote_comment',
  'FROM public.daily_records daily_record',
  'daily_record.user_id <> v_user_id',
  'reaction.created_at >= v_guidance.updated_at',
  'verse_comment.created_at >= v_guidance.updated_at',
  'quote_comment.created_at >= v_guidance.updated_at',
  "'guide_version', v_guidance.guide_version",
]) {
  assert.ok(welcomeSocialNewcomerTour.includes(required), 'Missing verified Welcome Panel tour safeguard: ' + required);
}
assert.match(newcomerGuide, /NEWCOMER_GUIDANCE_ACTION_EVENT/);
assert.doesNotMatch(newcomerGuide, /directNewcomerGuidanceHero/);
assert.match(newcomerGuide, /animate-newcomer-horizontal-swipe/);
assert.match(cadetDashboard, /data-guide="welcome-carousel"/);
assert.match(cadetDashboard, /data-guide-slide-active/);
assert.match(cadetDashboard, /guideScope="welcome-daily-verse"/);
assert.match(cadetDashboard, /'welcome-other-quote'/);
assert.match(quoteReactions, /announceNewcomerGuidanceAction/);
assert.match(quoteReactions, /comment-submit/);
for (const required of [
  "@all([^[:alnum:]_]|$)",
  "TG_TABLE_NAME IN ('daily_quote_comments', 'daily_verse_comments', 'quiz_waiting_messages')",
  "TG_TABLE_NAME = 'arena_room_messages'",
  'FROM public.arena_participants participant',
  "CASE WHEN mentions_all THEN '@all in '",
  "'mention_all', mentions_all",
]) {
  assert.ok(contextualAllMentions.includes(required), `Missing contextual @all safeguard: ${required}`);
}
assert.doesNotMatch(contextualAllMentions, /TG_TABLE_NAME IN \('direct_messages', 'tent_messages'\)/);
assert.match(tentMessenger, /<RelativeTime value=\{m\.created_at\}/);
assert.match(tentMessenger, /<RelativeTime value=\{message\.created_at\}/);
assert.match(quoteReactions, /Mention everyone in Full Circle/);
assert.match(quoteReactions, /commentInputRef/);
assert.match(cadetDashboard, /scrollableCommentPreview/);
assert.match(cadetDashboard, /min\(70svh, calc\(100dvh - 7rem\)\)/);
assert.match(cadetDashboard, /height: conversationOpen \? panelMaxHeight : undefined/);
assert.match(cadetDashboard, /quote-glass-panel-conversation/);
assert.match(cadetDashboard, /!conversationOpen && \(/);
assert.doesNotMatch(cadetDashboard, /conversationOpen && 'min-h-full'/);
assert.match(quoteReactions, /commentsPanelRef/);
assert.match(quoteReactions, /scrollIntoView\(\{ block: 'start', inline: 'nearest' \}\)/);
assert.match(quoteReactions, /aria-expanded=\{showComments\}/);
assert.match(indexCss, /\.quote-glass-artwork[\s\S]*?z-index: 0/);
assert.match(indexCss, /\.quote-glass-content[\s\S]*?z-index: 2[\s\S]*?translateZ\(1px\)/);
assert.match(indexCss, /\.quote-glass-panel-conversation[\s\S]*?transform: none/);
assert.match(confirmedPresenceStreak, /coalesce\(record\.attendance_status, 'unmarked'\) = 'present'\s+OR EXISTS/);
assert.match(confirmedPresenceStreak, /v_affected_date date := date '2026-09-08'/);
assert.match(confirmedPresenceStreak, /AND public\.streak_requirement_met\(v_ph_id, v_affected_date\)/);
assert.match(confirmedPresenceStreak, /record\.record_date >= date '2026-09-08'/);
assert.match(confirmedPresenceStreak, /SELECT public\.refresh_all_streak_snapshots\(\)/);
assert.match(cadetTent, /get_tent_join_options/);
assert.match(cadetTent, /join_eligible_tent/);
assert.doesNotMatch(cadetTent, /request_to_join_tent|directedTentId/);
assert.doesNotMatch(newcomerGuide, /Your instructor selected your available tent/);
assert.doesNotMatch(instructorApp, /setDefaultTentJoinDirection|setTentJoinDirection|TentJoinRequests/);
assert.match(cadetNarrative, /data-guide="best-verse"/);
assert.match(cadetNarrative, /data-guide="daily-meditation"/);
assert.match(cadetNarrative, /data-guide="daily-quote"/);
assert.match(notificationArrival, /isTentJoinRequestArrival/);
assert.doesNotMatch(doveNotificationArrivalComponent, /reviewTentJoinRequest/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.streak_forward_baselines',
  'CREATE TABLE IF NOT EXISTS public.streak_forward_daily_states',
  'snapshot.snapshot_date < clock.today',
  'state.record_date < v_today',
  'AND state.settled',
  "v_outcome := 'earned'",
  'v_current := v_opening + 1',
  "v_outcome := 'frozen'",
  'v_current := v_opening',
  "v_outcome := 'missed'",
  'v_current := 0',
  "v_outcome := 'neutral'",
  'CREATE OR REPLACE FUNCTION public.reconcile_forward_streak_from_date',
  'reconcile_forward_streak_after_daily_correction',
  'reconcile_forward_streak_after_daily_insert',
  'OLD.attendance_marked_by IS DISTINCT FROM NEW.attendance_marked_by',
  'OLD.sunday_reading_opened_at IS DISTINCT FROM NEW.sunday_reading_opened_at',
  'reconcile_forward_streak_after_quiz_correction',
  'reconcile_forward_streak_after_quiz_insert',
  'CREATE OR REPLACE FUNCTION public.complete_thiefs_request_after_use',
  'SELECT public.refresh_all_streak_snapshots()',
  "'full-circle-streak-day-close'",
]) {
  assert.ok(forwardOnlyStreak.includes(required), `Missing forward-only streak safeguard: ${required}`);
}
assert.doesNotMatch(forwardOnlyStreak, /v_current\s*:=\s*(?:greatest\([^;]*?)?v_current\s*-\s*1/);
assert.doesNotMatch(forwardOnlyStreak, /SELECT\s+least\([\s\S]{0,500}?profile\.created_at/);
assert.match(forwardOnlyStreak, /Serialize an explicit correction with ordinary streak reads/);
assert.match(forwardOnlyStreak, /v_later\.outcome IN \('earned', 'purchased', 'restored'\)/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.materialize_revival_relic_streak',
  'Zero is an idempotent success',
  'INSERT INTO public.streak_manual_adjustments',
  'PERFORM public.refresh_user_streak_snapshot(p_user_id)',
  'PERFORM public.materialize_revival_relic_streak(NEW.user_id, NEW.created_at)',
  "log.created_at >= timestamptz '2026-09-08 00:00:00+01'",
  "state.outcome = 'missed'",
]) {
  assert.ok(
    persistentRevivalRelicStreaks.includes(required),
    `Missing persistent revival-relic safeguard: ${required}`,
  );
}
assert.doesNotMatch(persistentRevivalRelicStreaks, /IF v_restored <= 0 THEN/);

for (const required of [
  'CREATE TABLE IF NOT EXISTS public.instructor_resource_grants',
  'CREATE OR REPLACE FUNCTION public.grant_instructor_resources',
  'Only the instructor can grant camp resources.',
  "'admin_adjustment'",
  'ON CONFLICT (user_id, relic_type_id) DO UPDATE',
  'CREATE OR REPLACE FUNCTION public.rebase_forward_streak_from_manual_anchor',
  "outcome = 'restored'",
  "v_later.outcome IN ('earned', 'purchased', 'restored')",
  'sync_recovery_manual_adjustment_to_forward_states',
  "ILIKE '%Redemption Coin%'",
  "includes Courage's September 14 Redemption Coin",
]) {
  assert.ok(
    instructorTreasuryAndRecoveryAnchors.includes(required),
    `Missing instructor treasury or recovery-anchor safeguard: ${required}`,
  );
}
assert.match(instructorTreasuryAndRecoveryAnchors, /REVOKE ALL ON TABLE public\.instructor_resource_grants FROM PUBLIC, anon, authenticated/);
assert.match(instructorTreasuryAndRecoveryAnchors, /REVOKE ALL ON FUNCTION public\.grant_instructor_resources/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.grant_instructor_resources_bulk',
  'SECURITY INVOKER',
  'WITH ORDINALITY',
  'GROUP BY recipient_id',
  'public.grant_instructor_resources(',
  "'recipient_count', v_recipient_count",
]) {
  assert.ok(bulkInstructorResourceGrants.includes(required), `Missing bulk treasury safeguard: ${required}`);
}
assert.match(bulkInstructorResourceGrants, /REVOKE ALL ON FUNCTION public\.grant_instructor_resources_bulk[\s\S]*FROM PUBLIC, anon/);
assert.match(bulkInstructorResourceGrants, /GRANT EXECUTE ON FUNCTION public\.grant_instructor_resources_bulk[\s\S]*TO authenticated, service_role/);
assert.match(instructorTreasury, /grantInstructorResourcesBulk/);
assert.match(instructorTreasury, /Search member names/);
assert.match(instructorTreasury, /Select all \$\{filteredCampMembers\.length\} results/);
assert.match(instructorTreasury, /Select all \$\{campMembers\.length\} members/);
assert.match(instructorTreasury, /selectedRecipientIds\.length/);
assert.match(instructorTreasury, /Every grant is recorded in the camp ledger/);
assert.match(instructorTreasury, /Message to recipients/);
assert.match(instructorTreasury, /member\.id !== profile\?\.id/);
assert.match(instructorApp, /key: 'treasury', label: 'Camp Treasury'/);
assert.match(instructorApp, /<CampTreasury profiles=\{profiles\} roles=\{roles\} loading=\{loading\} \/>/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.prevent_instructor_self_resource_grant()',
  'IF NEW.instructor_id = NEW.recipient_id THEN',
  'BEFORE INSERT OR UPDATE OF instructor_id, recipient_id',
  'CREATE OR REPLACE FUNCTION public.get_fortune_quiz_rankings_by_role(',
  "session.quiz_type = 'fortune'",
  'statement_timestamp() >= session.live_closes_at',
  "v_viewer_role = 'cadet' AND v_competitor_role <> 'cadet'",
  'competitor.role = v_competitor_role',
  'row_number() OVER',
  'CREATE OR REPLACE FUNCTION public.get_instructor_competitive_boards()',
  "('instructor_narratives'::text, totals.narratives, totals.previous_narratives)",
  "('instructor_residents'::text, totals.residents, totals.previous_residents)",
  "('instructor_marks'::text, totals.marks, totals.previous_marks)",
  "('instructor_denarii'::text, totals.total_denarii, totals.previous_denarii)",
  "('instructor_figs'::text, totals.total_figs, totals.previous_figs)",
  'camp.member_marks + camp.narratives + camp.residents * 5',
]) {
  assert.ok(fortuneAndInstructorCompetition.includes(required), `Missing fortune/instructor competition safeguard: ${required}`);
}
assert.match(fortuneAndInstructorCompetition, /REVOKE ALL ON FUNCTION public\.get_fortune_quiz_rankings_by_role[\s\S]*FROM PUBLIC, anon/);
assert.match(fortuneAndInstructorCompetition, /REVOKE ALL ON FUNCTION public\.get_instructor_competitive_boards[\s\S]*FROM PUBLIC, anon/);
assert.match(cadetLeaderboard, /get_instructor_competitive_boards/);
for (const boardKey of ['instructor_narratives', 'instructor_residents', 'instructor_marks', 'instructor_denarii', 'instructor_figs']) {
  assert.match(cadetLeaderboard, new RegExp(boardKey));
}
assert.match(cadetLeaderboard, /withBoardTimeout\(fetchMarksBoard\(\), 'Instructor camp totals fallback'\)/);
assert.match(cadetLeaderboard, /memberTotals\.marks \+ Number\(row\.narratives \|\| 0\) \+ Number\(row\.residents \|\| 0\) \* 5/);
assert.match(cadetLeaderboard, /total_denarii: memberTotals\.denarii/);
assert.match(cadetLeaderboard, /total_figs: memberTotals\.figs/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_instructor_competitive_boards()',
  'camp.member_marks + camp.narratives + camp.residents * 5',
  "('instructor_denarii'::text, totals.total_denarii, totals.previous_denarii)",
  "('instructor_figs'::text, totals.total_figs, totals.previous_figs)",
  'CREATE OR REPLACE FUNCTION public.notify_instructor_resource_grant()',
  "'resource_grant'",
  "'instructor_message', NEW.note",
  "coalesce(NEW.source_reference, '') LIKE 'instructor-grant:%'",
  "coalesce(NEW.source_description, '') LIKE 'Instructor grant %'",
  'CREATE OR REPLACE FUNCTION public.get_current_avatar_awards()',
  "coalesce(award.award_target_type, 'cadet') <> 'tent'",
  'PARTITION BY classified.avatar_type',
  'current_holders.holder_rank = 1',
]) {
  assert.ok(instructorBoardsGrantCelebrationsAndVallum.includes(required), `Missing board, grant, or Vallum repair: ${required}`);
}
assert.match(instructorBoardsGrantCelebrationsAndVallum, /REVOKE ALL ON FUNCTION public\.notify_instructor_resource_grant\(\) FROM PUBLIC, anon, authenticated/);
assert.match(instructorBoardsGrantCelebrationsAndVallum, /GRANT EXECUTE ON FUNCTION public\.get_instructor_competitive_boards\(\) TO authenticated, service_role/);
assert.match(guaranteedInstructorCampTotals, /CREATE OR REPLACE FUNCTION public\.get_current_instructor_camp_totals\(\)/);
assert.match(guaranteedInstructorCampTotals, /totals\.member_marks \+ totals\.narratives \+ totals\.residents \* 5/);
assert.match(guaranteedInstructorCampTotals, /sum\(component\.wallet_denarii\)/);
assert.match(guaranteedInstructorCampTotals, /sum\(component\.total_figs\)/);
assert.match(guaranteedInstructorCampTotals, /REVOKE ALL ON FUNCTION public\.get_current_instructor_camp_totals\(\) FROM PUBLIC, anon/);
assert.match(cadetLeaderboard, /get_current_instructor_camp_totals/);
assert.match(cadetLeaderboard, /buildInstructorFallbackBoards\(fallbackRows, memberRows, profile\)/);
assert.match(cadetLeaderboard, /useState<BoardAudience>\(\(\) => instructorMode \? 'instructor' : 'cadet'\)/);
assert.match(cadetLeaderboard, /loadsInFlightRef = useRef<Set<BoardAudience>>\(new Set\(\)\)/);
assert.match(cadetLeaderboard, /loadsInFlightRef\.current\.has\(requestedAudience\)/);
assert.match(cadetLeaderboard, /readCachedInstructorBoards\(profile\?\.id\)/);
assert.match(cadetLeaderboard, /writeCachedInstructorBoards\(profile\?\.id, boards\)/);
assert.ok(
  cadetLeaderboard.indexOf("supabase.rpc('get_current_instructor_camp_totals')")
    < cadetLeaderboard.indexOf('const movementResult = await movementRequest'),
  'Current instructor totals must render before movement history is awaited.',
);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_current_instructor_camp_totals()',
  'wallet_totals AS MATERIALIZED',
  'qualifying_denarii_totals AS MATERIALIZED',
  'streak_totals AS MATERIALIZED',
  'rhude_totals AS MATERIALIZED',
  'quiz_attempt_figs AS MATERIALIZED',
  'fig_totals AS MATERIALIZED',
  'totals.member_marks + totals.narratives + totals.residents * 5',
  'REVOKE ALL ON FUNCTION public.get_current_instructor_camp_totals() FROM PUBLIC, anon',
  'GRANT EXECUTE ON FUNCTION public.get_current_instructor_camp_totals() TO authenticated, service_role',
]) {
  assert.ok(fastAuthoritativeInstructorCampTotals.includes(required), `Missing fast instructor-total safeguard: ${required}`);
}
assert.doesNotMatch(fastAuthoritativeInstructorCampTotals, /get_member_mark_components/);
for (const helperName of ['get_user_active_role', 'is_instructor', 'is_sentry', 'get_user_tent_id']) {
  assert.match(schemaSafeRoleHelpers, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${helperName}\\(`));
}
assert.equal(
  (schemaSafeRoleHelpers.match(/SET search_path = ''/g) || []).length,
  4,
  'Every shared role helper must pin an empty search path.',
);
assert.match(schemaSafeRoleHelpers, /FROM public\.role_assignments assignment/);
assert.match(schemaSafeRoleHelpers, /FROM public\.tent_members member/);
assert.doesNotMatch(schemaSafeRoleHelpers, /FROM role_assignments|FROM tent_members/);
assert.match(instructorBoardsGrantCelebrationsAndVallum, /GRANT EXECUTE ON FUNCTION public\.get_current_avatar_awards\(\) TO anon, authenticated, service_role/);
assert.match(calendarUtilities, /FULL_CIRCLE_WHATSAPP_CONTACT = '\+237683081463'/);
assert.match(fcxExperience, /whatsappUrl\(FULL_CIRCLE_WHATSAPP_CONTACT\)/);
assert.match(cadetStore, /<FcxFapshiCheckout/);
assert.doesNotMatch(fcxExperience, /fetchFcxTicketContact/);
assert.doesNotMatch(cadetStore, /fetchFcxTicketContact/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.release_account_deletion_references',
  "auth.role() IS DISTINCT FROM 'service_role'",
  'CREATE OR REPLACE FUNCTION public.prepare_account_inheritance',
  'FOR v_award IN',
  "coalesce(existing.award_target_type, 'cadet')",
  'coalesce(existing.award_target_id, existing.user_id)',
  'DELETE FROM public.streakboard_snapshots source_snapshot',
  "source.source = 'founders_gift'",
  'UPDATE public.tent_members member',
  'Preserved the stronger streak while deleting duplicate account',
  'PERFORM public.release_account_deletion_references(p_account_id)',
]) {
  assert.ok(resilientAccountInheritance.includes(required), `Missing resilient account-inheritance safeguard: ${required}`);
}
assert.doesNotMatch(resilientAccountInheritance, /ON CONFLICT \(award_month, user_id, award_type\)/);
assert.match(deleteAccountSection, /select\('id, display_name, avatar_url, created_at'\)/);
assert.match(deleteAccountSection, /function heirAccountLabel/);
assert.match(deleteAccountSection, /account \$\{candidate\.id\.slice\(-4\)\.toUpperCase\(\)\}/);
assert.match(deleteAccountSection, /try \{[\s\S]*?supabase\.functions\.invoke\('delete-account'/);
assert.match(deleteAccountFunction, /prepare_account_inheritance/);
assert.match(deleteAccountFunction, /auth\/v1\/admin\/users\/\$\{userId\}/);

for (const required of [
  'AVATAR_BACKGROUNDS',
  'backgroundColor',
  '<Dove size={96}',
  'onError={resilientImage.onError}',
]) {
  assert.ok(userAvatar.includes(required), `Missing universal Dove avatar fallback: ${required}`);
}
for (const required of [
  'fetchProfileCv(targetId)',
  'Full Circle Profile',
  'Lifetime individual honors earned',
  'Days the Bible has been read consistently',
  'Bible questions answered correctly',
  'Bible duels won',
  'Coins earned from daily Bible interactions',
  'onClick={close}',
]) {
  assert.ok(profileCvModal.includes(required), `Missing Profile CV behavior: ${required}`);
}
assert.match(authenticatedOverlays, /<ProfileCvHost\s*\/?>/);
assert.match(profileCvModal, /profile-cv-overlay[^\n]*items-center justify-center/);
assert.match(profileCvModal, /icon=\{Flame\} label="Streak"/);
assert.match(profileCvModal, /icon=\{BadgeCheck\} label="Figs"/);
assert.match(profileCvModal, /<ChiRhoMark size=\{14\}/);
assert.match(profileCvModal, /icon=\{Award\} label="Awards"/);
assert.doesNotMatch(profileCvModal, /label="Marks"/);
assert.match(profileCvModal, /data\.completed_challenges/);
assert.match(profileCvModal, /fetchPanelImageSetting\('profile'\)/);
assert.match(instructorApp, /panel_image_profile', label: 'Member Profile'/);
assert.doesNotMatch(profileCvModal, /items-end|rounded-t-/);
assert.match(cadetApp, /key: 'profile', label: 'My Profile'/);
assert.match(cadetApp, /if \(k === 'profile'\) \{\s*openProfileCv\(profile\?\.id\);\s*return;/);

const sentryCadetContacts = fs.readFileSync(path.join(root, 'supabase/migrations/20260912140000_sentry_cadet_contacts.sql'), 'utf8');
assert.match(sentryCadetContacts, /RETURNS TABLE\(user_id uuid, whatsapp_number text\)/);
assert.match(sentryCadetContacts, /v_caller IS NULL/);
assert.match(sentryCadetContacts, /NOT public\.is_instructor\(v_caller\)[\s\S]*NOT public\.is_sentry_of_tent\(v_caller, p_tent_id\)/);
assert.match(sentryCadetContacts, /member\.tent_id = p_tent_id[\s\S]*member\.role = 'cadet'/);
assert.match(sentryCadetContacts, /REVOKE ALL ON FUNCTION public\.get_sentry_cadet_contacts\(uuid\) FROM PUBLIC, anon/);
assert.match(sentryApp, /fetchSentryCadetContacts\(targetTent\.id\)/);
assert.match(sentryApp, /whatsapp_number: contactsByUser\.get\(member\.user_id\)/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_profile_cv',
  'AND NOT public.is_instructor(v_caller)',
  'WHERE tent.sentry_id = v_caller',
  'CREATE OR REPLACE FUNCTION private.retire_opened_direct_message_notification',
  'CREATE OR REPLACE FUNCTION private.retire_opened_tent_message_notification',
  'CREATE OR REPLACE FUNCTION public.mark_open_message_notifications_read',
  "p_source_table NOT IN ('direct_messages', 'tent_messages', 'tent_group_messages')",
]) {
  assert.ok(profilesAndOpenedMessageDelivery.includes(required), `Missing profile/message boundary: ${required}`);
}
assert.match(messageOpenState, /messageNotificationMatchesContext/);
assert.match(doveNotificationArrivalComponent, /messageNotificationMatchesContext\(notification, getOpenMessageContext\(\)\)/);
assert.match(tentMessenger, /markOpenMessageNotificationsRead/);

for (const required of [
  "'await_first_streak'",
  "'profile_settings'",
  "'profile_photo'",
  "'profile_details'",
  'guide_version = 4',
  'nullif(btrim(coalesce(profile.avatar_url',
  'FROM public.compute_strict_streak',
]) {
  assert.ok(profileCompletionGuidance.includes(required), `Missing profile-completion guide safeguard: ${required}`);
}
assert.match(instructorApp, /panel_image_messages', label: 'Messages'/);
assert.match(instructorApp, /panel_image_story_mode', label: 'Story Mode'/);
assert.match(indexCss, /\[data-artwork-theme="day"\]\) \.arena-panel-veil[\s\S]*?rgba\(255, 255, 255/);
assert.match(indexCss, /\.weekly-quiz-window-artwork \.card::before/);

for (const required of [
  'CREATE TABLE public.audio_call_rooms',
  'CREATE TABLE public.audio_call_recipients',
  'CREATE OR REPLACE FUNCTION public.start_audio_call',
  'CREATE OR REPLACE FUNCTION public.get_my_active_audio_calls',
  'CREATE OR REPLACE FUNCTION public.answer_audio_call',
  'CREATE OR REPLACE FUNCTION public.end_audio_call',
  "Only the instructor can ring everyone.",
  "You can only ring your own tent.",
  'CREATE OR REPLACE FUNCTION public.audio_call_push_is_current',
  'CREATE OR REPLACE FUNCTION private.ensure_morning_audio_call',
  "extract(isodow FROM v_date)::integer NOT BETWEEN 1 AND 5",
  "'Morning Call'",
  'CREATE OR REPLACE FUNCTION private.dispatch_audio_call_rings',
  'CREATE OR REPLACE FUNCTION private.run_background_alert_watchdog',
  'PERFORM private.dispatch_due_scripture_alarms()',
  'PERFORM private.dispatch_personal_alarms()',
  'PERFORM private.dispatch_alarm_push_queue()',
  'PERFORM private.ensure_morning_audio_call()',
  'PERFORM private.dispatch_audio_call_rings()',
  "'full-circle-background-alert-watchdog'",
  "'* * * * *'",
]) {
  assert.ok(closedAppAlertsAndAudioCalls.includes(required), `Missing closed-app alert or audio-call safeguard: ${required}`);
}
assert.doesNotMatch(closedAppAlertsAndAudioCalls, /CREATE EXTENSION/);
assert.match(closedAppAlertsAndAudioCalls, /CASE WHEN profile\.id = p_host_id AND NOT p_automatic THEN 'joined' ELSE 'ringing' END/);
assert.match(closedAppAlertsAndAudioCalls, /recipient\.push_attempts < 4[\s\S]*room\.starts_at <= now\(\)/);
assert.match(closedAppAlertsAndAudioCalls, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.audio_call_rooms/);
assert.match(authenticatedOverlays, /<BackgroundAlertPrompt\s*\/>/);
assert.match(authenticatedOverlays, /<AudioCallManager\s*\/>/);
assert.match(appShell, /if \(role !== 'instructor'\) return null/);
assert.match(appShell, /requestAudioCall\('all'\)/);
assert.doesNotMatch(appShell, /requestAudioCall\([^)]*'tent'/);
assert.match(tentMessenger, /requestAudioCall\('tent', tentId\)/);
assert.match(audioCallApi, /get_my_active_audio_calls/);
assert.match(audioCallApi, /fc-call/);
assert.match(audioCallManager, /meet\.jit\.si/);
assert.match(audioCallManager, /startAudioOnly: true/);
assert.match(audioCallManager, /startWithVideoMuted: true/);
assert.match(audioCallManager, /startRingingEffects/);
assert.match(audioCallManager, /z-\[2147483500\]/);
assert.match(backgroundAlertPrompt, /Allow Full Circle to reach this phone while the app is closed/);
assert.match(pushNotifications, /subscription = subscription \|\| await registration\.pushManager\.subscribe/);
assert.match(pushDelivery, /audio_call_push_is_current/);
assert.match(pushDelivery, /full-circle-audio-call-/);
assert.match(pushDelivery, /notification-symbols\/call\.svg/);
assert.match(serviceWorker, /audio_call: 'notification-symbols\/call\.svg'/);
assert.match(serviceWorker, /isAudioCall/);
assert.match(notificationCenter, /openAudioCall\(callId\)/);
assert.match(cadetApp, /openAudioCall\(callId\)/);

for (const required of [
  'ADD COLUMN IF NOT EXISTS player_number integer',
  'profiles_player_number_unique_idx',
  'CREATE TABLE IF NOT EXISTS public.player_number_catalog',
  'WHEN number <= 99 THEN 0',
  'WHEN number <= 199 THEN 250',
  "= 'lindakaren' THEN 0",
  "'fcx_registration'",
  "interval '1 month'",
  'refresh_player_number_grace_after_subscription',
  'private.release_expired_player_numbers',
  "pg_advisory_xact_lock(hashtextextended('full-circle-player-number:'",
  'public.has_current_subscription_access(v_user_id)',
  "'player_number_purchase'",
  'Only the instructor can assign player numbers.',
  'CREATE OR REPLACE FUNCTION public.get_fcx_ticket_contact()',
  "LIKE '%vedette%'",
  'CREATE OR REPLACE FUNCTION private.require_visible_birthday',
  'CREATE OR REPLACE FUNCTION public.get_public_birthday_announcement',
  'TO anon, authenticated, service_role',
  "'player_number', profile.player_number",
]) {
  assert.ok(playerNumbers.includes(required), `Missing player-number, FCX, or birthday safeguard: ${required}`);
}
assert.match(playerNumbers, /WHERE profile\.player_number IS NOT NULL[\s\S]*profile\.player_number_grace_until <= now\(\)/);
assert.match(playerNumbers, /profile\.player_number_grace_until <= now\(\)[\s\S]*NOT public\.has_current_subscription_access\(profile\.id\)/);
assert.match(playerNumbers, /IF v_profile\.player_number IS NOT NULL THEN[\s\S]*already own player number/);
assert.match(playerNumbers, /REVOKE ALL ON FUNCTION public\.claim_player_number\(integer\) FROM PUBLIC, anon/);
assert.doesNotMatch(playerNumbers, /announcement\.metadata/);
assert.match(playerNumberPicker, /fetchPlayerNumberOptions/);
assert.match(playerNumberPicker, /claimPlayerNumber\(selectedOption\.player_number\)/);
assert.match(playerNumberPicker, /selectedOption\.denarii_price > walletDenarii/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.save_own_avatar',
  "split_part(v_url, '/storage/v1/object/public/avatars/', 2)",
  'ADD COLUMN IF NOT EXISTS player_number_changed_at',
  'CREATE TABLE IF NOT EXISTS public.player_number_listings',
  'CREATE TABLE IF NOT EXISTS public.player_number_bids',
  'player_number_listings_active_number_uidx',
  'player-number-bid-escrow:',
  'player-number-bid-refund:',
  'player-number-sale:',
  "interval '48 hours'",
  'CREATE OR REPLACE FUNCTION public.get_player_number_marketplace',
  'CREATE OR REPLACE FUNCTION public.list_player_number',
  'CREATE OR REPLACE FUNCTION public.place_player_number_bid',
  'CREATE OR REPLACE FUNCTION public.cancel_player_number_bid',
  'CREATE OR REPLACE FUNCTION public.cancel_player_number_listing',
  'CREATE OR REPLACE FUNCTION public.accept_player_number_bid',
  'PERFORM private.refund_player_number_bid',
  "SET player_number = NULL",
  "player_number_source = 'self_claim'",
  'REVOKE ALL ON TABLE public.player_number_listings FROM PUBLIC, anon, authenticated',
  'REVOKE ALL ON TABLE public.player_number_bids FROM PUBLIC, anon, authenticated',
]) {
  assert.ok(playerNumberMarket.includes(required), `Missing profile-photo or number-market safeguard: ${required}`);
}
assert.match(playerNumberMarket, /IF v_seller\.player_number_changed_at IS NOT NULL[\s\S]*interval '48 hours'/);
assert.match(playerNumberMarket, /IF v_buyer\.player_number_changed_at IS NOT NULL[\s\S]*interval '48 hours'/);
assert.match(playerNumberMarket, /UPDATE public\.player_number_bids[\s\S]*status = 'accepted'/);
assert.match(playerNumberMarket, /UPDATE public\.player_number_listings[\s\S]*status = 'sold'/);
assert.doesNotMatch(playerNumberMarket, /DROP CONSTRAINT IF EXISTS denarii_ledger_entries_source_type_check/);
assert.doesNotMatch(playerNumberMarket, /DROP CONSTRAINT IF EXISTS profiles_player_number_source_check/);
assert.match(quoteQueries, /rpc\('save_own_avatar'/);
assert.match(quoteQueries, /like\('announcement_type', 'panel_image_%'\)\.limit\(500\)/);
assert.match(quoteQueries, /fetchAllAnnouncements\(panelImageTypes: string\[\] = \[\]\)/);
assert.match(quoteQueries, /\.in\('announcement_type', normalizedPanelTypes\)/);
assert.match(quoteQueries, /Promise\.allSettled\(requests\)/);
assert.match(panelImages, /export function selectPanelImageAnnouncement/);
assert.match(panelImages, /audience === preferredAudience/);
assert.match(instructorApp, /selectPanelImageAnnouncement\(announcements, slot\.type, slot\.audience\)/);
assert.match(instructorApp, /fetchAllAnnouncements\(PANEL_IMAGE_SLOTS\.map/);
assert.match(instructorApp, /opacityOverride=\{100\}/);
assert.match(playerNumberPicker, /fetchPlayerNumberMarketplace/);
assert.match(playerNumberPicker, /listPlayerNumber\(amount\)/);
assert.match(playerNumberPicker, /placePlayerNumberBid\(listing\.id, amount\)/);
assert.match(playerNumberPicker, /acceptPlayerNumberBid\(bid\.id\)/);
assert.match(playerNumberPicker, /cancelPlayerNumberListing\(ownListing\.id\)/);
assert.match(playerNumberPicker, /cancelPlayerNumberBid\(bid\.id\)/);
assert.match(instructorApp, /Member Profile Artwork/);
assert.match(instructorApp, /openImageEditor\('panel_image_profile'\)/);
assert.match(subscriptionScreen, /<PlayerNumberPicker accessActive=\{Boolean\(accessActive\)\} \/>/);
assert.match(cadetApp, /key: 'subscribe', label: 'Subscription'/);
assert.match(sentryApp, /key: 'subscribe', label: 'Subscription'/);
assert.match(instructorApp, /key: 'subscribe', label: 'Subscription'/);
assert.match(instructorApp, /<SubscriptionScreen \/>/);
assert.match(appShell, /formatPlayerNumber\(profile\.player_number\)/);
assert.match(appShell, /data-guide="app-navigation-toggle"/);
assert.match(profileCvModal, /Resident \/ Player Number/);
assert.match(profileCvModal, /assignPlayerNumber\(targetId, number\)/);
assert.match(newcomerGuide, /NAVIGATION_STEPS/);
assert.match(newcomerGuide, /\[data-guide="app-navigation-toggle"\]/);
assert.doesNotMatch(newcomerGuide, /dispatchEvent\(new CustomEvent\(OPEN_APP_NAVIGATION_EVENT/);
assert.match(birthdayReactions, /navigator\.share\(shareData\)/);
assert.match(birthdayReactions, /searchParams\.set\('share', 'birthday'\)/);
assert.match(birthdayApi, /get_public_birthday_announcement/);
assert.match(publicShareScreen, /kind === 'birthday'/);
assert.match(cadetStore, /Full Circle Experience Ticket/);
assert.match(cadetStore, /ticket_price_xaf\?\.toLocaleString/);
assert.match(cadetStore, /refreshMutableStoreState/);
assert.match(cadetStore, /Purchase complete\. Your relic has been added to your inventory\./);
assert.doesNotMatch(cadetStore, /Payment was not confirmed within 35 seconds\. No relic was added/);
assert.match(rootApp, /const AuthenticatedOverlays = lazy/);
assert.match(rootApp, /NonBlockingErrorBoundary name="authenticated overlays"/);
assert.match(rootApp, /<Suspense fallback=\{null\}><AuthenticatedOverlays \/><\/Suspense>/);
assert.match(rootApp, /authenticatedOverlaysReady/);
assert.match(rootApp, /setAuthenticatedOverlaysReady\(true\), 2_500/);
assert.match(authenticatedOverlays, /setSecondaryReady\(true\), 3_500/);
assert.match(cadetApp, /loadNotifications\(\); \}, 3_000/);
assert.match(quoteReactions, /loadCommentPreview = true/);
assert.match(quoteReactions, /if \(!loadCommentPreview && !commentsPanelOpen\) return/);
assert.equal((cadetDashboard.match(/loadCommentPreview=\{isDisplayedSlide\}/g) || []).length, 2);
assert.match(nonBlockingErrorBoundary, /reportClientError\(error, errorInfo\.componentStack/);
assert.match(appErrorBoundary, /reportClientError\(error, errorInfo\.componentStack, 'app-boundary'\)/);
assert.match(appErrorBoundary, /reloadFreshApp\(\)/);
assert.ok(clientErrorReporting.includes(`CLIENT_RELEASE = '2026-10-29-target-v${startupRelease}'`));
assert.match(clientErrorReporting, /report_client_error/);
assert.match(clientErrorReportsMigration, /CREATE TABLE IF NOT EXISTS public\.client_error_reports/);
assert.match(clientErrorReportsMigration, /public\.is_instructor\(auth\.uid\(\)\)/);
assert.match(clientErrorReportsMigration, /CREATE OR REPLACE FUNCTION public\.report_client_error/);
assert.match(clientErrorReportsMigration, /v_user_id uuid := auth\.uid\(\)/);
assert.match(clientErrorReportsMigration, /GRANT EXECUTE ON FUNCTION public\.report_client_error/);
assert.match(safeStorage, /function browserStorage/);
assert.match(safeStorage, /safeJsonStorageGet/);
assert.match(appShell, /safeStorageGet\('local', 'fc-theme'\)/);
assert.match(soundscape, /safeStorageGet\('local', SOUND_ENABLED_KEY\)/);
assert.doesNotMatch(soundscape, /localStorage\.(?:getItem|setItem)/);
assert.match(retainPreviousPagesAssets, /manifest\.json/);
assert.match(retainPreviousPagesAssets, /fs\.copyFileSync/);

for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_daily_quote_feed',
  'clock.iso_day IN (6, 7)',
  'eligible.interaction_count',
  'THEN 3',
  'CREATE OR REPLACE FUNCTION public.extend_quiz_session',
  'Only the instructor can extend a quiz.',
  'greatest(coalesce(live_closes_at, now()), now())',
  'CREATE OR REPLACE FUNCTION public.get_quiz_response_board',
  "attempt.status IN ('submitted', 'timed_out')",
  'REVOKE ALL ON FUNCTION public.get_quiz_response_board(uuid) FROM PUBLIC, anon',
  'CREATE OR REPLACE FUNCTION public.save_own_avatar',
]) {
  assert.ok(weekendQuotesQuizExtensions.includes(required), `Missing weekend quote, quiz extension, response-board, or avatar safeguard: ${required}`);
}
assert.doesNotMatch(weekendQuotesQuizExtensions, /RETURNS TABLE[\s\S]{0,450}(correct_answer|question_payload|response\.answer|talents_scored)/i);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.get_daily_quote_feed',
  'COALESCE(p_limit, 100)',
  'THEN 3',
  'CREATE OR REPLACE FUNCTION public.dismiss_my_newcomer_guidance()',
  "v_guidance.current_step = 'choose_tent'",
  "SET current_step = 'complete'",
  'GRANT EXECUTE ON FUNCTION public.dismiss_my_newcomer_guidance() TO authenticated',
]) {
  assert.ok(completeDailyQuotesAndOptionalTour.includes(required), `Missing complete quote or optional-tour safeguard: ${required}`);
}
assert.match(newcomerGuidanceApi, /dismiss_my_newcomer_guidance/);
assert.match(newcomerGuide, /Skip optional tour/);
assert.doesNotMatch(newcomerGuide, /WELCOME_SOCIAL_STEPS\.has\(step\) && activeTab !== 'dashboard'[\s\S]{0,100}onNavigate\('dashboard'\)/);
assert.doesNotMatch(quoteQueries, /quotes\.slice\(0, 1\)/);
assert.match(restoredDailyQuoteExecution, /ALTER FUNCTION public\.get_daily_quote_feed\(integer\) VOLATILE/);
assert.match(restoredDailyQuoteExecution, /ALTER FUNCTION public\.get_public_daily_quotes\(date, integer\) VOLATILE/);
assert.match(quoteQueries, /requestPublicFallback/);
assert.match(quoteQueries, /fetchPublicDailyQuotes/);
assert.match(fastDailyQuoteFeeds, /CREATE OR REPLACE FUNCTION public\.get_daily_quote_feed/);
assert.match(fastDailyQuoteFeeds, /CREATE OR REPLACE FUNCTION public\.get_public_daily_quotes/);
assert.match(fastDailyQuoteFeeds, /streakboard_snapshots_user_latest_idx/);
assert.match(fastDailyQuoteFeeds, /challenge_board_snapshots_subject_latest_idx/);
assert.doesNotMatch(fastDailyQuoteFeeds, /compute_strict_streak|get_marks_board_live|get_member_mark_components/);
assert.match(quoteFeedLifetimeTotals, /public\.get_user_lifetime_figs\(author\.user_id, NULL\)/);
assert.match(quoteFeedLifetimeTotals, /room\.winner_id = author\.user_id/);
assert.match(quoteFeedLifetimeTotals, /room\.status = 'completed'/);
assert.match(quoteFeedLifetimeTotals, /candidate_users AS MATERIALIZED/);
assert.doesNotMatch(quoteFeedLifetimeTotals, /challenge_board_daily_snapshots/);
assert.match(sentryQualification100, /v_streak < 100 OR v_figs <= 10000/);
assert.match(sentryQualification100, /'required_streak', 100/);
assert.match(sentryQualification100, /100-day reading discipline/);
for (const required of [
  'CREATE OR REPLACE FUNCTION public.enforce_tent_capacity()',
  'BEFORE INSERT OR UPDATE OF tent_id, user_id ON public.tent_members',
  'count(DISTINCT person.user_id)',
  "RAISE EXCEPTION 'This tent is full (maximum 10 people).'",
  'CREATE OR REPLACE FUNCTION public.request_to_join_tent(p_tent_id uuid)',
  'CREATE OR REPLACE FUNCTION public.review_tent_join_request(p_request_id uuid, p_approve boolean)',
  'CREATE TABLE IF NOT EXISTS public.tent_join_directions',
  'CREATE OR REPLACE FUNCTION public.set_tent_join_direction(p_user_id uuid, p_tent_id uuid DEFAULT NULL)',
  'v_directed_tent_id IS DISTINCT FROM p_tent_id',
  'The instructor has not directed this cadet to this tent.',
  'ALTER PUBLICATION supabase_realtime ADD TABLE public.tent_join_directions',
  "request.status = 'pending'",
]) {
  assert.ok(tenPersonTentCapacity.includes(required), `Missing ten-person tent safeguard: ${required}`);
}
for (const required of [
  'CREATE TABLE IF NOT EXISTS public.tent_join_guidance_settings',
  'CREATE OR REPLACE FUNCTION public.resolve_tent_join_direction(p_user_id uuid)',
  'CREATE OR REPLACE FUNCTION public.set_default_tent_join_direction',
  'v_directed_tent_id := public.resolve_tent_join_direction(auth.uid())',
  'public.resolve_tent_join_direction(v_request.user_id)',
  'ALTER PUBLICATION supabase_realtime',
  'released_at timestamptz',
  'candidate.meditation_submitted_at',
  "'released_at', quote.meditation_submitted_at",
]) {
  assert.ok(globalTentDirectionAndQuoteTime.includes(required), `Missing global tent or quote-time safeguard: ${required}`);
}
for (const required of [
  'UPDATE public.tents',
  'SET max_cadets = 10',
  'CREATE OR REPLACE FUNCTION public.tent_cadet_limit',
  'CREATE OR REPLACE FUNCTION public.tent_cadet_count',
  "coalesce(member.role, 'cadet') = 'cadet'",
  'BEFORE INSERT OR UPDATE OF tent_id, user_id, role ON public.tent_members',
  'maximum % cadets plus its sentry',
  'CREATE OR REPLACE FUNCTION public.assign_cadet_to_tent',
  'CREATE OR REPLACE FUNCTION public.sentry_assign_cadet_to_tent',
  'CREATE OR REPLACE FUNCTION public.get_sentry_addable_cadets',
  'CREATE OR REPLACE FUNCTION public.request_to_join_tent',
  'CREATE OR REPLACE FUNCTION public.review_tent_join_request',
  "LIKE 'shana%'",
  "IN ('squarea0', 'squaresa0', 'a0')",
]) {
  assert.ok(tenCadetsPerTentAndShanaAssignment.includes(required), `Missing ten-cadet or Shana assignment safeguard: ${required}`);
}
assert.doesNotMatch(tenCadetsPerTentAndShanaAssignment, /maximum 10 people/);
assert.match(instructorApp, /const TENT_CADET_CAPACITY = 10/);
assert.match(instructorApp, /member\.role === 'cadet'/);
assert.match(instructorApp, /sentry assigned separately/);
assert.doesNotMatch(instructorApp, /const TENT_PERSON_CAPACITY/);
assert.match(quoteReleaseTime, /regionalDateTime\(quote\.released_at, profile\)/);
assert.match(quoteReleaseTime, /text-\[8px\]/);
assert.match(cadetDashboard, /<QuoteReleaseTime quote=\{slide\.quote\}/);
assert.match(instructorApp, /<QuoteReleaseTime quote=\{featuredQuote\}/);
assert.match(publicShareScreen, /<QuoteReleaseTime quote=\{slide\.quote\}/);
assert.doesNotMatch(quoteAuthorStats, /fetchPublicQuoteStreak|useEffect|useState/);
assert.match(panelImageBackdrop, /loading=\{eager \? 'eager' : 'lazy'\}/);
assert.match(panelImageBackdrop, /fetchPriority=\{eager \? 'high' : 'auto'\}/);
assert.match(panelImageBackdrop, /onError=\{resilientImage\.onError\}/);
assert.match(userAvatar, /useResilientImage\(avatarUrl\)/);
assert.match(resilientImage, /RETRY_DELAYS_MS = \[500, 1_500, 4_000\]/);
assert.match(resilientImage, /window\.addEventListener\('online', retryWhenOnline\)/);
assert.match(resilientImport, /export async function importWithRetry/);
assert.match(rootApp, /lazy\(\(\) => importWithRetry/);
assert.match(cadetDashboard, /const isNearbySlide = count <= 3/);
assert.match(cadetDashboard, /aria-hidden="true"[\s\S]{0,100}className="min-w-full"/);
assert.doesNotMatch(cadetDashboard, /Loading your dashboard/);
assert.match(sentryApp, /const contentRequest = Promise\.allSettled/);
assert.match(sentryApp, /void contentRequest\.then/);
for (const required of [
  'ADD COLUMN IF NOT EXISTS dismissed_at timestamptz',
  'dismissed_at = COALESCE(dismissed_at, now())',
  'IF v_guidance.dismissed_at IS NOT NULL THEN',
  "SET current_step = 'complete'",
]) {
  assert.ok(persistentOptionalTourDismissal.includes(required), `Missing persistent optional-tour dismissal safeguard: ${required}`);
}
assert.match(calendarUtilities, /visibleStreakFreezersForCurrentWeek/);
assert.match(calendarUtilities, /activityDate >= weekStart && activityDate <= today/);
assert.match(cadetNarrative, /ReadingArchiveBrowser[\s\S]*image=\{readingImage\}/);
assert.match(cadetNarrative, /No reading published[\s\S]*PanelImageBackdrop/);
assert.match(read("src/components/FcxFapshiCheckout.tsx"), /Buy FCX ticket for/);
assert.match(fcxExperience, /ticket_price_xaf\?\.toLocaleString\('en-US'\)\}frs/);
assert.match(fcxExperience, /aria-label="Ask about the Full Circle Experience"/);
assert.match(fcxExperience, /MessageCircle size=\{16\}/);
assert.match(fcxExperience, />Ask<\/span>/);
assert.match(fcxExperience, /bg-\[#ffd84d\] text-\[#07182b\]/);
assert.match(fcxExperience, /bg-white text-\[#07182b\]/);
assert.match(fcxExperience, /flex h-12 max-w-full items-stretch/);
assert.match(fcxExperience, /overflow-visible[\s\S]*awardBadgeSize="xs"/);
assert.match(cadetDashboard, /variant="podium"[\s\S]*competitorRole=\{slide\.division === 'Cadets' \? 'cadet' : 'sentry'\}/);
assert.match(quizResponders, /variant\?: 'card' \| 'slide' \| 'podium'/);
assert.match(quizResponders, /opacity-60 grayscale/);
assert.match(quizResponders, /responders\.map\(\(member\) => participantAvatar\(member, true\)\)/);
assert.match(quizResponders, /waitingMembers\.map\(\(member\) => participantAvatar\(member, false\)\)/);
assert.match(quizResponders, /h-\[22px\] w-\[22px\]/);
assert.match(fcxExperience, /font-display text-sm font-extrabold tabular-nums/);
assert.doesNotMatch(cadetApp, /onActivated=\{async \(status\) => \{[\s\S]{0,180}setTab\('dashboard'\)/);
assert.doesNotMatch(sentryApp, /onActivated=\{async \(status\) => \{[\s\S]{0,180}setTab\('overview'\)/);
assert.match(instructorApp, /extendQuizSession\(selectedSession\.id, extensionMinutes\)/);
assert.match(instructorApp, /Extend or reopen this quiz/);
assert.match(profilePhotoEditor, /lastUploadedUrlRef/);
assert.match(profilePhotoEditor, /setCropFile\(await prepareImageForCropping\(selected\)\)/);
assert.match(storageUploads, /attempt < 3/);
assert.match(storageUploads, /cacheControl: '31536000'/);
assert.match(quoteQueries, /export async function fetchDailyQuoteFeed\(limit = 100\)/);
assert.match(quoteQueries, /return quotes;/);
assert.doesNotMatch(quoteQueries, /return mergePublicStreakValues\(\(data \|\| \[\]\).*DailyQuoteFeedItem/);
assert.match(calendarUtilities, /export function formatNumericDate/);
assert.match(calendarUtilities, /return `\$\{parts\.day\}\/\$\{parts\.month\}\/\$\{parts\.year\}`/);
assert.match(cadetDashboard, /slide\.featured \? 'Quote of the Week' : 'Weekly Quote Highlight'/);
assert.match(cadetDashboard, /dateTime=\{slide\.quote\.record_date\}[\s\S]{0,180}formatNumericDate\(slide\.quote\.record_date\)/);
assert.match(cadetDashboard, /const quoteStartIndex = Math\.min\(3, standardHeroSlides\.length\)/);
assert.match(cadetDashboard, /standardHeroSlides\.slice\(0, quoteStartIndex\),[\s\S]{0,100}\.\.\.quoteSlides/);
assert.match(instructorApp, /featuredQuoteIndex === 0 \? 'Quote of the Week' : 'Weekly Quote Highlight'/);
assert.match(instructorApp, /dateTime=\{featuredQuote\.record_date\}[\s\S]{0,180}formatNumericDate\(featuredQuote\.record_date\)/);
assert.match(sentryApp, /const quoteStartIndex = Math\.min\(3, standardHeroSlides\.length\)/);
assert.match(sentryApp, /standardHeroSlides\.slice\(0, quoteStartIndex\),[\s\S]{0,100}\.\.\.quoteSlides/);
assert.match(quoteQueries, /dayType !== 'weekday' && quotes\.length === 0/);

const reversibleAccountRestoration = read('supabase/migrations/20260924120000_reversible_account_restoration.sql');
for (const required of [
  'CREATE TABLE IF NOT EXISTS public.account_inheritance_restorations',
  'CREATE TABLE IF NOT EXISTS public.account_fig_adjustments',
  'CREATE OR REPLACE FUNCTION public.restore_completed_account_inheritance',
  "auth.role() IS DISTINCT FROM 'service_role'",
  "'inheritance:' || p_inheritance_id::text || ':restored'",
  "'inheritance:' || p_inheritance_id::text || ':returned'",
  'PERFORM public.refresh_user_streak_snapshot',
]) {
  assert.ok(reversibleAccountRestoration.includes(required), `Missing account restoration safeguard: ${required}`);
}
assert.match(reversibleAccountRestoration, /ON CONFLICT \(user_id, source_reference\) DO NOTHING/);
assert.match(reversibleAccountRestoration, /WHERE restoration\.inheritance_id = p_inheritance_id/);
assert.doesNotMatch(reversibleAccountRestoration, /password\s*[=:]/i);

for (const file of sourceFiles(path.join(root, 'supabase/functions'))) {
  if (!file.endsWith('.ts')) continue;
  const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    fileName: file,
    reportDiagnostics: true,
  });
  const errors = (result.diagnostics || []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  assert.deepEqual(errors, [], `Edge Function syntax error in ${path.relative(root, file)}`);
}

console.log('Security and release-boundary checks passed.');
