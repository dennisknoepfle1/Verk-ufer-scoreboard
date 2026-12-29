-- Inventur per Handy (Dennis 29.12.2026, Inventur am 30.12.).
-- Die Bestandsliste (Fahrzeuge mit Einkaufspreisen) wird NICHT im Repository abgelegt: Dennis lädt sie in der App hoch,
-- sie liegt nur hier in der Datenbank. Lesen und Ändern dürfen nur Admins und die Buchhaltung.
-- Schlüsselnummern stehen nicht in der Bestandsliste: Sie kommen aus den Asana-Titeln („#527“), zugeordnet über die
-- FIN-Stellen (und Marke). Fahrzeuge, die nicht in der Liste stehen (z. B. Vermittlungen), sind nicht inventurrelevant.

create or replace function public.is_inventory_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and status = 'active' and role::text in ('admin', 'accounting'));
$$;
revoke execute on function public.is_inventory_user() from public, anon;
grant execute on function public.is_inventory_user() to authenticated;

create table public.inventories (
  id bigint generated always as identity primary key,
  title text not null,
  stichtag date not null,
  source_name text,
  status text not null default 'offen' check (status in ('offen', 'abgeschlossen')),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  closed_at timestamptz,
  closed_by uuid references public.profiles (id)
);

create table public.inventory_items (
  id bigint generated always as identity primary key,
  inventory_id bigint not null references public.inventories (id) on delete cascade,
  line int not null,                      -- Zeile in der Bestandsliste
  model text not null,
  fin text not null default '',           -- FIN-Stellen wie in der Bestandsliste
  purchase_date date,
  purchase_date_raw text,
  vat text,                               -- Spalte „Mehrwertsteuer“
  price numeric(12, 2),
  transport numeric(12, 2),
  handling numeric(12, 2),
  credit_note text,                       -- „Gutschrift vorhanden und hochgeladen“
  pool text,                              -- „Pool-Fahrzeuge“
  remark text,                            -- Bemerkung (Zahlung usw.)
  key_nr text,                            -- Schlüssel-/Bestandsnummer
  key_source text check (key_source in ('asana', 'manuell')),
  key_uncertain boolean not null default false,
  asana_gid text,
  asana_name text,
  asana_section text,
  asana_completed boolean,
  status text not null default 'offen' check (status in ('offen', 'vorhanden', 'fehlt')),
  reason text,
  location text,
  note text,
  checked_at timestamptz,
  checked_by uuid references public.profiles (id),
  checked_by_name text,
  unique (inventory_id, line)
);
create index inventory_items_inv on public.inventory_items (inventory_id);

alter table public.inventories enable row level security;
alter table public.inventory_items enable row level security;

create policy "Inventur lesen" on public.inventories for select using (public.is_inventory_user());
create policy "Inventur ändern" on public.inventories for update using (public.is_admin()) with check (public.is_admin());
create policy "Inventur löschen" on public.inventories for delete using (public.is_admin());
create policy "Inventurpositionen lesen" on public.inventory_items for select using (public.is_inventory_user());
create policy "Inventurpositionen ändern" on public.inventory_items for update using (public.is_inventory_user()) with check (public.is_inventory_user());

-- Schlüsselnummern aus Asana zuordnen: FIN-Stellen aus dem Asana-Titel („FIN: 071474“ oder „/ 052178 /“) mit den
-- FIN-Stellen der Bestandsliste vergleichen (gleich, eine endet auf die andere, oder gleiche Ziffern), Marke bevorzugt.
-- Manuell gesetzte Nummern bleiben unangetastet. Getestet am 29.12. gegen die Schlüsselliste: 323 von 325 gleich.
create or replace function public.inventory_match_keys(p_inventory bigint) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_inventory_user() then raise exception 'Kein Zugriff'; end if;
  with t as (
    select task_gid, name, section, completed, created_at,
      upper(regexp_replace(coalesce(
        (regexp_match(name, '(?:FIN|VIN)[\s:.]*([A-Za-z0-9]{5,17})', 'i'))[1],
        (select trim(p) from regexp_split_to_table(name, '/') p
          where trim(p) ~ '^[A-Za-z0-9]{5,8}$' and length(regexp_replace(p, '\D', '', 'g')) >= 4 limit 1)
      ), '[^A-Za-z0-9]', '', 'g')) fin,
      (regexp_match(name, '#\s*0*(\d{1,6})(?!\d)'))[1] nr
    from asana_deliveries),
  c as (
    select i.id, upper(regexp_replace(i.fin, '[^A-Za-z0-9]', '', 'g')) fin,
      case lower(substring(trim(i.model) from '^[A-Za-zÄÖÜäöü]+'))
        when 'vw' then '(vw|volkswagen)' when 'mercedes' then '(mercedes|benz|mb )'
        else coalesce(lower(substring(trim(i.model) from '^[A-Za-zÄÖÜäöü]+')), '^$') end brx
    from inventory_items i
    where i.inventory_id = p_inventory and coalesce(i.key_source, 'asana') = 'asana'),
  m as (
    select c.id, b.*
    from c left join lateral (
      select t.task_gid, t.name, t.section, t.completed, t.nr, (t.name ~* c.brx) brand_ok, (t.fin = c.fin) exact
      from t
      where t.fin is not null and length(c.fin) >= 4 and (
        t.fin = c.fin
        or (length(c.fin) = 4 and t.fin like '%' || c.fin and t.name ~* c.brx)
        or (least(length(t.fin), length(c.fin)) >= 5 and (t.fin like '%' || c.fin or c.fin like '%' || t.fin))
        or (length(regexp_replace(c.fin, '\D', '', 'g')) >= 5 and regexp_replace(c.fin, '\D', '', 'g') = regexp_replace(t.fin, '\D', '', 'g')))
      order by 6 desc, 7 desc, (t.nr is null), t.completed, t.created_at desc nulls last
      limit 1) b on true)
  update inventory_items i set
    key_nr = m.nr,
    key_source = case when m.nr is null then null else 'asana' end,
    key_uncertain = coalesce(not m.brand_ok, false),
    asana_gid = m.task_gid, asana_name = m.name, asana_section = m.section, asana_completed = m.completed
  from m where m.id = i.id;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.inventory_match_keys(bigint) from public, anon;
