-- Arbeitsplatz (Test): die App als Eingabe für Asana, je Rolle nur der eigene Bereich (Dennis, 20.12.2026).
-- Spiegel des TEST-Boards in Asana. Geschrieben wird nur über die Edge Function „workplace“ (Service-Rolle),
-- lesen dürfen vorerst nur Admins (Dennis: „auf den Test darf nur ich Zugriff haben“).

create table public.wp_settings (
  id boolean primary key default true check (id),
  project_gid text not null,
  workshop_gid text,
  last_sync_at timestamptz,
  last_error text
);
insert into public.wp_settings (project_gid, workshop_gid) values ('1221687573289209', '1221687573600794');

create table public.wp_vehicles (
  task_gid text primary key,
  name text not null,
  section text not null,
  permalink text,
  fields jsonb not null default '[]',
  attachments jsonb not null default '[]',
  completed boolean not null default false,
  synced_at timestamptz not null default now()
);

create table public.wp_items (
  gid text primary key,
  vehicle_gid text not null references public.wp_vehicles (task_gid) on delete cascade,
  stage text not null,
  name text not null,
  completed boolean not null default false,
  is_stage boolean not null default false,
  pos int not null default 0
);
create index wp_items_vehicle on public.wp_items (vehicle_gid);

alter table public.wp_settings enable row level security;
alter table public.wp_vehicles enable row level security;
alter table public.wp_items enable row level security;
create policy "Arbeitsplatz lesen (Admin)" on public.wp_settings for select to authenticated using (public.is_admin());
create policy "Arbeitsplatz lesen (Admin)" on public.wp_vehicles for select to authenticated using (public.is_admin());
create policy "Arbeitsplatz lesen (Admin)" on public.wp_items for select to authenticated using (public.is_admin());

-- Fotos und Dokumente: erst hier ablegen, die Edge Function lädt sie als Anhang ans Fahrzeug in Asana.
do $$ begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('arbeitsplatz', 'arbeitsplatz', false, 52428800)
    on conflict (id) do nothing;
    execute $p$create policy "Arbeitsplatz hochladen" on storage.objects for insert to authenticated
      with check (bucket_id = 'arbeitsplatz' and public.is_admin())$p$;
  end if;
end $$;
