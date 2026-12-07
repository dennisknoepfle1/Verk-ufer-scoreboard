-- Sicherheits-Hygiene (Gesamttest 07.12.2026, Supabase-Advisor)
-- Trigger-Funktion: nie direkt aufrufbar
revoke execute on function public.appointments_guard_reception() from public, anon, authenticated;
-- Hilfsfunktionen der Paket-Provision: nur intern (leaderboard/package_bonus laufen als Besitzer)
revoke execute on function public.package_tier_pct(integer) from public, anon, authenticated;
revoke execute on function public.package_bonus_start() from public, anon;
alter function public.package_bonus_start() set search_path = public;
