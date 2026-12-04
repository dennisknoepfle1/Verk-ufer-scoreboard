-- Gemeinsamer Kalender (Dennis, 04.12.2026)
-- Verkaufstermine (Verkäufer tragen ihre eigenen ein) und Auslieferungen (nur Dispo und Admin tragen sie für die Verkäufer ein).
-- Sichtbarkeit: Verkäufer nur eigene Termine, Admin / Dispo / Empfang alle. Empfang trägt nichts ein.
-- Push-Erinnerungen: neue Auslieferung, Vortag 17 Uhr, 1 Stunde vorher, eigene Erinnerungen im Termin,
-- nicht vorqualifiziert 9 und 14 Uhr (bis vorqualifiziert), 18 Uhr Ergebnis eintragen.
-- Dazu (Dennis, 04.12. abends): „Kunde ist da“ (Empfang tippt, Verkäufer bekommt sofort Push), Fahrzeug vorbereitet
-- (Bremsen freibremsen + gewaschen, Push 2 Stunden vorher, wenn nicht abgehakt), Verlustgrund als Auswahl + Text,
-- automatische Nachfass-Erinnerung nach „nicht abgeschlossen“ / „nicht gekommen“, Warnung bei Doppelbuchung.
-- Pflicht: Jeder Verkaufstermin bekommt ein Ergebnis. Wer Termine von gestern oder früher ohne Ergebnis hat,
-- kann keine neuen Verkaufstermine eintragen (errcode P0A02).

-- Rolle des angemeldeten, freigegebenen Nutzers als Text ('seller', 'admin', 'dispo', 'reception').
create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from profiles where id = auth.uid() and status = 'active';
$$;
revoke execute on function public.my_role() from public, anon;
grant execute on function public.my_role() to authenticated;

-- Dispo und Empfang tragen keine Verkäufe ein (sie erscheinen auch in keiner Rangliste).
create function public.guard_sales_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(my_role(), '') not in ('seller', 'admin') then
    raise exception 'Nur Verkäufer tragen Verkäufe ein' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.guard_sales_role() from public, anon, authenticated;
create trigger sales_guard_role before insert on public.sales
  for each row execute function public.guard_sales_role();

-- Einstellungen für die Erinnerungszeiten (Berliner Zeit, volle Stunden).
create table public.calendar_settings (
  id boolean primary key default true check (id),
  prequal_hours int[] not null default '{9,14}',
  day_before_hour int not null default 17,
  evening_hour int not null default 18
);
insert into public.calendar_settings (id) values (true) on conflict do nothing;
alter table public.calendar_settings enable row level security;
create policy "Freigegebene Nutzer lesen Kalender-Einstellungen" on public.calendar_settings
  for select using (public.is_active_user());
create policy "Admins ändern Kalender-Einstellungen" on public.calendar_settings
  for update using (public.is_admin()) with check (public.is_admin());
grant select, update on public.calendar_settings to authenticated;

