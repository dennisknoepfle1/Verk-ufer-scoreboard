-- Empfang (Dennis 07.12.): Verkäufer nochmal anpingen, Laufkunde erfassen, Telefonnummer im Termin.

alter table public.appointments
  add column customer_phone text check (customer_phone is null or length(customer_phone) <= 40),
  -- Laufkunde ohne Termin (vom Empfang erfasst, geht an den nächsten freien Verkäufer)
  add column walk_in boolean not null default false,
  -- Empfang hat den Verkäufer nochmal angepingt
  add column nudge_at timestamptz,
  add column nudge_push_at timestamptz;

-- Laufkunden haben noch keine Bestandsnummer und keine Vorqualifizierungs-Angaben.
alter table public.appointments alter column stock_no drop not null;
alter table public.appointments add constraint bestandsnummer_pflicht check (walk_in or stock_no is not null);
alter table public.appointments drop constraint verkauf_pflichtfelder;
alter table public.appointments add constraint verkauf_pflichtfelder check (kind <> 'verkauf' or walk_in or (
  prequalified is not null and partner_joins is not null and trade_in is not null and wanted_financing is not null));

create or replace function public.calendar_what(a public.appointments) returns text
language sql immutable set search_path = public as $$
  select a.customer_name || coalesce(' · #' || a.stock_no, ' · Laufkunde') || coalesce(' ' || nullif(a.vehicle_label, ''), '');
$$;

-- Schutz der neuen Spalten: nur der Server (Flag app.calendar_server) setzt Laufkunde und Anpingen.
create function public.appointments_guard_reception() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.customer_phone := nullif(trim(coalesce(new.customer_phone, '')), '');
  if auth.uid() is not null and current_setting('app.calendar_server', true) is distinct from 'on' then
    if tg_op = 'INSERT' then
      new.walk_in := false;
      new.nudge_at := null;
      new.nudge_push_at := null;
    else
      new.walk_in := old.walk_in;
      new.nudge_at := old.nudge_at;
      new.nudge_push_at := old.nudge_push_at;
    end if;
  end if;
  return new;
end;
$$;
-- Name sortiert nach appointments_before_write, läuft also danach.
create trigger appointments_guard_reception before insert or update on public.appointments
  for each row execute function public.appointments_guard_reception();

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
    select c.seller_id,
      case when c.walk_in then '🚶 Laufkunde am Empfang!' else '🔔 Kunde ist da!' end,
      case when c.walk_in then c.customer_name || ' wartet am Empfang'
          || coalesce(' · Interesse: ' || nullif(trim(c.notes), ''), '') || '. Kommt zu dir als nächster freier Verkäufer.'
        else c.customer_name || ' wartet am Empfang' || coalesce(' · #' || c.stock_no, '') || coalesce(' ' || nullif(c.vehicle_label, ''), '') end,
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
      where a.prep_push_at is null and a.prepared_at is null and a.outcome is null and a.arrived_at is null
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

create or replace function public.appointments_push_now() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.created_by is distinct from new.seller_id)
     or (tg_op = 'UPDATE' and (
          (new.arrived_at is not null and old.arrived_at is null)
       or (new.prep_by is not null and new.prep_by is distinct from old.prep_by)
       or (new.prepared_at is not null and old.prepared_at is null and new.prepared_by is distinct from new.seller_id)
       or (new.handed_at is distinct from old.handed_at and new.handed_at is not null)
       or (new.nudge_at is distinct from old.nudge_at and new.nudge_at is not null))) then
    perform calendar_remind_trigger();
  end if;
  return null;
end;
$$;
drop trigger appointments_push_now on public.appointments;
create trigger appointments_push_now after insert or update of arrived_at, prep_by, prepared_at, handed_at, nudge_at on public.appointments
  for each row execute function public.appointments_push_now();

