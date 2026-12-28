-- Teamleiter (Dennis 28.12.2026): René ist Teamleiter. Er bleibt Verkäufer (eigene Verkäufe, Rangliste, eigener Kalender),
-- sieht aber zusätzlich alle Verkaufstermine und Auslieferungen des Teams (Teamleiter-Ansicht), nur lesend.
-- Ankaufstermine der Einkäufer gehören nicht dazu. Ändern darf er fremde Termine nicht (can_edit_appointment bleibt).

alter table public.profiles add column if not exists team_lead boolean not null default false;

create or replace function public.is_team_lead() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.team_lead from profiles p where p.id = auth.uid() and p.status = 'active'), false);
$$;
revoke execute on function public.is_team_lead() from public, anon;
grant execute on function public.is_team_lead() to authenticated;

drop policy if exists "Teamleiter sehen Verkaufstermine und Auslieferungen" on public.appointments;
create policy "Teamleiter sehen Verkaufstermine und Auslieferungen" on public.appointments
  for select using (kind <> 'ankauf' and public.is_team_lead());

-- Nur Admins dürfen jemanden zum Teamleiter machen (sonst könnte sich jeder selbst freischalten).
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_admin()
     and (new.role <> old.role or new.status <> old.status or new.id <> old.id or new.team_lead is distinct from old.team_lead) then
    raise exception 'Nur Admins dürfen Rolle oder Status ändern';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_profile_update() from public, anon, authenticated;
