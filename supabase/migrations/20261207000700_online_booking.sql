-- Online-Buchung von Auslieferungen (Dennis 07.12.2026, ersetzt Microsoft Bookings):
-- Die Dispo erstellt für den Kunden einen Link zum Verkäufer (/termin?e=<schlüssel>), optional mit Bestandsnummer.
-- Der Kunde kann frühestens 5 Stunden nach Erstellen des Links buchen (auch am selben Tag), jeder Link einmal.
-- Nur Auslieferungen blockieren sich gegenseitig (nie zwei zur gleichen Zeit), Verkaufstermine zählen nicht.
-- Bei einer Buchung bekommen Dispo und Bereitstellung eine Nachricht; beim Verkäufer steht sie im Kalender.
-- Kunden sehen nur: Verkäufer, freie Zeiten, Marke + Modell (nie Kundendaten, nie andere Termine).

-- ---------- Einstellungen ----------
alter table public.calendar_settings
  add column book_from time not null default '09:00',
  add column book_to time not null default '18:00',
  add column book_saturday boolean not null default true,
  add column book_sat_to time not null default '14:00',
  add column book_minutes int not null default 60 check (book_minutes between 15 and 240),
  add column book_days_ahead int not null default 21 check (book_days_ahead between 1 and 90),
  add column book_lead_hours int not null default 5 check (book_lead_hours between 0 and 72);

