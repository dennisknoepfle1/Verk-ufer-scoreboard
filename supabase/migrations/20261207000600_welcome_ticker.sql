-- Laufband am Willkommensterminal (Dennis 07.12.2026): „Gerade verkauft“ + 5-Sterne-Bewertungen.

-- Aus dem Asana-Titel (z. B. „BMW 530i / Kundenname / FIN: … / #148 / DS“ oder „Name / VW Touran / …“) nur
-- Marke + Modell holen. Es zählt nur ein Abschnitt, der mit einer bekannten Marke beginnt, und davon nur das
-- erste Modellwort – Kundennamen können so nie aufs Terminal. Mercedes A/B/C/E/S/V → „C-Klasse“, BMW 3xx → „3er“.
create function public.welcome_vehicle_label(p_name text) returns text
language plpgsql immutable set search_path = public as $$
declare
  seg text;
  m text[];
  brand text;
  model text;
begin
  foreach seg in array regexp_split_to_array(coalesce(p_name, ''), '/') loop
    seg := trim(regexp_replace(seg, '\s+', ' ', 'g'));
    m := regexp_match(seg, '^(mercedes-benz|mercedes benz|mercedes|mb|bmw|audi|vw|volkswagen|seat cupra|cupra|seat|skoda|škoda|porsche|opel|ford|hyundai|kia|toyota|lexus|mazda|nissan|honda|renault|dacia|peugeot|citroen|citroën|fiat|alfa romeo|jeep|volvo|polestar|tesla|mini|land rover|range rover|jaguar|smart|suzuki|mitsubishi|subaru|maserati|bentley|ferrari|lamborghini|aston martin|byd|iveco|chevrolet|dodge|cadillac)\s+([A-Za-z0-9][A-Za-z0-9.+-]{0,14})(\s+[0-9]{1,3}\M)?', 'i');
    continue when m is null;
    brand := lower(m[1]);
    model := m[2];
    -- „Audi A 4“, „MB A 180“: Buchstabe und Zahl gehören zusammen
    if length(model) = 1 and m[3] is not null then model := model || trim(m[3]); end if;
    brand := case
      when brand in ('mercedes-benz', 'mercedes benz', 'mercedes', 'mb') then 'Mercedes-Benz'
      when brand in ('vw', 'volkswagen') then 'VW'
      when brand in ('seat cupra', 'cupra') then 'Cupra'
      when brand in ('bmw', 'byd', 'mini') then upper(brand)
      when brand in ('škoda', 'skoda') then 'Škoda'
      when brand in ('citroen', 'citroën') then 'Citroën'
      else initcap(brand)
    end;
    if brand = 'MINI' then brand := 'Mini'; end if;
    if brand = 'Mercedes-Benz' and model ~* '^[abcesv][0-9]' then
      model := upper(left(model, 1)) || '-Klasse';
    elsif brand = 'BMW' and model ~ '^[1-8][0-9]{2}' then
      model := left(model, 1) || 'er';
    elsif model ~ '^[a-z]' or model ~ '^[A-Z]{4,}$' then
      model := initcap(model);
    end if;
    return brand || ' ' || model;
  end loop;
  return null;
end;
$$;

create table public.welcome_reviews (
  id int generated always as identity primary key,
  author text not null check (length(trim(author)) between 1 and 80),
  body text not null check (length(trim(body)) between 3 and 400),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.welcome_reviews enable row level security;
create policy welcome_reviews_admin on public.welcome_reviews for all to authenticated
  using (is_admin()) with check (is_admin());

create or replace function public.welcome_today(p_token text)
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
    'sold_per_day', s.sold_per_day,
    'sold_ramp', s.sold_ramp,
    -- Laufband „Gerade verkauft“: nur Marke + Modell, nie der Asana-Titel (enthält oft Kundennamen).
    'just_sold', coalesce((
      select jsonb_agg(v.label order by v.sold_on desc, v.created_at desc)
      from (
        select welcome_vehicle_label(d.name) as label, d.sold_on, d.created_at
        from asana_current() d
        where d.sold_on is not null
          and d.sold_on >= (now() at time zone 'Europe/Berlin')::date - 14
          and d.sold_on <= (now() at time zone 'Europe/Berlin')::date
          and d.section not ilike '%storno%'
          and d.name not ilike '%storno%'
        order by d.sold_on desc, d.created_at desc
        limit 40
      ) v where v.label is not null
    ), '[]'::jsonb),
    -- 5-Sterne-Bewertungen, die der Admin eingetragen hat (Name gekürzt: „Max M.“).
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object('author', welcome_short_name(r.author), 'text', r.body) order by r.id desc)
      from welcome_reviews r where r.active
    ), '[]'::jsonb),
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

