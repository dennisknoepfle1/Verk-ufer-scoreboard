-- Verknappung auf dem Willkommensterminal (Dennis 07.12.2026): „Heute bereits X Fahrzeuge verkauft“.
-- Die App sieht nicht alle Kaufverträge (z. B. Gewerbe-/Exportkunden), daher stellt Dennis die Tageszahl selbst ein.
-- sold_per_day = 0 blendet die Anzeige aus; sold_ramp = Zahl steigt über den Tag bis zum eingestellten Wert.
alter table public.welcome_screens
  add column sold_per_day int not null default 0 check (sold_per_day between 0 and 99),
  add column sold_ramp boolean not null default true;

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

drop function public.welcome_admin();
create function public.welcome_admin()
returns table (id int, name text, token text, name_mode text, last_seen_at timestamptz, sold_per_day int, sold_ramp boolean)
language sql stable security definer set search_path = public as $$
  select w.id, w.name, w.token, w.name_mode, w.last_seen_at, w.sold_per_day, w.sold_ramp from welcome_screens w where is_admin() order by w.id;
$$;
revoke execute on function public.welcome_admin() from public, anon;
grant execute on function public.welcome_admin() to authenticated;

create function public.welcome_set_sold(p_id int, p_sold_per_day int, p_sold_ramp boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then
    raise exception 'Nur Admins' using errcode = '42501';
  end if;
  update welcome_screens set
    sold_per_day = greatest(0, least(99, coalesce(p_sold_per_day, sold_per_day))),
    sold_ramp = coalesce(p_sold_ramp, sold_ramp)
  where id = p_id;
end;
$$;
revoke execute on function public.welcome_set_sold(int, int, boolean) from public, anon;
grant execute on function public.welcome_set_sold(int, int, boolean) to authenticated;