grant execute on function public.inventory_match_keys(bigint) to authenticated;

-- Neue Inventur aus der hochgeladenen Bestandsliste (nur Admin). p_rows: [{line, model, fin, purchase_date, ...}]
create or replace function public.inventory_create(p_title text, p_stichtag date, p_source text, p_rows jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not is_admin() then raise exception 'Nur Admins dürfen eine Inventur anlegen'; end if;
  insert into inventories (title, stichtag, source_name, created_by) values (p_title, p_stichtag, p_source, auth.uid())
  returning id into v_id;
  insert into inventory_items (inventory_id, line, model, fin, purchase_date, purchase_date_raw, vat, price, transport,
    handling, credit_note, pool, remark)
  select v_id, (r->>'line')::int, coalesce(r->>'model', ''), coalesce(r->>'fin', ''), nullif(r->>'purchase_date', '')::date,
    r->>'purchase_date_raw', nullif(r->>'vat', ''), nullif(r->>'price', '')::numeric, nullif(r->>'transport', '')::numeric,
    nullif(r->>'handling', '')::numeric, nullif(r->>'credit_note', ''), nullif(r->>'pool', ''), nullif(r->>'remark', '')
  from jsonb_array_elements(p_rows) r;
  perform inventory_match_keys(v_id);
  return v_id;
end;
$$;
revoke execute on function public.inventory_create(text, date, text, jsonb) from public, anon;
grant execute on function public.inventory_create(text, date, text, jsonb) to authenticated;

-- Abhaken (auch aus der Offline-Warteschlange): der neueste Stand gewinnt, ältere Meldungen werden ignoriert.
create or replace function public.inventory_set(p_item bigint, p_status text, p_reason text, p_location text,
  p_note text, p_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_name text; n int;
begin
  if not is_inventory_user() then raise exception 'Kein Zugriff'; end if;
  if p_status not in ('offen', 'vorhanden', 'fehlt') then raise exception 'Unbekannter Status'; end if;
  if exists (select 1 from inventory_items i join inventories v on v.id = i.inventory_id
             where i.id = p_item and v.status = 'abgeschlossen') then
    raise exception 'Inventur ist abgeschlossen';
  end if;
  select full_name into v_name from profiles where id = auth.uid();
  update inventory_items set status = p_status,
    reason = case when p_status = 'fehlt' then nullif(trim(p_reason), '') end,
    location = nullif(trim(p_location), ''),
    note = nullif(trim(p_note), ''),
    checked_at = case when p_status = 'offen' then null else coalesce(p_at, now()) end,
    checked_by = case when p_status = 'offen' then null else auth.uid() end,
    checked_by_name = case when p_status = 'offen' then null else v_name end
  where id = p_item and (checked_at is null or p_at is null or checked_at <= p_at or p_status = 'offen');
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke execute on function public.inventory_set(bigint, text, text, text, text, timestamptz) from public, anon;
grant execute on function public.inventory_set(bigint, text, text, text, text, timestamptz) to authenticated;

-- Schlüsselnummer am Auto korrigieren (manuell; leer = wieder automatisch aus Asana).
create or replace function public.inventory_set_key(p_item bigint, p_key text) returns void
language plpgsql security definer set search_path = public as $$
declare v_inv bigint;
begin
  if not is_inventory_user() then raise exception 'Kein Zugriff'; end if;
  update inventory_items set
    key_nr = nullif(regexp_replace(coalesce(p_key, ''), '[^0-9]', '', 'g'), ''),
    key_source = case when nullif(regexp_replace(coalesce(p_key, ''), '[^0-9]', '', 'g'), '') is null then 'asana' else 'manuell' end,
    key_uncertain = false
  where id = p_item returning inventory_id into v_inv;
  if nullif(regexp_replace(coalesce(p_key, ''), '[^0-9]', '', 'g'), '') is null and v_inv is not null then
    perform inventory_match_keys(v_inv);
  end if;
end;
$$;
revoke execute on function public.inventory_set_key(bigint, text) from public, anon;
grant execute on function public.inventory_set_key(bigint, text) to authenticated;

-- Jeder Scan (QR-Code am Schlüssel, Inhalt z. B. „#88“) und jede Suche mit Ergebnis wird protokolliert (Dennis 29.12.).
create table public.inventory_scans (
  id bigint generated always as identity primary key,
  inventory_id bigint not null references public.inventories (id) on delete cascade,
  client_id text unique,                  -- gegen Doppelte aus der Offline-Warteschlange
  raw text not null,
  key_nr text,
  result text not null,                   -- bestand | schon_erfasst | rueckfrage | nicht_in_liste | vermittlung | unbekannt
  item_id bigint references public.inventory_items (id) on delete set null,
  detail text,                           -- Fahrzeug laut Liste/Asana zum Zeitpunkt des Scans
  note text,                             -- z. B. „war ein Audi A6“, falls der Code falsch scheint
  scanned_at timestamptz not null default now(),
  scanned_by uuid references public.profiles (id) default auth.uid(),
  scanned_by_name text
);
create index inventory_scans_inv on public.inventory_scans (inventory_id, scanned_at desc);
alter table public.inventory_scans enable row level security;
create policy "Scans lesen" on public.inventory_scans for select using (public.is_inventory_user());
create policy "Scans anlegen" on public.inventory_scans for insert with check (public.is_inventory_user() and scanned_by = auth.uid());
-- Scans werden nie gelöscht; nur die Notiz darf nachgetragen werden.
create policy "Scan-Notiz nachtragen" on public.inventory_scans for update using (public.is_inventory_user()) with check (public.is_inventory_user());
revoke update on public.inventory_scans from authenticated;
grant update (note) on public.inventory_scans to authenticated;

grant select, insert, update, delete on public.inventories, public.inventory_items to authenticated;
grant select, insert on public.inventory_scans to authenticated;
grant update (note) on public.inventory_scans to authenticated;
-- Unbekannte Autos auf dem Hof (kein QR-Code, kein Schild): Foto + Notiz, später per Schlüssel zuordnen (Dennis 29.12.).
create table public.inventory_finds (
  id bigint generated always as identity primary key,
  inventory_id bigint not null references public.inventories (id) on delete cascade,
  client_id text unique,
  photo_path text,
  note text,
  status text not null default 'offen' check (status in ('offen', 'zugeordnet', 'nicht_relevant')),
  item_id bigint references public.inventory_items (id) on delete set null,
  resolution text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) default auth.uid(),
  created_by_name text,
  resolved_at timestamptz,
  resolved_by_name text
);
create index inventory_finds_inv on public.inventory_finds (inventory_id, created_at desc);
alter table public.inventory_finds enable row level security;
create policy "Funde lesen" on public.inventory_finds for select using (public.is_inventory_user());
create policy "Funde anlegen" on public.inventory_finds for insert with check (public.is_inventory_user() and created_by = auth.uid());
create policy "Funde klären" on public.inventory_finds for update using (public.is_inventory_user()) with check (public.is_inventory_user());
grant select, insert on public.inventory_finds to authenticated;
revoke update, delete, truncate on public.inventory_finds from authenticated;
grant update (note, status, item_id, resolution, resolved_at, resolved_by_name) on public.inventory_finds to authenticated;
revoke all on public.inventory_finds from anon;

do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('inventur', 'inventur', false, 15728640)
    on conflict (id) do nothing;
    execute $p$create policy "Inventur-Fotos hochladen" on storage.objects for insert to authenticated
      with check (bucket_id = 'inventur' and public.is_inventory_user())$p$;
    execute $p$create policy "Inventur-Fotos lesen" on storage.objects for select to authenticated
      using (bucket_id = 'inventur' and public.is_inventory_user())$p$;
  end if;
end $$;

revoke update, delete, truncate on public.inventory_scans from authenticated;
grant update (note) on public.inventory_scans to authenticated;
revoke all on public.inventories, public.inventory_items, public.inventory_scans from anon;