-- ---------- Termine ----------
alter table public.appointments
  add column booked_online boolean not null default false,
  add column customer_email text check (customer_email is null or (length(customer_email) <= 200 and customer_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  add column online_push_at timestamptz;
-- Online gebuchte Auslieferungen dürfen (noch) ohne Bestandsnummer sein; die Dispo trägt sie nach.
alter table public.appointments drop constraint bestandsnummer_pflicht;
alter table public.appointments add constraint bestandsnummer_pflicht check (walk_in or booked_online or kind = 'ankauf' or stock_no is not null);

-- Die neuen Spalten setzt nur der Server.
create function public.appointments_guard_online() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and current_setting('app.calendar_server', true) is distinct from 'on' then
    if tg_op = 'INSERT' then
      new.booked_online := false;
      new.online_push_at := null;
    else
      new.booked_online := old.booked_online;
      new.online_push_at := old.online_push_at;
    end if;
  end if;
  new.customer_email := nullif(lower(trim(coalesce(new.customer_email, ''))), '');
  return new;
end;
$$;
revoke execute on function public.appointments_guard_online() from public, anon, authenticated;
create trigger appointments_guard_online before insert or update on public.appointments
  for each row execute function public.appointments_guard_online();

-- ---------- Einladungen (ein Link je Kunde) ----------
create table public.booking_invites (
  id bigint generated always as identity primary key,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  seller_id uuid not null references public.profiles (id) on delete cascade,
  stock_no text check (stock_no is null or stock_no ~ '^[0-9]{1,6}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  appointment_id bigint references public.appointments (id) on delete set null,
  booked_at timestamptz
);
alter table public.booking_invites enable row level security;
-- Kein direkter Zugriff; nur über die Funktionen unten.

-- Dispo/Admin: Link für einen Kunden erstellen (Verkäufer + optional Bestandsnummer).
create function public.booking_invite_create(p_seller uuid, p_stock text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_token text;
  v_stock text := nullif(regexp_replace(regexp_replace(coalesce(p_stock, ''), '\D', '', 'g'), '^0+(?=\d)', ''), '');
begin
  if not (is_active_user() and my_role() in ('admin', 'dispo')) then
    raise exception 'Nur Admin und Dispo' using errcode = '42501';
  end if;
  if not exists (select 1 from profiles where id = p_seller and status = 'active' and role::text in ('seller', 'admin')) then
    raise exception 'Unbekannter Verkäufer' using errcode = '22023';
  end if;
  if v_stock is not null and length(v_stock) > 6 then
    raise exception 'Bestandsnummer zu lang' using errcode = '22023';
  end if;
  insert into booking_invites (seller_id, stock_no, created_by) values (p_seller, v_stock, auth.uid()) returning token into v_token;
  return v_token;
end;
$$;
revoke execute on function public.booking_invite_create(uuid, text) from public, anon;
grant execute on function public.booking_invite_create(uuid, text) to authenticated;

-- Dispo/Admin: zuletzt erstellte Links mit Stand (offen / gebucht).
create function public.booking_invites_recent()
returns table (id bigint, token text, seller_id uuid, seller_name text, stock_no text, created_at timestamptz,
  booked_at timestamptz, starts_at timestamptz, customer_name text)
language sql stable security definer set search_path = public as $$
  select i.id, i.token, i.seller_id, sp.full_name, i.stock_no, i.created_at, i.booked_at, a.starts_at, a.customer_name
  from booking_invites i
  left join profiles sp on sp.id = i.seller_id
  left join appointments a on a.id = i.appointment_id
  where is_active_user() and my_role() in ('admin', 'dispo')
    and i.created_at > now() - interval '30 days'
  order by i.created_at desc
  limit 40;
$$;
revoke execute on function public.booking_invites_recent() from public, anon;
grant execute on function public.booking_invites_recent() to authenticated;

-- ---------- Freie Zeiten ----------
-- Alle buchbaren Startzeiten (deutsche Zeit) ab p_earliest bis book_days_ahead. Belegt ist eine Zeit nur, wenn sich
-- eine andere Auslieferung (egal welcher Verkäufer, Annahme: so lang wie book_minutes) überschneidet.
create function public.booking_free_slots(p_earliest timestamptz, p_now timestamptz default now())
returns setof timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  s calendar_settings;
  d date;
  t time;
  ends time;
  ts timestamptz;
  dur interval;
  first_ts timestamptz := greatest(p_earliest, p_now);
  today date := (p_now at time zone 'Europe/Berlin')::date;
begin
  select * into s from calendar_settings limit 1;
  dur := make_interval(mins => s.book_minutes);
  for d in select generate_series(today, today + s.book_days_ahead, interval '1 day')::date loop
    continue when extract(dow from d) = 0;
    continue when extract(dow from d) = 6 and not s.book_saturday;
    ends := case when extract(dow from d) = 6 then s.book_sat_to else s.book_to end;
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

-- Marke + Modell zur Bestandsnummer (Asana), für die Kundenseite.
create function public.booking_vehicle(p_stock text) returns text
language sql stable security definer set search_path = public as $$
  select welcome_vehicle_label(d.name)
  from asana_current() d
  where p_stock ~ '^[0-9]{1,6}$'
    and d.name ~ ('#\s*0*' || p_stock || '(\D|$)')
    and d.section not ilike '%storno%'
  order by d.completed, d.created_at desc
  limit 1;
$$;
revoke execute on function public.booking_vehicle(text) from public, anon, authenticated;

-- Für die Kundenseite: Verkäufer, Fahrzeug, freie Zeiten; bei schon genutztem Link der gebuchte Termin.
create function public.booking_info(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  i booking_invites;
  p profiles;
  s calendar_settings;
  a appointments;
begin
  select * into i from booking_invites where token = p_token and created_at > now() - interval '30 days';
  select * into p from profiles where id = i.seller_id and status = 'active';
  if i.id is null or p.id is null then
    raise exception 'Unbekannter Link' using errcode = '42501';
  end if;
  select * into s from calendar_settings limit 1;
  if i.appointment_id is not null then
    select * into a from appointments where id = i.appointment_id;
  end if;
  return jsonb_build_object(
    'seller_id', p.id,
    'seller_name', p.full_name,
    'vehicle', case when i.stock_no is not null then booking_vehicle(i.stock_no) end,
    'minutes', s.book_minutes,
    'booked', case when a.id is not null then a.starts_at end,
    'slots', case when i.booked_at is not null then '[]'::jsonb else coalesce((
      select jsonb_agg(x order by x) from booking_free_slots(i.created_at + make_interval(hours => s.book_lead_hours)) x), '[]'::jsonb) end
  );
end;
$$;
revoke execute on function public.booking_info(text) from public;
grant execute on function public.booking_info(text) to anon, authenticated;

-- Termin buchen: jeder Link einmal, nur freie Zeiten aus booking_free_slots.
create function public.book_delivery(p_token text, p_starts_at timestamptz, p_name text, p_phone text,
  p_email text default null, p_vehicle text default null, p_message text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  i booking_invites;
  p profiles;
  s calendar_settings;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  v_label text;
  v_id bigint;
  v_notes text;
begin
  -- Eine Sperre für alle Buchungen, damit nie zwei Auslieferungen dieselbe Zeit bekommen.
  perform pg_advisory_xact_lock(hashtext('online-booking'));
  select * into i from booking_invites where token = p_token and created_at > now() - interval '30 days' for update;
  select * into p from profiles where id = i.seller_id and status = 'active';
  if i.id is null or p.id is null then
    raise exception 'Unbekannter Link' using errcode = '42501';
  end if;
  if i.booked_at is not null then
    raise exception 'Über diesen Link wurde schon ein Termin gebucht. Für Änderungen rufen Sie uns bitte an.' using errcode = 'P0B03';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 or length(trim(p_name)) > 120 then
    raise exception 'Bitte Ihren Namen angeben' using errcode = '22023';
  end if;
  if length(v_phone) < 6 or length(v_phone) > 20 then
    raise exception 'Bitte eine gültige Telefonnummer angeben' using errcode = '22023';
  end if;
  if p_email is not null and trim(p_email) <> '' and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Bitte eine gültige E-Mail-Adresse angeben' using errcode = '22023';
  end if;
  select * into s from calendar_settings limit 1;
  if not exists (select 1 from booking_free_slots(i.created_at + make_interval(hours => s.book_lead_hours)) x where x = p_starts_at) then
    raise exception 'Diese Zeit ist leider nicht mehr frei. Bitte eine andere wählen.' using errcode = 'P0B01';
  end if;
  v_label := case when i.stock_no is not null then booking_vehicle(i.stock_no) end;
  v_notes := '🌐 Online gebucht'
    || case when i.stock_no is null and nullif(trim(coalesce(p_vehicle, '')), '') is not null then E'\nFahrzeug laut Kunde: ' || left(trim(p_vehicle), 200) else '' end
    || case when nullif(trim(coalesce(p_message, '')), '') is not null then E'\nNachricht: ' || left(trim(p_message), 1000) else '' end;
  perform set_config('app.calendar_server', 'on', true);
  -- created_push_at gesetzt: der Verkäufer bekommt keine „Neuer Termin“-Nachricht (Dennis), Dispo + Bereitstellung schon.
  insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, vehicle_label, customer_phone, customer_email,
    notes, booked_online, created_push_at)
  values ('auslieferung', p.id, p_starts_at, left(trim(p_name), 120), i.stock_no, v_label, left(trim(p_phone), 40),
          nullif(trim(coalesce(p_email, '')), ''), v_notes, true, now())
  returning id into v_id;
  update booking_invites set appointment_id = v_id, booked_at = now() where id = i.id;
  perform set_config('app.calendar_server', 'off', true);
  return jsonb_build_object('id', v_id, 'starts_at', p_starts_at, 'seller_name', p.full_name, 'vehicle', v_label);
end;
$$;
revoke execute on function public.book_delivery(text, timestamptz, text, text, text, text, text) from public;
grant execute on function public.book_delivery(text, timestamptz, text, text, text, text, text) to anon, authenticated;

-- ---------- Bereitstellung sieht alle Auslieferungen automatisch ----------
create or replace function public.prep_tasks()
returns table (id bigint, kind text, starts_at timestamptz, stock_no text, vehicle_label text, seller_name text,
  helper_id uuid, helper_name text, prep_brakes boolean, prep_washed boolean, prepared_at timestamptz, arrived_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, a.kind, a.starts_at, a.stock_no, a.vehicle_label, sp.full_name, a.prep_by, hp.full_name,
    a.prep_brakes, a.prep_washed, a.prepared_at, a.arrived_at
  from appointments a
  left join profiles sp on sp.id = a.seller_id
  left join profiles hp on hp.id = a.prep_by
  where (a.prep_by is not null or a.kind = 'auslieferung') and is_active_user()
    and (a.prep_by = auth.uid() or a.kind = 'auslieferung' or my_role() in ('admin', 'dispo'))
    and my_role() in ('prep', 'admin', 'dispo')
    and a.outcome is null
    and (a.starts_at at time zone 'Europe/Berlin')::date >= (now() at time zone 'Europe/Berlin')::date - case when a.prepared_at is null then 1 else 0 end
    and a.starts_at < now() + interval '14 days'
  order by a.starts_at
  limit 300;
$$;

create or replace function public.set_prep(p_id bigint, p_brakes boolean, p_washed boolean) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a appointments;
begin
  select * into a from appointments where id = p_id;
  if a.id is null or not (
       (a.seller_id = auth.uid() and is_active_user())
    or (a.prep_by is not null and a.prep_by = auth.uid() and is_active_user())
    or (a.kind = 'auslieferung' and my_role() = 'prep' and is_active_user())
    or can_edit_appointment(a.kind, a.seller_id)) then
    raise exception 'Termin nicht gefunden' using errcode = '42501';
  end if;
  update appointments set prep_brakes = p_brakes, prep_washed = p_washed where id = p_id
  returning prepared_at into a.prepared_at;
  return a.prepared_at;
end;
$$;

-- ---------- Push: online gebucht ----------
create or replace function public.calendar_claim_pushes(p_now timestamptz default now())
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
      case c.kind when 'auslieferung' then 'Neue Auslieferung 🚚' when 'ankauf' then 'Neuer Ankaufstermin 🔑' else 'Neuer Termin 📅' end,
      calendar_when(c.starts_at) || ': ' || calendar_what(c),
      '/kalender/' || c.id, 'termin-neu-' || c.id
    from c;

  -- 1b. Online gebuchte Auslieferung (Dennis 07.12.): Dispo bekommt Kunde + Zeit, die Bereitstellung nur Zeit +
  -- Fahrzeug (keine Kundendaten). Der Verkäufer bekommt keine Nachricht, der Termin steht einfach in seinem Kalender.
  return query
    with c as (
      update appointments a set online_push_at = p_now
      where a.booked_online and a.online_push_at is null
      returning a.*
    )
    select p.id,
      case when p.role::text = 'prep' then '🧽 Neue Auslieferung vorbereiten' else '🌐 Auslieferung online gebucht' end,
      calendar_when(c.starts_at) || ': '
        || case when p.role::text = 'prep' then '' else c.customer_name || ' · ' end
        || coalesce('#' || c.stock_no, 'Bestandsnr. fehlt') || coalesce(' ' || nullif(c.vehicle_label, ''), '')
        || ' · ' || coalesce(sp.full_name, 'Verkäufer'),
      case when p.role::text = 'prep' then '/bereitstellen' else '/kalender/' || c.id end,
      'termin-online-' || c.id
    from c
    join profiles p on p.status = 'active' and p.role::text in ('dispo', 'prep')
    left join profiles sp on sp.id = c.seller_id;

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
        case c.kind when 'auslieferung' then 'Morgen: Auslieferung 🚚' when 'ankauf' then 'Morgen: Ankaufstermin 🔑' else 'Morgen: Verkaufstermin 📅' end,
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
      case c.kind when 'auslieferung' then 'Gleich: Auslieferung 🚚' when 'ankauf' then 'Gleich: Ankaufstermin 🔑' else 'Gleich: Verkaufstermin 📅' end,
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
    select c.seller_id,
      case when c.walk_in then '🚶 Laufkunde am Empfang!' else '🔔 Kunde ist da!' end,
      case when c.walk_in then c.customer_name || ' wartet am Empfang'
          || coalesce(' · Interesse: ' || nullif(trim(c.notes), ''), '') || '. Kommt zu dir als nächster freier Verkäufer.'
        else c.customer_name || ' wartet am Empfang' || coalesce(' · #' || c.stock_no, '') || coalesce(' ' || nullif(c.vehicle_label, ''), '')
          || coalesce(' · bringt ' || c.offer_vehicle, '')
          || coalesce(' · Preisvorstellung ' || replace(to_char(round(c.offer_price), 'FM999,999,990'), ',', '.') || ' €', '') end,
      '/kalender/' || c.id, 'da-' || c.id
    from c;

  -- 4h. Empfang pingt nochmal an: Kunde wartet immer noch
  return query
    with c as (
      update appointments a set nudge_push_at = p_now
      where a.nudge_at is not null and (a.nudge_push_at is null or a.nudge_push_at < a.nudge_at)
        and a.taken_at is null and a.outcome is null and a.nudge_at > p_now - interval '30 minutes'
      returning a.*
    )
    select c.seller_id, '🔔 Dein Kunde wartet noch!',
      c.customer_name || ' wartet seit ' || floor(extract(epoch from p_now - c.arrived_at) / 60)::int || ' Min. am Empfang. Bitte jetzt kommen.',
      '/kalender/' || c.id, 'nochmal-' || c.id || '-' || floor(extract(epoch from c.nudge_at))::bigint
    from c;

  -- 4c. Fahrzeug noch nicht vorbereitet: 2 Stunden vorher
  return query
    with c as (
      update appointments a set prep_push_at = p_now
      where a.prep_push_at is null and a.prepared_at is null and a.outcome is null and a.arrived_at is null and a.kind <> 'ankauf'
        and a.starts_at > p_now and a.starts_at <= p_now + interval '2 hours'
      returning a.*
    )
    select c.seller_id, '🧽 Fahrzeug vorbereiten',
      to_char(c.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr: ' || calendar_what(c)
        || case when c.prep_by is null then '. Bremsen freibremsen, waschen und im Termin abhaken.'
           else '. Delegiert an ' || coalesce((select p.full_name from profiles p where p.id = c.prep_by), 'die Bereitstellung') || ', noch nicht erledigt.' end,
      '/kalender/' || c.id, 'vorbereiten-' || c.id
    from c
    union all
    select c.prep_by, '🧽 Fahrzeug bereitstellen',
      to_char(c.starts_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr: ' || calendar_prep_what(c)
        || '. Bremsen freibremsen, waschen und in der App abhaken.',
      '/bereitstellen', 'bereitstellen-' || c.id
    from c where c.prep_by is not null;

  -- 4e. Bereitstellen delegiert: sofort an den Azubi (nur Fahrzeug und Zeit, keine Kundendaten)
  return query
    with c as (
      update appointments a set prep_assign_push_at = p_now
      where a.prep_by is not null and a.prep_assign_push_at is null and a.prepared_at is null and a.outcome is null
        and a.starts_at > p_now - interval '1 hour'
      returning a.*
    )
    select c.prep_by, '🧽 Neuer Auftrag: Fahrzeug bereitstellen',
      calendar_when(c.starts_at) || ': ' || calendar_prep_what(c) || ' für ' || coalesce(sp.full_name, 'den Verkäufer')
        || '. Bremsen freibremsen und waschen.',
      '/bereitstellen', 'bereitstellen-neu-' || c.id
    from c left join profiles sp on sp.id = c.seller_id;

  -- 4f. Fahrzeug ist bereit (von jemand anderem abgehakt, z. B. dem Azubi): an den Verkäufer
  return query
    with c as (
      update appointments a set prep_done_push_at = p_now
      where a.prepared_at is not null and a.prep_done_push_at is null and a.prepared_by is not null
        and a.prepared_by is distinct from a.seller_id and a.prepared_at > p_now - interval '3 hours'
      returning a.*
    )
    select c.seller_id, '✅ Fahrzeug ist bereit',
      calendar_prep_what(c) || ' ist vorbereitet (Bremsen frei, gewaschen) – von ' || coalesce(hp.full_name, 'der Bereitstellung') || '.',
      '/kalender/' || c.id, 'bereit-' || c.id
    from c left join profiles hp on hp.id = c.prepared_by;

  -- 4g. Termin weitergegeben: an den neuen Verkäufer, mit Übergabe-Notiz
  return query
    with c as (
      update appointments a set handed_push_at = p_now
      where a.handed_at is not null and a.handed_push_at is null and a.handed_at > p_now - interval '6 hours'
      returning a.*
    )
    select c.seller_id, '📲 Termin übernommen von ' || coalesce(fp.full_name, 'einem Kollegen'),
      calendar_when(c.starts_at) || ': ' || calendar_what(c)
        || coalesce(' – „' || nullif((select h.note from appointment_handovers h where h.appointment_id = c.id order by h.id desc limit 1), '') || '“', ''),
      '/kalender/' || c.id, 'uebergabe-' || c.id
    from c left join profiles fp on fp.id = c.handed_from;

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
