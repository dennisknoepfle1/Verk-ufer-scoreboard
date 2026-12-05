-- Willkommensbildschirm in der Empfangshalle (Dennis, 05.12.2026): Android-Terminal im Hochformat, nur Anzeige
-- (nicht interaktiv, „Kunde ist da“ meldet weiter der Empfang).
-- Zugang nur über einen geheimen Link (/willkommen?k=…), ohne Konto: Der Bildschirm kann damit nur die Termine des
-- heutigen Tages lesen (Uhrzeit, Gast, Ansprechpartner, bei Auslieferungen das Fahrzeug).
-- Keine Finanzierungs-, Inzahlungnahme- oder Notizfelder, keine anderen Tage, keine anderen Daten der App.

create table public.welcome_screens (
  id int generated always as identity primary key,
  name text not null default 'Empfangshalle',
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  -- Wie Kundennamen erscheinen: voll = wie eingetragen, kurz = „Familie M.“, keine = nur Uhrzeit und Ansprechpartner
  name_mode text not null default 'voll' check (name_mode in ('voll', 'kurz', 'keine')),
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.welcome_screens enable row level security;
-- Kein direkter Zugriff; Admins nutzen welcome_admin()/welcome_set().
insert into public.welcome_screens (name) values ('Empfangshalle');

-- „Familie Müller“ -> „Familie M.“, „Max Mustermann“ -> „Max M.“, „Müller“ -> „M.“
create function public.welcome_short_name(p_name text) returns text
language sql immutable set search_path = public as $$
  with w as (select regexp_split_to_array(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), ' ') as a)
  select case
    when coalesce(array_length(a, 1), 0) = 0 or a[1] = '' then ''
    when array_length(a, 1) = 1 then upper(left(a[1], 1)) || '.'
    else array_to_string(a[1:array_length(a, 1) - 1], ' ') || ' ' || upper(left(a[array_length(a, 1)], 1)) || '.'
  end from w;
$$;

-- Heutige Termine für den Bildschirm (Berliner Zeit). Termine mit Ergebnis und solche, die vor über 2 Stunden
-- begonnen haben, verschwinden.
create function public.welcome_today(p_token text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s welcome_screens;
begin
  select * into s from welcome_screens where token = p_token;
  if s.id is null then
    raise exception 'Unbekannter Bildschirm' using errcode = '42501';
  end if;
  update welcome_screens set last_seen_at = now() where id = s.id and (last_seen_at is null or last_seen_at < now() - interval '1 minute');
  return jsonb_build_object(
    'name', s.name,
    'name_mode', s.name_mode,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'kind', a.kind,
        'starts_at', a.starts_at,
        'guest', case s.name_mode when 'voll' then a.customer_name when 'kurz' then welcome_short_name(a.customer_name) else null end,
        'seller_id', a.seller_id,
        'seller_name', p.full_name,
        'vehicle', case when a.kind = 'auslieferung' then nullif(a.vehicle_label, '') end,
        'arrived', a.arrived_at is not null
      ) order by a.starts_at)
      from appointments a
      left join profiles p on p.id = a.seller_id
      where (a.starts_at at time zone 'Europe/Berlin')::date = (now() at time zone 'Europe/Berlin')::date
        and a.outcome is null
        and a.starts_at > now() - interval '2 hours'
    ), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.welcome_today(text) from public;
grant execute on function public.welcome_today(text) to anon, authenticated;

-- Admin: Link, Namensanzeige, zuletzt gesehen; neuen Link erzeugen (alter gilt dann nicht mehr).
create function public.welcome_admin()
returns table (id int, name text, token text, name_mode text, last_seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select w.id, w.name, w.token, w.name_mode, w.last_seen_at from welcome_screens w where is_admin() order by w.id;
$$;
revoke execute on function public.welcome_admin() from public, anon;
grant execute on function public.welcome_admin() to authenticated;

create function public.welcome_set(p_id int, p_name_mode text, p_new_token boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then
    raise exception 'Nur Admins' using errcode = '42501';
  end if;
  update welcome_screens set
    name_mode = coalesce(p_name_mode, name_mode),
    token = case when p_new_token then replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') else token end
  where id = p_id;
end;
$$;
revoke execute on function public.welcome_set(int, text, boolean) from public, anon;
grant execute on function public.welcome_set(int, text, boolean) to authenticated;
