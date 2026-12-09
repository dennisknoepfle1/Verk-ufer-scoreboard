-- Online-Buchungen abhaken (Dennis 09.12.2026): Katharina (Dispo) muss jede Online-Buchung in Asana eintragen.
-- Damit keine durchrutscht, steht jede online gebuchte Auslieferung in einer Liste, bis sie „in Asana eingetragen“ abhakt.
alter table public.appointments
  add column asana_done_at timestamptz,
  add column asana_done_by uuid references public.profiles (id) on delete set null;

-- Nur der Server setzt die Spalten (über booking_asana_done).
create function public.appointments_guard_asana() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and current_setting('app.calendar_server', true) is distinct from 'on' then
    if tg_op = 'INSERT' then
      new.asana_done_at := null;
      new.asana_done_by := null;
    else
      new.asana_done_at := old.asana_done_at;
      new.asana_done_by := old.asana_done_by;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.appointments_guard_asana() from public, anon, authenticated;
create trigger appointments_guard_asana before insert or update on public.appointments
  for each row execute function public.appointments_guard_asana();

-- Abhaken bzw. zurücknehmen: Admin und Dispo.
create function public.booking_asana_done(p_id bigint, p_done boolean default true) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  t timestamptz;
begin
  if not (is_active_user() and my_role() in ('admin', 'dispo')) then
    raise exception 'Nur Admin und Dispo' using errcode = '42501';
  end if;
  perform set_config('app.calendar_server', 'on', true);
  update appointments
    set asana_done_at = case when p_done then coalesce(asana_done_at, now()) end,
        asana_done_by = case when p_done then coalesce(asana_done_by, auth.uid()) end
  where id = p_id and booked_online
  returning asana_done_at into t;
  perform set_config('app.calendar_server', 'off', true);
  if not found then
    raise exception 'Termin nicht gefunden' using errcode = '42501';
  end if;
  return t;
end;
$$;
revoke execute on function public.booking_asana_done(bigint, boolean) from public, anon;
grant execute on function public.booking_asana_done(bigint, boolean) to authenticated;
