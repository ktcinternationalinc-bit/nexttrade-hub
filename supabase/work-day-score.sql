-- The manager's score for a day, 0 to 10. Run on December 24, 2026 (UTC), after work-quality-32.sql.
-- Saved as (score - 5) x 5. 5 is saved as 0 and changes nothing. How strongly it counts is in src/lib/work-quality.js (scoreStrength).
-- The five values of the first version (-20, -10, 0, 5, 10) stay valid and keep their meaning: 1, 3, 5, 6 and 7 of 10.
begin;
set local lock_timeout = '3s';
alter table public.work_day_ratings_32
  drop constraint work_day_ratings_32_points_check,
  add constraint work_day_ratings_32_points_check check (points between -25 and 25 and points % 5 = 0);
commit;
