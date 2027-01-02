-- Read-only probes: does the schema left by a migration actually exist?
-- Prints "<file>|t" or "<file>|f" per probed file. Reads catalogs only, no table data.
-- Add a row per migration you want to verify. Files without a probe print nothing.
SELECT '024_nutrition_logs_items.sql' AS f,
  (   (SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'nutrition_logs'
          AND column_name IN ('items', 'source', 'status', 'local_date')) = 4
  AND to_regclass('public.nutrition_analyses') IS NOT NULL
  AND to_regclass('public.nutrition_logs_user_local_date') IS NOT NULL
  AND to_regprocedure('public.claim_nutrition_analysis(uuid,integer,timestamp with time zone)') IS NOT NULL
  ) AS ok
UNION ALL
SELECT '025_openrouter_provider.sql',
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conrelid = 'public.user_settings'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%openrouter%')
UNION ALL
SELECT '026_ai_model_per_role.sql',
  (SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_settings'
      AND column_name IN ('ai_model_coach', 'ai_model_analyst', 'ai_model_nutrition', 'ai_model_meal')) = 4
UNION ALL
SELECT '027_daily_checkins.sql',
  (to_regclass('public.daily_checkins') IS NOT NULL
   AND (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'daily_checkins'
           AND column_name IN ('mood', 'energy', 'soreness', 'sleep_h', 'notes')) = 5)
UNION ALL
SELECT '028_ai_model_habits.sql',
  (EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'user_settings' AND column_name = 'ai_model_habits')
   AND EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid = 'public.user_settings'::regclass
                  AND conname = 'user_settings_ai_model_roles_check'
                  AND pg_get_constraintdef(oid) LIKE '%ai_model_habits%'))
UNION ALL
SELECT '029_weekly_agent_runs.sql',
  (to_regclass('public.weekly_agent_runs') IS NOT NULL
   AND (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'weekly_agent_runs'
           AND column_name IN ('status', 'attempts', 'next_attempt_at', 'preview', 'seen_at')) = 5)
UNION ALL
SELECT '030_activity_title.sql',
  (EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'activities' AND column_name = 'title'))
UNION ALL
SELECT '031_admin_portal.sql',
  (to_regclass('public.global_ai_keys') IS NOT NULL AND to_regclass('public.feature_access') IS NOT NULL)
UNION ALL
SELECT '032_allowed_emails.sql', (to_regclass('public.allowed_emails') IS NOT NULL)
UNION ALL
SELECT '033_ai_usage_limits.sql',
  (to_regclass('public.app_settings') IS NOT NULL
   AND to_regclass('public.ai_user_limits') IS NOT NULL
   AND to_regclass('public.ai_usage') IS NOT NULL
   AND to_regprocedure('public.claim_ai_call(uuid, integer, date)') IS NOT NULL)
UNION ALL
SELECT '034_ai_model_chosen.sql',
  (EXISTS (SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'user_settings' AND column_name = 'ai_model_chosen'))
UNION ALL
SELECT '035_athlete_metrics.sql',
  (to_regclass('public.athlete_metrics') IS NOT NULL
   AND to_regclass('public.health_consents') IS NOT NULL
   AND (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'profiles'
           AND column_name IN ('gender', 'calc_constant')) = 2
   AND to_regprocedure('public.athlete_metrics_require_consent()') IS NOT NULL)
UNION ALL
SELECT '036_strava_token_grants.sql',
  (to_regclass('public.strava_connections') IS NOT NULL
   AND NOT has_column_privilege('authenticated', 'public.strava_connections', 'access_token_enc', 'SELECT')
   AND NOT has_column_privilege('authenticated', 'public.strava_connections', 'refresh_token_enc', 'SELECT')
   AND NOT has_column_privilege('anon', 'public.strava_connections', 'access_token_enc', 'SELECT')
   AND NOT has_column_privilege('anon', 'public.strava_connections', 'refresh_token_enc', 'SELECT')
   AND has_column_privilege('authenticated', 'public.strava_connections', 'athlete_id', 'SELECT'))
UNION ALL
SELECT '037_region_soreness.sql',
  (to_regclass('public.region_soreness') IS NOT NULL
   AND to_regprocedure('public.region_soreness_require_consent()') IS NOT NULL)
ORDER BY 1;
