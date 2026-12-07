-- Einkäufer (Dennis 07.12.2026): Ankaufstermine. Kunde will uns sein Auto verkaufen.
-- Der Einkäufer trägt ein: Kunde, Fahrzeug des Kunden, Preisvorstellung (optional), Telefon (optional), Notizen.
-- Empfang sieht alle Details und den Einkäufer, das Willkommensterminal nur den Namen.

alter table public.appointments drop constraint appointments_kind_check;
alter table public.appointments add constraint appointments_kind_check check (kind in ('verkauf', 'auslieferung', 'ankauf'));
alter table public.appointments
  add column offer_vehicle text check (offer_vehicle is null or length(offer_vehicle) <= 200),
  add column offer_price numeric(10, 2) check (offer_price is null or offer_price >= 0);
alter table public.appointments add constraint ankauf_fahrzeug check (kind <> 'ankauf' or offer_vehicle is not null);
alter table public.appointments drop constraint bestandsnummer_pflicht;
alter table public.appointments add constraint bestandsnummer_pflicht check (walk_in or kind = 'ankauf' or stock_no is not null);
-- Ergebnis gibt es auch beim Ankauf (angekauft / nicht angekauft / nicht gekommen), Pflicht-Grund nur beim Verkauf.
alter table public.appointments drop constraint ergebnis_nur_verkauf;
alter table public.appointments add constraint ergebnis_nur_verkauf check (kind in ('verkauf', 'ankauf') or outcome is null);
alter table public.appointments drop constraint grund_pflicht;
alter table public.appointments add constraint grund_pflicht check (kind <> 'verkauf' or outcome is distinct from 'nicht_abgeschlossen' or (
  length(trim(coalesce(outcome_reason, ''))) > 0 and outcome_category is not null));

-- Einkäufer legen nur eigene Ankaufstermine an.
create or replace function public.can_edit_appointment(p_kind text, p_seller uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case my_role()
    when 'admin' then true
    when 'seller' then p_seller = auth.uid() and p_kind = 'verkauf'
    when 'dispo' then p_kind = 'auslieferung'
    when 'buyer' then p_seller = auth.uid() and p_kind = 'ankauf'
    else false
  end;
$$;

create or replace function public.calendar_what(a public.appointments) returns text
language sql immutable set search_path = public as $$
  select case when a.kind = 'ankauf' then a.customer_name || ' · Ankauf: ' || coalesce(a.offer_vehicle, 'Fahrzeug')
    else a.customer_name || coalesce(' · #' || a.stock_no, ' · Laufkunde') || coalesce(' ' || nullif(a.vehicle_label, ''), '') end;
$$;

create or replace function public.appointments_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ok boolean;
begin
  if tg_op = 'INSERT' or new.seller_id is distinct from old.seller_id then
    -- Ankaufstermine gehören einem Einkäufer (oder Admin), alle anderen einem Verkäufer (oder Admin).
    select exists (select 1 from profiles where id = new.seller_id and status = 'active'
      and role::text in ('admin', case when new.kind = 'ankauf' then 'buyer' else 'seller' end)) into ok;
    if not ok then
      raise exception '%', case when new.kind = 'ankauf' then 'Ankaufstermine gehören immer einem freigegebenen Einkäufer'
        else 'Termine gehören immer einem freigegebenen Verkäufer' end;
    end if;
  end if;
  if new.kind <> 'ankauf' then
    new.offer_vehicle := null;
    new.offer_price := null;
  else
    new.offer_vehicle := nullif(trim(coalesce(new.offer_vehicle, '')), '');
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
  -- Wer hat abgehakt? (Für „Fahrzeug ist bereit“ an den Verkäufer, wenn der Azubi es erledigt hat.)
  if new.prepared_at is null then
    new.prepared_by := null;
    new.prep_done_push_at := null;
  elsif tg_op = 'INSERT' or old.prepared_at is null then
    new.prepared_by := auth.uid();
    new.prep_done_push_at := null;
  else
    new.prepared_by := old.prepared_by;
  end if;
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
      new.prep_by := null;
      new.prep_assigned_at := null;
      new.prep_assigned_by := null;
      new.prep_assign_push_at := null;
      new.prep_done_push_at := null;
      new.handed_from := null;
      new.handed_at := null;
      new.handed_push_at := null;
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
      -- Delegieren und Weitergeben nur über delegate_prep() und hand_over()
      new.prep_by := old.prep_by;
      new.prep_assigned_at := old.prep_assigned_at;
      new.prep_assigned_by := old.prep_assigned_by;
      new.prep_assign_push_at := old.prep_assign_push_at;
      if new.prepared_at is not null and old.prepared_at is not null then
        new.prep_done_push_at := old.prep_done_push_at;
      end if;
      new.handed_from := old.handed_from;
      new.handed_at := old.handed_at;
      new.handed_push_at := old.handed_push_at;
    end if;
    -- Neue Uhrzeit: Erinnerungen neu verschicken.
    if new.starts_at is distinct from old.starts_at then
      new.day_push_at := null;
      new.hour_push_at := null;
      new.prep_push_at := null;
    end if;
    -- Anderer Verkäufer: der neue bekommt eine Nachricht über den Termin.
    -- (Beim Weitergeben per hand_over() kommt stattdessen die Übergabe-Nachricht.)
    if new.seller_id is distinct from old.seller_id and current_setting('app.calendar_server', true) is distinct from 'on' then
      new.created_push_at := null;
    end if;
  end if;
  return new;
end;
$$;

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

