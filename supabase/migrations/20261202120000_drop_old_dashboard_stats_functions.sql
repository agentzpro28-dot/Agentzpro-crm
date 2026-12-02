-- Contract step of the dashboard expand/contract: drop the two dashboard functions nothing calls any more.
--
-- The Dashboard calls only public.get_dashboard_platform_stats_v2 (since main 934f59d, live 2026-11-04).
-- Checked on 2026-12-02 before this drop:
--   * no app code calls get_dashboard_platform_stats or get_dashboard_stats (only comments named them);
--   * no other database function, view, pg_cron job or dependency refers to either one;
--   * only postgres and service_role may execute them (anon / authenticated were revoked);
--   * the Supabase API logs of the last 48 hours show only get_dashboard_platform_stats_v2 being called.
--
-- Exact signatures and no CASCADE: the drop fails if anything still depends on either function.
-- Rollback: supabase/rollbacks/20261202120000_drop_old_dashboard_stats_functions.rollback.sql

drop function public.get_dashboard_platform_stats(uuid, text, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text);

drop function public.get_dashboard_stats(uuid, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, uuid, text, text, text, text, text, text, text);