create table public.appointments (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('verkauf', 'auslieferung')),
  seller_id uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz not null,
  customer_name text not null check (length(trim(customer_name)) between 1 and 120),
  -- Bestandsnummer ohne „#“, z. B. '164'
  stock_no text not null check (stock_no ~ '^[0-9]{1,6}$'),
  -- Fahrzeug laut Asana beim Eintragen (nur zur Anzeige)
  vehicle_label text check (vehicle_label is null or length(vehicle_label) <= 200),
  prequalified boolean,
  partner_joins boolean,
  trade_in boolean,
  trade_in_financed boolean,
  trade_in_price numeric(10, 2) check (trade_in_price is null or trade_in_price >= 0),
  wanted_financing boolean,
  monthly_rate numeric(10, 2) check (monthly_rate is null or monthly_rate >= 0),
  notes text not null default '' check (length(notes) <= 4000),
  -- Ergebnis eines Verkaufstermins
  outcome text check (outcome in ('abgeschlossen', 'nicht_abgeschlossen', 'nicht_erschienen')),
  outcome_reason text check (outcome_reason is null or length(outcome_reason) <= 1000),
  -- Verlustgrund (bei „nicht abgeschlossen“) als Auswahl für die Auswertung
  outcome_category text check (outcome_category in ('preis', 'finanzierung', 'inzahlungnahme', 'fahrzeug', 'ueberlegen', 'partner', 'sonstiges')),
  outcome_at timestamptz,
  -- Kunde ist da (Empfang oder Verkäufer tippt)
  arrived_at timestamptz,
  arrived_by uuid references public.profiles (id) on delete set null,
  -- Verkäufer hat den Kunden übernommen (Wartezeit-Uhr läuft von arrived_at bis taken_at)
  taken_at timestamptz,
  -- Fahrzeug vorbereitet: Bremsen freigebremst und gewaschen
  prep_brakes boolean not null default false,
  prep_washed boolean not null default false,
  prepared_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Wann welche Push-Nachricht verschickt wurde (setzt nur der Server)
  created_push_at timestamptz,
  day_push_at timestamptz,
  hour_push_at timestamptz,
  prequal_push_at timestamptz,
  arrived_push_at timestamptz,
  prep_push_at timestamptz,
  wait_push_at timestamptz,
  -- Verkaufstermine: alle Ja/Nein-Fragen sind Pflicht
  constraint verkauf_pflichtfelder check (kind <> 'verkauf' or (
    prequalified is not null and partner_joins is not null and trade_in is not null and wanted_financing is not null)),
  constraint inzahlungnahme_finanziert check (trade_in is not true or trade_in_financed is not null),
  constraint monatsrate check (wanted_financing is not true or monthly_rate is not null),
  constraint ergebnis_nur_verkauf check (kind = 'verkauf' or outcome is null),
  constraint grund_pflicht check (outcome is distinct from 'nicht_abgeschlossen' or (
    length(trim(coalesce(outcome_reason, ''))) > 0 and outcome_category is not null))
);
create index appointments_starts_at on public.appointments (starts_at);
create index appointments_seller_starts on public.appointments (seller_id, starts_at);