-- ---------- Verkäufer nochmal anpingen (Empfang, Dispo, Admin) ----------
create function public.nudge_seller(p_id bigint) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a appointments;
begin
  select * into a from appointments where id = p_id;
  if a.id is null or not can_see_all_appointments() then
    raise exception 'Termin nicht gefunden' using errcode = '42501';
  end if;
  if a.arrived_at is null or a.taken_at is not null or a.outcome is not null then
    raise exception 'Der Kunde wartet nicht (mehr)';
  end if;
  if a.nudge_at is not null and a.nudge_at > now() - interval '2 minutes' then
    raise exception 'Gerade erst angepingt, bitte kurz warten' using errcode = 'P0A03';
  end if;
  perform set_config('app.calendar_server', 'on', true);
  update appointments set nudge_at = now() where id = p_id returning nudge_at into a.nudge_at;
  perform set_config('app.calendar_server', 'off', true);
  return a.nudge_at;
end;
$$;
revoke execute on function public.nudge_seller(bigint) from public, anon;
grant execute on function public.nudge_seller(bigint) to authenticated;

-- ---------- Laufkunde: nächster freier Verkäufer ----------
-- Frei = gerade kein Kunde im Haus, kein Termin in den nächsten 45 Minuten und keiner, der vor weniger als 60 Minuten begonnen hat.
-- Unter den Freien bekommt den Kunden, wer heute die wenigsten Laufkunden hatte (dann die wenigsten Termine).
create function public.walk_in_candidates()
returns table (seller_id uuid, full_name text, free boolean, walk_ins int, busy_until timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not can_see_all_appointments() then
    raise exception 'Keine Berechtigung' using errcode = '42501';
  end if;
  return query
    with day as (
      select a.* from appointments a
      where (a.starts_at at time zone 'Europe/Berlin')::date = (now() at time zone 'Europe/Berlin')::date
    )
    select p.id, p.full_name,
      not exists (
        select 1 from day d where d.seller_id = p.id and d.outcome is null and (
          (d.arrived_at is not null and d.arrived_at > now() - interval '3 hours')
          or (d.arrived_at is null and d.starts_at between now() - interval '60 minutes' and now() + interval '45 minutes'))),
      (select count(*)::int from day d where d.seller_id = p.id and d.walk_in),
      (select max(d.starts_at) from day d where d.seller_id = p.id and d.outcome is null
         and d.starts_at between now() - interval '60 minutes' and now() + interval '45 minutes')
    from profiles p
    where p.role = 'seller' and p.status = 'active'
    order by 3 desc, 4, (select count(*) from day d where d.seller_id = p.id), p.full_name;
end;
$$;
revoke execute on function public.walk_in_candidates() from public, anon;
grant execute on function public.walk_in_candidates() to authenticated;

create function public.walk_in(p_name text, p_interest text default '', p_phone text default null, p_seller uuid default null)
returns table (id bigint, seller_id uuid, seller_name text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_seller uuid := p_seller;
  v_id bigint;
begin
  if not can_see_all_appointments() then
    raise exception 'Keine Berechtigung' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Bitte den Namen des Kunden angeben';
  end if;
  if v_seller is null then
    select c.seller_id into v_seller from walk_in_candidates() c limit 1;
  end if;
  if v_seller is null then
    raise exception 'Kein freigegebener Verkäufer gefunden';
  end if;
  perform set_config('app.calendar_server', 'on', true);
  insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, notes, customer_phone, walk_in)
    values ('verkauf', v_seller, now(), trim(p_name), null, left(trim(coalesce(p_interest, '')), 4000), p_phone, true)
    returning appointments.id into v_id;
  -- „Kunde ist da“ gleich mit setzen (löst den Push an den Verkäufer aus); keine Termin-Erinnerungen.
  update appointments set arrived_at = now(), arrived_by = auth.uid(), created_push_at = now(),
      hour_push_at = now(), day_push_at = now(), prep_push_at = now(), prequal_push_at = now()
    where appointments.id = v_id;
  perform set_config('app.calendar_server', 'off', true);
  return query select v_id, v_seller, (select p.full_name from profiles p where p.id = v_seller);
end;
$$;
revoke execute on function public.walk_in(text, text, text, uuid) from public, anon;
grant execute on function public.walk_in(text, text, text, uuid) to authenticated;
