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
ORDER BY 1;