create table public.appointment_reminders (
  id bigint generated always as identity primary key,
  appointment_id bigint not null references public.appointments (id) on delete cascade,
  remind_at timestamptz not null,
  note text not null check (length(trim(note)) between 1 and 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index appointment_reminders_due on public.appointment_reminders (remind_at) where sent_at is null;

-- Wer darf einen Termin dieser Art für diesen Verkäufer anlegen, ändern oder löschen?
create function public.can_edit_appointment(p_kind text, p_seller uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case my_role()
    when 'admin' then true
    when 'seller' then p_seller = auth.uid() and p_kind = 'verkauf'
    when 'dispo' then p_kind = 'auslieferung'
    else false
  end;
$$;
revoke execute on function public.can_edit_appointment(text, uuid) from public, anon;
grant execute on function public.can_edit_appointment(text, uuid) to authenticated;

create function public.can_see_all_appointments() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin', 'dispo', 'reception'), false);
$$;
revoke execute on function public.can_see_all_appointments() from public, anon;
grant execute on function public.can_see_all_appointments() to authenticated;

alter table public.appointments enable row level security;
alter table public.appointment_reminders enable row level security;

create policy "Eigene Termine oder alle für Admin, Dispo, Empfang" on public.appointments
  for select using ((seller_id = auth.uid() and public.is_active_user()) or public.can_see_all_appointments());
create policy "Termine anlegen" on public.appointments
  for insert with check (public.can_edit_appointment(kind, seller_id));
create policy "Termine ändern" on public.appointments
  for update using (public.can_edit_appointment(kind, seller_id)) with check (public.can_edit_appointment(kind, seller_id));
create policy "Termine löschen" on public.appointments
  for delete using (public.can_edit_appointment(kind, seller_id));

create policy "Erinnerungen sichtbarer Termine" on public.appointment_reminders
  for select using (exists (select 1 from public.appointments a where a.id = appointment_id));
create policy "Erinnerungen anlegen" on public.appointment_reminders
  for insert with check (exists (select 1 from public.appointments a where a.id = appointment_id and public.can_edit_appointment(a.kind, a.seller_id)));
create policy "Erinnerungen ändern" on public.appointment_reminders
  for update using (exists (select 1 from public.appointments a where a.id = appointment_id and public.can_edit_appointment(a.kind, a.seller_id)));
create policy "Erinnerungen löschen" on public.appointment_reminders
  for delete using (exists (select 1 from public.appointments a where a.id = appointment_id and public.can_edit_appointment(a.kind, a.seller_id)));

grant select, insert, update, delete on public.appointments, public.appointment_reminders to authenticated;

-- Offene Ergebnisse: Verkaufstermine von gestern oder früher (Berliner Zeit) ohne Ergebnis.
create function public.open_outcomes(p_user uuid default auth.uid()) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from appointments
  where seller_id = p_user and kind = 'verkauf' and outcome is null
    and (starts_at at time zone 'Europe/Berlin')::date < (now() at time zone 'Europe/Berlin')::date;
$$;
revoke execute on function public.open_outcomes(uuid) from public, anon;
grant execute on function public.open_outcomes(uuid) to authenticated;

create function public.appointments_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ok boolean;
begin
  if tg_op = 'INSERT' or new.seller_id is distinct from old.seller_id then
    select exists (select 1 from profiles where id = new.seller_id and status = 'active' and role::text in ('seller', 'admin')) into ok;
    if not ok then
      raise exception 'Termine gehören immer einem freigegebenen Verkäufer';
    end if;
  end if;
  new.stock_no := regexp_replace(new.stock_no, '^0+(?=\d)', '');
  new.customer_name := trim(new.customer_name);
  if new.trade_in is not true then
    new.trade_in_financed := null;
    new.trade_in_price := null;
  end if;
  if new.wanted_financing is not true then
    new.monthly_rate := null;
  end if;
  if new.outcome is distinct from 'nicht_abgeschlossen' then
    new.outcome_category := null;
  end if;
  new.prepared_at := case when new.prep_brakes and new.prep_washed
    then coalesce(case when tg_op = 'UPDATE' then old.prepared_at end, now()) else null end;
  if new.outcome is null then
    new.outcome_reason := null;
    new.outcome_at := null;
  elsif tg_op = 'INSERT' or new.outcome is distinct from old.outcome or new.outcome_reason is distinct from old.outcome_reason then
    new.outcome_at := now();
  end if;
  if new.outcome is distinct from 'nicht_abgeschlossen' and new.outcome_reason is not null and length(trim(new.outcome_reason)) = 0 then
    new.outcome_reason := null;
  end if;

  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.created_at := now();
      new.created_push_at := null;
      new.day_push_at := null;
      new.hour_push_at := null;
      new.prequal_push_at := null;
      new.arrived_push_at := null;
      new.prep_push_at := null;
      new.arrived_at := null;
      new.arrived_by := null;
      new.taken_at := null;
      new.wait_push_at := null;
      -- Pflicht: erst die Ergebnisse alter Termine eintragen.
      if new.kind = 'verkauf' and my_role() = 'seller' and open_outcomes(new.seller_id) > 0 then
        raise exception 'Bitte zuerst bei deinen vergangenen Terminen eintragen, wie sie ausgegangen sind' using errcode = 'P0A02';
      end if;
    end if;
  else
    new.updated_at := now();
    -- Nutzer dürfen die Push-Markierungen nicht verändern; nur calendar_claim_pushes setzt sie.
    if auth.uid() is not null and current_setting('app.calendar_server', true) is distinct from 'on' then
      new.created_by := old.created_by;
      new.created_at := old.created_at;
      new.created_push_at := old.created_push_at;
      new.day_push_at := old.day_push_at;
      new.hour_push_at := old.hour_push_at;
      new.prequal_push_at := old.prequal_push_at;
      new.arrived_push_at := old.arrived_push_at;
      new.prep_push_at := old.prep_push_at;
      -- „Kunde ist da“ nur über mark_arrived()
      new.arrived_at := old.arrived_at;
      new.arrived_by := old.arrived_by;
      new.taken_at := old.taken_at;
      new.wait_push_at := old.wait_push_at;
    end if;
    -- Neue Uhrzeit: Erinnerungen neu verschicken.
    if new.starts_at is distinct from old.starts_at then
      new.day_push_at := null;
      new.hour_push_at := null;
      new.prep_push_at := null;
    end if;
    -- Anderer Verkäufer: der neue bekommt eine Nachricht über den Termin.
    if new.seller_id is distinct from old.seller_id then
      new.created_push_at := null;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.appointments_before_write() from public, anon, authenticated;
create trigger appointments_before_write before insert or update on public.appointments
  for each row execute function public.appointments_before_write();

create function public.appointment_reminders_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.sent_at := null;
    end if;
    new.created_at := now();
  elsif auth.uid() is not null and current_setting('app.calendar_server', true) is distinct from 'on' then
    new.created_by := old.created_by;
    new.sent_at := case when new.remind_at is distinct from old.remind_at then null else old.sent_at end;
  end if;
  new.note := trim(new.note);
  return new;
end;
$$;
revoke execute on function public.appointment_reminders_before_write() from public, anon, authenticated;
create trigger appointment_reminders_before_write before insert or update on public.appointment_reminders
  for each row execute function public.appointment_reminders_before_write();

-- Namen und Rollen der freigegebenen Nutzer für den Kalender (Verkäufer-Auswahl, „eingetragen von“).
create function public.calendar_people()
returns table (id uuid, full_name text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.role::text from profiles p
  where is_active_user() and p.status = 'active'
  order by p.full_name;
$$;
revoke execute on function public.calendar_people() from public, anon;
grant execute on function public.calendar_people() to authenticated;

-- ---------- Push-Erinnerungen ----------

-- „Mo 07.12. 10:30“ in Berliner Zeit
create function public.calendar_when(p_ts timestamptz) returns text
language sql immutable set search_path = public as $$
  select (array['So','Mo','Di','Mi','Do','Fr','Sa'])[extract(dow from p_ts at time zone 'Europe/Berlin')::int + 1]
    || ' ' || to_char(p_ts at time zone 'Europe/Berlin', 'DD.MM. HH24:MI');
$$;

create function public.calendar_what(a public.appointments) returns text
language sql immutable set search_path = public as $$
  select a.customer_name || ' · #' || a.stock_no || coalesce(' ' || nullif(a.vehicle_label, ''), '');
$$;

-- Einmal am Tag je Verkäufer (Ergebnis-Erinnerung am Abend).
create table public.calendar_daily_push (
  seller_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  kind text not null,
  primary key (seller_id, day, kind)
);
alter table public.calendar_daily_push enable row level security;

-- Nur für die Edge Function calendar-remind: fällige Nachrichten holen und als verschickt markieren.
-- Jede Nachricht wird genau einmal geliefert (auch bei gleichzeitigen Aufrufen).
create function public.calendar_claim_pushes(p_now timestamptz default now())
returns table (user_id uuid, title text, body text, url text, tag text)
language plpgsql security definer set search_path = public as $$
declare
  s calendar_settings;
  loc timestamp := p_now at time zone 'Europe/Berlin';
  today date := (p_now at time zone 'Europe/Berlin')::date;
  hr int := extract(hour from p_now at time zone 'Europe/Berlin')::int;
  slot int;
  slot_ts timestamptz;
begin
  -- Markierung für die Trigger: hier darf der Server die Push-Spalten setzen.
  perform set_config('app.calendar_server', 'on', true);
  select * into s from calendar_settings limit 1;
  if s.id is null then
    s.prequal_hours := '{9,14}'; s.day_before_hour := 17; s.evening_hour := 18;
  end if;

  -- 1. Termin von jemand anderem eingetragen (z. B. Auslieferung von der Dispo)
  return query
    with c as (
      update appointments a set created_push_at = p_now
      where a.created_push_at is null and a.created_by is distinct from a.seller_id and a.starts_at > p_now
      returning a.*
    )
    select c.seller_id,
      case c.kind when 'auslieferung' then 'Neue Auslieferung 🚚' else 'Neuer Termin 📅' end,
      calendar_when(c.starts_at) || ': ' || calendar_what(c),
      '/kalender/' || c.id, 'termin-neu-' || c.id
    from c;

  -- 2. Am Vortag ab 17 Uhr (nur für Termine, die vor 17 Uhr schon eingetragen waren)
  if hr >= s.day_before_hour and hr < 22 then
    return query
      with c as (
        update appointments a set day_push_at = p_now
        where a.day_push_at is null
          and (a.starts_at at time zone 'Europe/Berlin')::date = today + 1
          and a.created_at < (today + make_interval(hours => s.day_before_hour)) at time zone 'Europe/Berlin'
          and (a.kind <> 'verkauf' or a.outcome is null)
        returning a.*
      )
      select c.seller_id,
        case c.kind when 'auslieferung' then 'Morgen: Auslieferung 🚚' else 'Morgen: Verkaufstermin 📅' end,
        to_char(c.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr: ' || calendar_what(c)
          || case when c.kind = 'verkauf' and c.prequalified = false then ' – noch nicht vorqualifiziert!' else '' end,
        '/kalender/' || c.id, 'termin-vortag-' || c.id
      from c;
  end if;

  -- 3. Eine Stunde vorher (nur Termine, die mehr als eine Stunde vorher eingetragen wurden)
  return query
    with c as (
      update appointments a set hour_push_at = p_now
      where a.hour_push_at is null and a.starts_at > p_now and a.starts_at <= p_now + interval '1 hour'
        and a.created_at < a.starts_at - interval '1 hour'
      returning a.*
    )
    select c.seller_id,
      case c.kind when 'auslieferung' then 'Gleich: Auslieferung 🚚' else 'Gleich: Verkaufstermin 📅' end,
      to_char(c.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr: ' || calendar_what(c),
      '/kalender/' || c.id, 'termin-gleich-' || c.id
    from c;

  -- 4. Nicht vorqualifiziert: zu jeder eingestellten Stunde (9 und 14 Uhr), nicht sonntags, bis vorqualifiziert
  select max(h) into slot from unnest(s.prequal_hours) h where h = hr;
  if slot is not null and extract(dow from loc) <> 0 then
    slot_ts := (today + make_interval(hours => slot)) at time zone 'Europe/Berlin';
    return query
      with c as (
        update appointments a set prequal_push_at = p_now
        where a.kind = 'verkauf' and a.prequalified = false and a.starts_at > p_now and a.outcome is null
          and (a.prequal_push_at is null or a.prequal_push_at < slot_ts)
        returning a.*
      )
      select c.seller_id, 'Noch nicht vorqualifiziert ⚠️',
        calendar_when(c.starts_at) || ': ' || calendar_what(c) || '. Bitte vorqualifizieren und im Termin abhaken.',
        '/kalender/' || c.id, 'termin-vq-' || c.id
      from c;
  end if;

  -- 4b. Kunde ist da: sofort an den Verkäufer
  return query
    with c as (
      update appointments a set arrived_push_at = p_now
      where a.arrived_at is not null and a.arrived_push_at is null and a.arrived_at > p_now - interval '2 hours'
      returning a.*
    )
    select c.seller_id, '🔔 Kunde ist da!',
      c.customer_name || ' wartet am Empfang · #' || c.stock_no || coalesce(' ' || nullif(c.vehicle_label, ''), ''),
      '/kalender/' || c.id, 'da-' || c.id
    from c;

  -- 4c. Fahrzeug noch nicht vorbereitet: 2 Stunden vorher
  return query
    with c as (
      update appointments a set prep_push_at = p_now
      where a.prep_push_at is null and a.prepared_at is null and a.outcome is null and a.arrived_at is null
        and a.starts_at > p_now and a.starts_at <= p_now + interval '2 hours'
      returning a.*
    )
    select c.seller_id, '🧽 Fahrzeug vorbereiten',
      to_char(c.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr: ' || calendar_what(c)
        || '. Bremsen freibremsen, waschen und im Termin abhaken.',
      '/kalender/' || c.id, 'vorbereiten-' || c.id
    from c;

  -- 4d. Wartezeit: Kunde ist seit 10 Minuten da und niemand hat übernommen -> an alle Admins
  return query
    with c as (
      update appointments a set wait_push_at = p_now
      where a.arrived_at is not null and a.taken_at is null and a.outcome is null and a.wait_push_at is null
        and a.arrived_at <= p_now - interval '10 minutes' and a.arrived_at > p_now - interval '3 hours'
      returning a.*
    )
    select adm.id, '⏱️ Kunde wartet seit ' || floor(extract(epoch from p_now - c.arrived_at) / 60)::int || ' Min.',
      c.customer_name || ' (' || to_char(c.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr) wartet auf '
        || coalesce(sp.full_name, 'den Verkäufer') || '.',
      '/kalender/' || c.id, 'warten-' || c.id
    from c
    left join profiles sp on sp.id = c.seller_id
    join profiles adm on adm.role = 'admin' and adm.status = 'active';

  -- 5. Eigene Erinnerungen im Termin (höchstens 6 Stunden verspätet, sonst verfallen sie)
  return query
    with r as (
      update appointment_reminders r set sent_at = p_now
      where r.sent_at is null and r.remind_at <= p_now and r.remind_at > p_now - interval '6 hours'
      returning r.*
    )
    select a.seller_id, '⏰ ' || r.note, calendar_when(a.starts_at) || ': ' || calendar_what(a),
      '/kalender/' || a.id, 'erinnerung-' || r.id
    from r join appointments a on a.id = r.appointment_id;

  -- 5b. Leerer Kalender: um 10 Uhr (nicht sonntags), wenn ein Verkäufer für morgen und übermorgen keinen Verkaufstermin hat
  if hr = 10 and extract(dow from loc) <> 0 then
    return query
      with leer as (
        select p.id from profiles p
        where p.role = 'seller' and p.status = 'active'
          and not exists (
            select 1 from appointments a
            where a.seller_id = p.id and a.kind = 'verkauf'
              and (a.starts_at at time zone 'Europe/Berlin')::date between today + 1 and today + 2
          )
      ), ins as (
        insert into calendar_daily_push (seller_id, day, kind)
        select l.id, today, 'leer' from leer l
        on conflict do nothing
        returning seller_id
      )
      select ins.seller_id, '📅 Dein Kalender ist leer',
        'Für morgen und übermorgen hast du noch keinen Verkaufstermin. Zeit, Kunden anzurufen!',
        '/kalender/neu?art=verkauf', 'leer-' || today
      from ins;
  end if;

  -- 6. Abends: Ergebnis der heutigen (und älteren) Verkaufstermine eintragen
  if hr = s.evening_hour then
    return query
      with op as (
        select a.seller_id, count(*)::int as n from appointments a
        where a.kind = 'verkauf' and a.outcome is null and a.starts_at <= p_now
        group by a.seller_id
      ), ins as (
        insert into calendar_daily_push (seller_id, day, kind)
        select o.seller_id, today, 'ergebnis' from op o
        on conflict do nothing
        returning seller_id
      )
      select ins.seller_id, 'Termine abschließen 📝',
        case when o.n = 1 then '1 Termin wartet auf dein Ergebnis' else o.n || ' Termine warten auf dein Ergebnis' end
          || ': abgeschlossen, nicht abgeschlossen (mit Grund) oder Kunde nicht gekommen.',
        '/kalender?offen=1', 'ergebnis-' || today
      from ins join op o on o.seller_id = ins.seller_id;
  end if;
  perform set_config('app.calendar_server', 'off', true);
end;
$$;
revoke execute on function public.calendar_claim_pushes(timestamptz) from public, anon, authenticated;
grant execute on function public.calendar_claim_pushes(timestamptz) to service_role;

-- Zeitplan: jede Minute die Edge Function calendar-remind anstoßen.
create function public.calendar_remind_trigger() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url := 'https://utivqklwuotsnhunassd.supabase.co/functions/v1/calendar-remind',
    body := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
exception when others then
  null; -- darf nie etwas anderes blockieren
end;
$$;
revoke all on function public.calendar_remind_trigger() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('calendar-remind', '* * * * *', 'select public.calendar_remind_trigger()');
  end if;
end;
$$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.appointments, public.appointment_reminders;
  end if;
end $$;

-- ---------- Kunde ist da ----------
-- Empfang, Dispo, Admin und der eigene Verkäufer dürfen „Kunde ist da“ setzen oder zurücknehmen.
create function public.mark_arrived(p_id bigint, p_arrived boolean default true) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a appointments;
begin
  select * into a from appointments where id = p_id;
  if a.id is null or not (can_see_all_appointments() or (a.seller_id = auth.uid() and is_active_user())) then
    raise exception 'Termin nicht gefunden' using errcode = '42501';
  end if;
  perform set_config('app.calendar_server', 'on', true);
  update appointments set
    arrived_at = case when p_arrived then coalesce(arrived_at, now()) else null end,
    arrived_by = case when p_arrived then coalesce(arrived_by, auth.uid()) else null end,
    arrived_push_at = case when p_arrived then arrived_push_at else null end
  where id = p_id
  returning arrived_at into a.arrived_at;
  perform set_config('app.calendar_server', 'off', true);
  return a.arrived_at;
end;
$$;
revoke execute on function public.mark_arrived(bigint, boolean) from public, anon;
grant execute on function public.mark_arrived(bigint, boolean) to authenticated;

-- Push sofort anstoßen (nicht erst beim nächsten Minuten-Takt): Kunde ist da, neuer Termin von jemand anderem.
create function public.appointments_push_now() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.created_by is distinct from new.seller_id)
     or (tg_op = 'UPDATE' and new.arrived_at is not null and old.arrived_at is null) then
    perform calendar_remind_trigger();
  end if;
  return null;
end;
$$;
revoke execute on function public.appointments_push_now() from public, anon, authenticated;
create trigger appointments_push_now after insert or update of arrived_at on public.appointments
  for each row execute function public.appointments_push_now();

-- ---------- Nachfassen ----------
-- Nicht abgeschlossen oder nicht gekommen: automatisch Erinnerung zwei Tage später um 10 Uhr (Sonntag -> Montag).
create function public.appointments_follow_up() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d date;
begin
  if new.outcome in ('nicht_abgeschlossen', 'nicht_erschienen') and old.outcome is null then
    d := (now() at time zone 'Europe/Berlin')::date + 2;
    if extract(dow from d) = 0 then d := d + 1; end if;
    insert into appointment_reminders (appointment_id, remind_at, note)
    values (new.id, (d + time '10:00') at time zone 'Europe/Berlin',
      case new.outcome when 'nicht_erschienen' then 'Nachfassen: Kunde nicht gekommen, neuen Termin vereinbaren'
        else 'Nachfassen: Kunde anrufen' end);
  end if;
  return null;
end;
$$;
revoke execute on function public.appointments_follow_up() from public, anon, authenticated;
create trigger appointments_follow_up after update of outcome on public.appointments
  for each row execute function public.appointments_follow_up();

-- ---------- Doppelbuchung ----------
-- Warnt vor Terminen desselben Verkäufers (±60 Min.) und demselben Fahrzeug (±90 Min., auch bei Kollegen).
-- Kundennamen nur bei eigenen Terminen bzw. für Admin, Dispo, Empfang.
create function public.appointment_conflicts(p_seller uuid, p_stock text, p_start timestamptz, p_exclude bigint default null)
returns table (conflict text, starts_at timestamptz, seller_name text, customer_name text)
language sql stable security definer set search_path = public as $$
  select case when a.seller_id = p_seller and abs(extract(epoch from a.starts_at - p_start)) < 3600 then 'verkaeufer' else 'fahrzeug' end,
    a.starts_at, p.full_name,
    case when can_see_all_appointments() or a.seller_id = auth.uid() then a.customer_name end
  from appointments a join profiles p on p.id = a.seller_id
  where is_active_user() and a.id is distinct from p_exclude and a.outcome is null
    and (
      (a.seller_id = p_seller and abs(extract(epoch from a.starts_at - p_start)) < 3600)
      or (a.stock_no = regexp_replace(p_stock, '^#?\s*0*(?=\d)', '') and abs(extract(epoch from a.starts_at - p_start)) < 5400)
    )
  order by a.starts_at;
$$;
revoke execute on function public.appointment_conflicts(uuid, text, timestamptz, bigint) from public, anon;
grant execute on function public.appointment_conflicts(uuid, text, timestamptz, bigint) to authenticated;

-- ---------- Fahrzeug vorbereitet ----------
-- Der Verkäufer hakt ab, auch bei Auslieferungen, die die Dispo für ihn eingetragen hat (die er sonst nicht ändern darf).
create function public.set_prep(p_id bigint, p_brakes boolean, p_washed boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a appointments;
begin
  select * into a from appointments where id = p_id;
  if a.id is null or not ((a.seller_id = auth.uid() and is_active_user()) or can_edit_appointment(a.kind, a.seller_id)) then
    raise exception 'Termin nicht gefunden' using errcode = '42501';
  end if;
  update appointments set prep_brakes = p_brakes, prep_washed = p_washed where id = p_id
  returning prepared_at into a.prepared_at;
  return a.prepared_at;
end;
$$;
revoke execute on function public.set_prep(bigint, boolean, boolean) from public, anon;
grant execute on function public.set_prep(bigint, boolean, boolean) to authenticated;

-- ---------- Kunde übernommen (Wartezeit-Uhr) ----------
create function public.mark_taken(p_id bigint) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a appointments;
begin
  select * into a from appointments where id = p_id;
  if a.id is null or not (can_see_all_appointments() or (a.seller_id = auth.uid() and is_active_user())) then
    raise exception 'Termin nicht gefunden' using errcode = '42501';
  end if;
  perform set_config('app.calendar_server', 'on', true);
  update appointments set taken_at = coalesce(taken_at, now()), arrived_at = coalesce(arrived_at, now()),
    arrived_by = coalesce(arrived_by, auth.uid())
  where id = p_id returning taken_at into a.taken_at;
  perform set_config('app.calendar_server', 'off', true);
  return a.taken_at;
end;
$$;
revoke execute on function public.mark_taken(bigint) from public, anon;
grant execute on function public.mark_taken(bigint) to authenticated;

-- ---------- Büro-Anzeige: heute im Haus ----------
-- Nur Zahlen und der letzte Abschluss (Verkäufer + Fahrzeug, kein Kundenname auf dem Bildschirm).
create function public.calendar_today()
returns table (total int, arrived int, won int, last_win_at timestamptz, last_win_seller text, last_win_vehicle text)
language sql stable security definer set search_path = public as $$
  with t as (
    select * from appointments
    where is_active_user() and kind = 'verkauf'
      and (starts_at at time zone 'Europe/Berlin')::date = (now() at time zone 'Europe/Berlin')::date
  ), w as (
    select a.outcome_at, p.full_name, coalesce(nullif(a.vehicle_label, ''), '#' || a.stock_no) as vehicle
    from t a join profiles p on p.id = a.seller_id
    where a.outcome = 'abgeschlossen' order by a.outcome_at desc limit 1
  )
  select (select count(*)::int from t), (select count(*)::int from t where arrived_at is not null),
    (select count(*)::int from t where outcome = 'abgeschlossen'),
    (select outcome_at from w), (select full_name from w), (select vehicle from w)
  where is_active_user();
$$;
revoke execute on function public.calendar_today() from public, anon;
grant execute on function public.calendar_today() to authenticated;
