-- Prozessboard · „Online ohne echte Bilder“ (Dennis 23.12.2026): Die Trefferliste der Such-API liefert nur ein
-- Vorschaubild, daher stand überall 1 Bild. Die echte Bilderzahl kommt aus dem Einzel-Inserat; mobile-sync liest es
-- für neue Inserate sofort und sonst einmal am Tag nach. details_at = wann zuletzt gelesen.
-- image_count ändert sich nur noch, wenn das Einzel-Inserat gelesen wurde (nicht mehr aus der Trefferliste).
alter table public.mobile_listings add column if not exists details_at timestamptz;
update public.mobile_listings set image_count = null where details_at is null;

create or replace function public.mobile_replace(p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int; t timestamptz := clock_timestamp();
begin
  insert into public.mobile_listings (ad_id, vin, internal_number, title, price, url, image_count, details_at, first_seen_at, synced_at)
  select r->>'ad_id', nullif(r->>'vin', ''), nullif(r->>'internal_number', ''), coalesce(r->>'title', ''),
         nullif(r->>'price', '')::numeric, r->>'url',
         case when nullif(r->>'details_at', '') is not null then nullif(r->>'image_count', '')::int end,
         nullif(r->>'details_at', '')::timestamptz, t, t
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'ad_id', '') <> ''
  on conflict (ad_id) do update set vin = coalesce(excluded.vin, public.mobile_listings.vin),
    internal_number = excluded.internal_number, title = excluded.title, price = excluded.price, url = excluded.url,
    image_count = case when excluded.details_at is not null then excluded.image_count else public.mobile_listings.image_count end,
    details_at = coalesce(excluded.details_at, public.mobile_listings.details_at),
    synced_at = excluded.synced_at,
    first_seen_at = case when public.mobile_listings.synced_at < t - interval '1 day' then t else public.mobile_listings.first_seen_at end;
  get diagnostics n = row_count;
  delete from public.mobile_listings where synced_at < t - interval '400 days';
  update public.mobile_sync s set last_attempt_at = t, last_success_at = t, last_error = null, listing_count = n where s.id;
  return n;
end;
$$;
revoke all on function public.mobile_replace(jsonb) from public, anon, authenticated;
grant execute on function public.mobile_replace(jsonb) to service_role;
