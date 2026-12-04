-- Neue Paketstruktur ab Dezember 2026 (Dennis, 04.12.2026, PDF „Pakete Basis, Plus und Premium“, Stand November 2026).
--
-- Verkäufer wählen pro Verkauf Paket (Basis / Plus / Premium) und Wagenklasse (Klein- / Mittel- / Oberklasse).
-- Daraus ergibt sich der Paketpreis. Bei Basis kann das GW-Zertifikat einzeln dazukommen (400 / 550 / 800 €),
-- in Plus und Premium ist es schon enthalten (dann zählt nur der Paketpreis).
--
-- Provision: weiter 600 € je Fahrzeug. Auf Pakete und Zertifikate gibt es eine Monats-Stufe nach verkauften
-- Fahrzeugen (Dennis: unter 20 nichts, 20 bis 29 Fahrzeuge 5 %, ab 30 Fahrzeugen 10 %; im Admin änderbar). Der Satz der
-- erreichten Stufe gilt für alle Pakete und Zertifikate des Monats. Die festen 10 % je Zertifikat entfallen dafür.

alter table public.sales
  add column package text check (package in ('basis', 'plus', 'premium')),
  add column vehicle_class text check (vehicle_class in ('klein', 'mittel', 'ober')),
  add column package_price numeric(10, 2) not null default 0 check (package_price >= 0),
  add constraint sales_package_class check (package is null or vehicle_class is not null),
  add constraint sales_package_certified check (package is null or package = 'basis' or certified_class is null);

-- Preisliste laut PDF.
create function public.package_list_price(p_package text, p_class text) returns numeric
language sql immutable set search_path = public as $$
  select case p_package
    when 'plus' then case p_class when 'klein' then 899 when 'mittel' then 999 when 'ober' then 1249 end
    when 'premium' then case p_class when 'klein' then 1199 when 'mittel' then 1499 when 'ober' then 1899 end
    else 0
  end::numeric;
$$;

create function public.certificate_list_price(p_class text) returns numeric
language sql immutable set search_path = public as $$
  select (case p_class when 'klein' then 400 when 'mittel' then 550 when 'ober' then 800 else 0 end)::numeric;
$$;

-- Preise rechnet die Datenbank aus Paket und Wagenklasse (nicht die App), damit nichts Falsches gespeichert wird.
-- Läuft vor sales_compute_commission (Trigger laufen alphabetisch).
create function public.set_sale_package_prices() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.package is null then
    new.package_price := 0;
    return new;
  end if;
  new.package_price := coalesce(package_list_price(new.package, new.vehicle_class), 0);
  if new.package = 'basis' and new.certified_class is not null then
    -- Zertifikat gehört immer zur Wagenklasse des Fahrzeugs.
    new.certified_class := new.vehicle_class;
    new.certified_price := certificate_list_price(new.vehicle_class);
  else
    new.certified_class := null;
    new.certified_price := 0;
  end if;
  return new;
end;
$$;
revoke execute on function public.set_sale_package_prices() from public, anon, authenticated;

create trigger sales_a_package_prices
  before insert or update on public.sales
  for each row execute function public.set_sale_package_prices();

-- Stufen: ab min_vehicles Fahrzeugen im Monat gibt es pct % auf Pakete und Zertifikate.
create table public.package_tiers (
  min_vehicles integer primary key check (min_vehicles > 0),
  pct numeric(5, 2) not null check (pct >= 0 and pct <= 100),
  updated_at timestamptz not null default now()
);
alter table public.package_tiers enable row level security;
create policy "Freigegebene Nutzer lesen Stufen" on public.package_tiers
  for select using (public.is_active_user());
create policy "Admins pflegen Stufen" on public.package_tiers
  for all using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.package_tiers to authenticated;

insert into public.package_tiers (min_vehicles, pct) values (20, 5), (30, 10);

-- Ab Dezember zählen Pakete und Zertifikate über die Stufe, nicht mehr mit festen % je Verkauf.
create function public.package_bonus_start() returns date
language sql immutable as $$ select date '2026-12-01' $$;

create function public.package_tier_pct(p_vehicles integer) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select pct from package_tiers where min_vehicles <= p_vehicles order by min_vehicles desc limit 1), 0);
$$;

