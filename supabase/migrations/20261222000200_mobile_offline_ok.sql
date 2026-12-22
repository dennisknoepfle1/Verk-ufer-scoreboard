-- Prozessboard · „Passt so“ (Dennis, 22.12.2026): Admin hakt Bestandsfahrzeuge ab, die zu Recht nicht online sind.
-- kind 'weg'  = plötzlich offline: gilt nur für genau dieses Verschwinden (last_seen_at). Geht das Auto später
--               wieder online und erneut offline, erscheint es wieder.
-- kind 'nie'  = im Bestand, nie online: gilt, bis das Auto einmal online war.
create table public.mobile_offline_ok (
  task_gid text not null,
  kind text not null check (kind in ('weg', 'nie')),
  last_seen_at timestamptz,
  checked_by uuid references public.profiles (id) on delete set null default auth.uid(),
  checked_at timestamptz not null default now(),
  primary key (task_gid, kind)
);
alter table public.mobile_offline_ok enable row level security;
create policy "Admins lesen Passt-so" on public.mobile_offline_ok for select using (public.is_admin());
create policy "Admins haken ab" on public.mobile_offline_ok for insert with check (public.is_admin());
create policy "Admins ändern Passt-so" on public.mobile_offline_ok for update using (public.is_admin()) with check (public.is_admin());
create policy "Admins nehmen zurück" on public.mobile_offline_ok for delete using (public.is_admin());
grant select, insert, update, delete on public.mobile_offline_ok to authenticated;
