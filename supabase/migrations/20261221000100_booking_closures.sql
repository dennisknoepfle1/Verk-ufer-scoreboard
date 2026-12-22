-- Feiertage und verkürzte Tage für die Online-Buchung (Dennis 21.12.2026): Kunden dürfen an Feiertagen keine
-- Übergabe buchen, an Heiligabend nur bis 12 Uhr. Gilt nur für die Kundenseite (/termin); Dispo und Admin
-- können im Kalender weiterhin jeden Termin selbst eintragen.
-- open_until leer = ganzer Tag gesperrt, sonst buchbar bis zu dieser Uhrzeit (Übergabe muss bis dahin enden).
create table public.booking_closures (
  day date primary key,
  open_until time,
  label text not null default '' check (length(label) <= 80),
  created_at timestamptz not null default now()
);
alter table public.booking_closures enable row level security;
create policy "Freigegebene Nutzer lesen Buchungssperren" on public.booking_closures
  for select to authenticated using (is_active_user());
create policy "Admin und Dispo pflegen Buchungssperren" on public.booking_closures
  for all to authenticated using (is_active_user() and my_role() in ('admin', 'dispo'))
  with check (is_active_user() and my_role() in ('admin', 'dispo'));
grant select, insert, update, delete on public.booking_closures to authenticated;

-- Bundesweite Feiertage bis Ende 2027, Heiligabend und Silvester bis 12 Uhr. Weitere Tage (z. B. regionale
-- Feiertage, Betriebsurlaub) tragen Admin oder Dispo unter Kalender > Buchungslinks ein.
insert into public.booking_closures (day, open_until, label) values
  ('2026-12-24', '12:00', 'Heiligabend'),
  ('2026-12-25', null, '1. Weihnachtsfeiertag'),
  ('2026-12-26', null, '2. Weihnachtsfeiertag'),
  ('2026-12-31', '12:00', 'Silvester'),
  ('2027-01-01', null, 'Neujahr'),
  ('2027-03-26', null, 'Karfreitag'),
  ('2027-03-29', null, 'Ostermontag'),
  ('2027-05-01', null, 'Tag der Arbeit'),
  ('2027-05-06', null, 'Christi Himmelfahrt'),
  ('2027-05-17', null, 'Pfingstmontag'),
  ('2027-10-03', null, 'Tag der Deutschen Einheit'),
  ('2027-12-24', '12:00', 'Heiligabend'),
  ('2027-12-25', null, '1. Weihnachtsfeiertag'),
  ('2027-12-26', null, '2. Weihnachtsfeiertag'),
  ('2027-12-31', '12:00', 'Silvester')
on conflict (day) do nothing;

-- Freie Zeiten wie bisher, aber ohne gesperrte Tage und an verkürzten Tagen nur bis open_until.
create or replace function public.booking_free_slots(p_earliest timestamptz, p_now timestamptz default now())
returns setof timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  s calendar_settings;
  d date;
  t time;
  ends time;
  ts timestamptz;
  dur interval;
  cl booking_closures;
  first_ts timestamptz := greatest(p_earliest, p_now);
  today date := (p_now at time zone 'Europe/Berlin')::date;
begin
  select * into s from calendar_settings limit 1;
  dur := make_interval(mins => s.book_minutes);
  for d in select generate_series(today, today + s.book_days_ahead, interval '1 day')::date loop
    continue when extract(dow from d) = 0;
    continue when extract(dow from d) = 6 and not s.book_saturday;
    ends := case when extract(dow from d) = 6 then s.book_sat_to else s.book_to end;
    select * into cl from booking_closures c where c.day = d;
    if found then
      continue when cl.open_until is null;
      ends := least(ends, cl.open_until);
    end if;
    t := s.book_from;
    while t + dur <= ends and t + dur > t loop
      ts := (d + t) at time zone 'Europe/Berlin';
      if ts >= first_ts and not exists (
        select 1 from appointments a
        where a.kind = 'auslieferung'
          and a.starts_at < ts + dur and a.starts_at + dur > ts
      ) then
        return next ts;
      end if;
      t := t + dur;
    end loop;
  end loop;
end;
$$;
revoke execute on function public.booking_free_slots(timestamptz, timestamptz) from public, anon, authenticated;