-- Stufe je Verkäufer im Monat: Fahrzeuge, Paket-/Zertifikatsumsatz, erreichte Stufe, Bonus, nächste Stufe.
-- Verkäufer sehen nur sich selbst, Admins alle.
create function public.package_bonus(p_month date default date_trunc('month', current_date)::date)
returns table (
  seller_id uuid,
  full_name text,
  vehicles integer,
  package_sales integer,
  revenue numeric,
  pct numeric,
  bonus numeric,
  next_min integer,
  next_pct numeric
)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date as start),
  s as (
    select s.seller_id,
      count(*)::integer as vehicles,
      count(*) filter (where s.sold_on >= package_bonus_start() and s.package_price + s.certified_price > 0)::integer as package_sales,
      coalesce(sum(s.package_price + s.certified_price) filter (where s.sold_on >= package_bonus_start()), 0) as revenue
    from sales s, m
    where s.sold_on >= m.start and s.sold_on < (m.start + interval '1 month')
    group by s.seller_id
  )
  select p.id, p.full_name,
    coalesce(s.vehicles, 0), coalesce(s.package_sales, 0), coalesce(s.revenue, 0),
    package_tier_pct(coalesce(s.vehicles, 0)),
    round(coalesce(s.revenue, 0) * package_tier_pct(coalesce(s.vehicles, 0)) / 100, 2),
    n.min_vehicles, n.pct
  from profiles p
  left join s on s.seller_id = p.id
  left join lateral (
    select t.min_vehicles, t.pct from package_tiers t where t.min_vehicles > coalesce(s.vehicles, 0) order by t.min_vehicles limit 1
  ) n on true
  where p.role = 'seller' and (p.status = 'active' or s.vehicles > 0)
    and is_active_user() and (p.id = auth.uid() or is_admin())
  order by coalesce(s.vehicles, 0) desc, p.full_name;
$$;
revoke execute on function public.package_bonus(date) from public, anon;
grant execute on function public.package_bonus(date) to authenticated;

-- Rangliste: Provision = Summe der Verkäufe + Stufen-Bonus auf Pakete und Zertifikate.
create or replace function public.leaderboard(p_month date default date_trunc('month', current_date)::date)
returns table (
  seller_id uuid,
  full_name text,
  vehicles integer,
  commission numeric,
  target_vehicles integer,
  rank integer
)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date as start),
  totals as (
    select p.id, p.full_name,
      count(s.id)::integer as vehicles,
      coalesce(sum(s.commission), 0) as commission,
      coalesce(sum(s.package_price + s.certified_price) filter (where s.sold_on >= package_bonus_start()), 0) as package_revenue,
      g.target_vehicles
    from profiles p
    cross join m
    left join sales s on s.seller_id = p.id
      and s.sold_on >= m.start and s.sold_on < (m.start + interval '1 month')
    left join monthly_goals g on g.seller_id = p.id and g.month = m.start
    where p.status = 'active' and p.role = 'seller'
    group by p.id, p.full_name, g.target_vehicles
  ),
  withbonus as (
    select id, full_name, vehicles, target_vehicles,
      commission + round(package_revenue * package_tier_pct(vehicles) / 100, 2) as commission
    from totals
  )
  select id, full_name, vehicles, commission, target_vehicles,
    (rank() over (order by vehicles desc))::integer
  from withbonus
  where is_active_user()
  order by vehicles desc, commission desc, full_name;
$$;

-- Sätze ab 1. Dezember: 600 € je Fahrzeug, kein fester Anteil am Zertifikat mehr (läuft über die Stufe).
insert into public.commission_rates (valid_from, base_amount, bank_pct, winter_wheels_pct, registration_pct, certified_pct)
  values (timestamp '2026-12-01 00:00' at time zone 'Europe/Berlin', 600, 0, 0, 0, 0);

-- Bereits eingetragene Dezember-Verkäufe mit den neuen Sätzen rechnen (Trigger rechnet neu).
-- Ihr Zertifikat bleibt erhalten und zählt in die Stufe.
update public.sales s
   set rate_id = (select id from public.commission_rates
                   where valid_from = timestamp '2026-12-01 00:00' at time zone 'Europe/Berlin'
                   order by id desc limit 1)
 where s.sold_on >= date '2026-12-01';

-- Stufen-Änderungen sofort in App und Admin sichtbar machen.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.package_tiers;
  end if;
end $$;
