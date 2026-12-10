-- Results left behind by accounts deleted before T-0509.
--
-- DELETE /api/account used to remove only the "user" row. `progress` and
-- `combine_runs` key on the user id with no FK, so those rows stayed under
-- the deleted id. This applies what deletion does now
-- (src/lib/account-delete.ts) to every row whose user no longer exists:
--
--   1. progress: kept, anonymised. user_id goes to NULL, the row gets a
--      fresh 'anon:' id (Link result ids embed the user id), and any
--      identifying keys are stripped from `result` (none are written today;
--      the list matches IDENTIFYING_RESULT_KEYS). Leaderboards INNER JOIN
--      "user" and stats filter on user_id, so these rows drop out of both.
--   2. combine_runs with owner_kind 'user': deleted. Anonymous runs
--      (owner_kind 'anon') are keyed on a cookie id, not a user, and stay.
--   3. combine_discoveries: deleted. The FK cascades, so this should find
--      nothing; it's here so the cleanup doesn't depend on that.
--
-- Idempotent: every statement only touches rows that still point at a
-- missing user, and anonymised rows have no user id.
UPDATE progress p
   SET user_id = NULL,
       id = 'anon:' || gen_random_uuid()::text,
       result = p.result - '{userId,user_id,handle,name,email,ip,ipAddress}'::text[]
 WHERE p.user_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = p.user_id);
--> statement-breakpoint
DELETE FROM combine_runs r
 WHERE r.owner_kind = 'user'
   AND NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = r.owner_id);
--> statement-breakpoint
DELETE FROM combine_discoveries d
 WHERE NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = d.user_id);
