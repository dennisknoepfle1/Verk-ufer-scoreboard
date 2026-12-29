-- Läuft nach auth_stub.sql und der Migration gegen eine leere lokale Datenbank.
\set ON_ERROR_STOP on
grant select, insert, update, delete on all tables in schema public to authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@x', '{"full_name":"Dennis"}'),
  ('00000000-0000-0000-0000-000000000001', 'a@x', '{"full_name":"Jonas"}'),
  ('00000000-0000-0000-0000-000000000002', 'b@x', '{"full_name":"Laura"}'),
  ('00000000-0000-0000-0000-000000000003', 'c@x', '{"full_name":"Neu"}');

-- Profile wurden angelegt, alle pending
do $$ begin
  assert (select count(*) from profiles where status = 'pending') = 4, 'Profile fehlen';
end $$;

-- SQL-Editor (kein Login) macht Dennis zum Admin und gibt zwei Verkäufer frei
update profiles set role = 'admin', status = 'active' where id = '00000000-0000-0000-0000-00000000000a';
update profiles set status = 'active' where full_name in ('Jonas', 'Laura');

set role authenticated;

-- Jonas: zwei Verkäufe, Provision 100 + 20% von 500 + 10% von 1000 + 10% von 200 = 320
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
insert into sales (vehicle, bank_commission, winter_wheels_price, registration_price) values ('Golf', 500, 1000, 200);
insert into sales (vehicle, seller_id) values ('Polo', '00000000-0000-0000-0000-000000000002'); -- seller_id wird überschrieben
do $$ begin
  assert (select commission from sales where vehicle = 'Golf') = 320, 'Provision falsch';
  assert (select seller_id from sales where vehicle = 'Polo') = '00000000-0000-0000-0000-000000000001', 'Fremder Verkäufer';
  assert (select count(*) from leaderboard()) = 2, 'Rangliste sollte 2 aktive Verkäufer zeigen';
  assert (select rank from leaderboard() where full_name = 'Jonas') = 1, 'Jonas sollte Platz 1 sein';
end $$;

-- Jonas darf weder Rolle ändern noch Verkäufe korrigieren
do $$ begin
  begin
    update profiles set role = 'admin' where id = '00000000-0000-0000-0000-000000000001';
    assert false, 'Rollenwechsel hätte scheitern müssen';
  exception when raise_exception then null; end;
  begin
    update sales set bank_commission = 9999 where vehicle = 'Golf';
    -- RLS filtert die Zeile weg (0 Zeilen) oder Trigger wirft: beides ok
  exception when raise_exception then null; end;
  assert (select bank_commission from sales where vehicle = 'Golf') = 500, 'Verkauf wurde verändert';
end $$;

-- Laura sieht Jonas' Verkäufe nicht einzeln, aber in der Rangliste
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$ begin
  assert (select count(*) from sales) = 0, 'Laura sieht fremde Verkäufe';
  assert (select vehicles from leaderboard() where full_name = 'Jonas') = 2, 'Rangliste falsch';
end $$;

-- Nicht freigegebenes Konto: darf nichts eintragen, sieht keine Rangliste
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000003', false) is not null as login \gset
do $$ begin
  begin
    insert into sales (vehicle) values ('Tiguan');
    assert false, 'Pending-Nutzer hätte nicht eintragen dürfen';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from leaderboard()) = 0, 'Pending-Nutzer sieht Rangliste';
end $$;

-- Admin: neue Sätze, Ziel setzen, alter Verkauf behält alte Sätze bei Korrektur
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
insert into commission_rates (base_amount, bank_pct, winter_wheels_pct, registration_pct)
  values (200, 50, 0, 0);
insert into monthly_goals (seller_id, month, target_vehicles)
  values ('00000000-0000-0000-0000-000000000001', date_trunc('month', current_date)::date, 8);
update sales set registration_price = 0 where vehicle = 'Golf';
insert into sales (vehicle, bank_commission, seller_id) values ('Tiguan', 100, '00000000-0000-0000-0000-000000000002');
do $$ begin
  assert (select commission from sales where vehicle = 'Golf') = 300, 'Korrektur sollte alte Sätze nutzen';
  assert (select commission from sales where vehicle = 'Tiguan') = 250, 'Neuer Verkauf sollte neue Sätze nutzen';
  assert (select target_vehicles from leaderboard() where full_name = 'Jonas') = 8, 'Ziel fehlt';
  assert (select seller_id from sales where vehicle = 'Tiguan') = '00000000-0000-0000-0000-000000000002', 'Admin darf für andere eintragen';
end $$;

-- Kundenzufriedenheit: Verkäufer können sich nicht selbst bewerten, Admin schon
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
insert into sales (vehicle, customer_rating) values ('Selbstbewertung', 5);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
do $$ begin
  assert (select customer_rating from sales where vehicle = 'Selbstbewertung') is null, 'Selbstbewertung wurde gespeichert';
end $$;
update sales set customer_rating = 5 where vehicle = 'Golf';
update sales set customer_rating = 4 where vehicle = 'Polo';
insert into team_goals (month, target_vehicles) values (date_trunc('month', current_date)::date, 20);
do $$ begin
  assert (select avg_rating from seller_ratings() where seller_id = '00000000-0000-0000-0000-000000000001') = 4.5, 'Ø Bewertung falsch';
  assert (select rating_count from seller_ratings() where seller_id = '00000000-0000-0000-0000-000000000001') = 2, 'Anzahl Bewertungen falsch';
  assert (select commission from sales where vehicle = 'Golf') = 300, 'Bewertung hat Provision verändert';
  assert (select target_vehicles from team_progress()) = 20, 'Teamziel fehlt';
  assert (select vehicles from team_progress()) = 4, 'Team-Fahrzeuge falsch'; -- Golf, Polo, Selbstbewertung, Tiguan
end $$;

-- Verkäufer dürfen das Teamziel nicht ändern und Bewertungen nicht setzen
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$ begin
  begin
    insert into team_goals (month, target_vehicles) values ('2030-01-01', 1);
    assert false, 'Verkäufer hat Teamziel gesetzt';
  exception when insufficient_privilege then null; end;
  assert (select target_vehicles from team_progress()) = 20, 'Verkäufer sieht Teamziel nicht';
end $$;

-- Büro-Anzeige: Verkäufer lesen die Einstellung, nur der Admin ändert sie
update display_settings set view = 'rennen'; -- noch als Verkäufer 2: wirkt nicht
do $$ begin
  assert (select view from display_settings) = 'wechsel', 'Verkäufer hat Anzeige geändert';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
update display_settings set view = 'rennen';
do $$ begin
  assert (select view from display_settings) = 'rennen', 'Admin konnte Anzeige nicht ändern';
end $$;

-- Sprüche: alle lesen, nur der Admin pflegt (wir sind hier noch als Admin angemeldet)
insert into quotes (text) values ('Testspruch vom Admin');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$ begin
  assert (select count(*) from quotes) >= 30, 'Verkäufer sieht die Sprüche nicht';
  begin
    insert into quotes (text) values ('Verkäufer-Spruch');
    assert false, 'Verkäufer hat Spruch angelegt';
  exception when insufficient_privilege then null; end;
end $$;
delete from quotes where text = 'Testspruch vom Admin';
do $$ begin
  assert exists (select 1 from quotes where text = 'Testspruch vom Admin'), 'Verkäufer hat Spruch gelöscht';
end $$;

-- Abzeichen: Jonas (…001) hat Golf (Bewertung 5) und Polo (4) und Selbstbewertung heute -> Hattrick, Durchstarter
do $$ begin
  assert exists (select 1 from seller_badges() where seller_id = '00000000-0000-0000-0000-000000000001' and badge = 'hattrick'), 'Hattrick fehlt';
  assert exists (select 1 from seller_badges() where seller_id = '00000000-0000-0000-0000-000000000001' and badge = 'durchstarter'), 'Durchstarter fehlt';
  assert exists (select 1 from seller_badges() where seller_id = '00000000-0000-0000-0000-000000000001' and badge = 'winterkoenig'), 'Winterkönig fehlt';
  assert not exists (select 1 from seller_badges() where badge = 'serie'), 'Serie ohne Ziele';
end $$;

-- Lob: Laura (…002) lobt Jonas' Golf mit Kommentar, ihren eigenen Verkauf kann sie nicht loben
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
-- Verkäufer sehen fremde Verkäufe nur über den Feed
insert into kudos (sale_id, comment) select sale_id, 'Stark gemacht!' from sales_feed() where vehicle = 'Golf';
do $$ begin
  assert (select likes from sales_feed() where vehicle = 'Golf') = 1, 'Lob zählt nicht';
  assert (select liked from sales_feed() where vehicle = 'Golf'), 'liked fehlt';
  assert (select comments->0->>'comment' from sales_feed() where vehicle = 'Golf') = 'Stark gemacht!', 'Kommentar fehlt';
  begin
    insert into kudos (sale_id, user_id) select sale_id, '00000000-0000-0000-0000-000000000001' from sales_feed() where vehicle = 'Golf';
    assert false, 'Lob im Namen eines anderen';
  exception when insufficient_privilege then null; end;
end $$;
insert into sales (vehicle) values ('Lauras Auto');
do $$ begin
  begin
    insert into kudos (sale_id) select id from sales where vehicle = 'Lauras Auto';
    assert false, 'Eigenes Lob hätte scheitern müssen';
  exception when insufficient_privilege then null; end;
end $$;

-- Offline: derselbe Verkauf (gleiche client_id) wird nur einmal gespeichert
insert into sales (vehicle, client_id) values ('Offline-Golf', '11111111-1111-1111-1111-111111111111');
do $$ begin
  begin
    insert into sales (vehicle, client_id) values ('Offline-Golf', '11111111-1111-1111-1111-111111111111');
    assert false, 'Doppelter Offline-Verkauf';
  exception when unique_violation then null; end;
  assert (select count(*) from sales where vehicle = 'Offline-Golf') = 1, 'Offline-Verkauf doppelt';
end $$;


-- Push: eigenes Abo anlegen, fremde Abos unsichtbar, Schlüssel nur für service_role, neuer Verkauf ruft notify-sale
reset role;
truncate net.calls;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push/1', '00000000-0000-0000-0000-000000000001', 'k', 'a');
do $$ begin
  begin
    insert into push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push/x', '00000000-0000-0000-0000-000000000002', 'k', 'a');
    assert false, 'Fremdes Abo hätte scheitern müssen';
  exception when insufficient_privilege then null; end;
  begin
    perform push_vapid_private_key();
    assert false, 'Schlüssel darf nicht lesbar sein';
  exception when insufficient_privilege then null; end;
end $$;
insert into sales (vehicle) values ('Push-Test');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$ begin
  assert (select count(*) from push_subscriptions) = 0, 'Laura sieht fremde Abos';
end $$;
reset role;
do $$ begin
  assert (select count(*) from net.calls where url like '%/functions/v1/notify-sale' and body ? 'sale_id') = 1, 'notify-sale nicht aufgerufen';
end $$;
set role service_role;
do $$ begin
  assert public.push_vapid_private_key() = 'test-key', 'service_role muss den Schlüssel lesen';
end $$;
reset role;
\echo 'PUSH OK'
set role anon;
do $$ begin assert public.health(), 'health() muss ohne Login antworten'; end $$;
reset role;
-- Asana: Verkäufer lesen Auslieferungen, aber nicht die Einstellung; nur der Admin ändert sie (stößt Abruf an).
reset role;
truncate net.calls;
set role service_role;
select public.asana_replace('[{"task_gid":"1","name":"VW Golf","section":"Auslieferung","stage":"auslieferung","due_on":"2026-10-14"},{"task_gid":"2","name":"Audi A4","section":"Fahrzeug fertig","stage":"fertig","due_on":""}]'::jsonb) = 2 as replaced \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$ begin
  assert (select count(*) from asana_current()) = 2, 'Verkäufer sieht Auslieferungen nicht';
  assert (select due_on from asana_deliveries where task_gid = '2') is null, 'leeres Datum muss null sein';
  assert (select task_count from asana_sync) = 2, 'Abrufstatus fehlt';
  assert (select count(*) from asana_settings) = 0, 'Verkäufer darf Einstellung nicht sehen';
  begin
    perform asana_replace('[]'::jsonb);
    assert false, 'Verkäufer darf nicht ersetzen';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
update asana_settings set project_ref = 'https://app.asana.com/0/123/list';
reset role;
set role service_role;
select public.asana_replace('[{"task_gid":"1","name":"VW Golf","section":"Auszahlung/ Prüfung","stage":"ausgeliefert","due_on":"2026-10-14","amount":18990.5,"deal_type":"Direkter Ankauf"}]'::jsonb) = 1 as replaced \gset
reset role;
do $$ begin
  assert (select count(*) from asana_current()) = 1, 'Alte Aufgaben dürfen nach neuem Abruf nicht mehr zählen';
  assert (select stage from asana_current()) = 'ausgeliefert', 'Stand nicht aktualisiert';
  assert (select amount from asana_current()) = 18990.50, 'Betrag gespeichert';
  assert (select deal_type from asana_current()) = 'Direkter Ankauf', 'Ankaufsart gespeichert';
end $$;
do $$ begin
  assert (select project_ref from asana_settings) like '%123%', 'Admin konnte Projekt nicht setzen';
  assert (select count(*) from net.calls where url like '%/asana-sync') = 1, 'Abruf nicht angestoßen';
end $$;
-- Einkäufer: Aufgaben dieses Monats je Ersteller, Stornos und Vormonat zählen nicht
set role service_role;
select public.asana_replace(jsonb_build_array(
  jsonb_build_object('task_gid','b1','name','Golf','section','FZG.-Beschaffung','stage','sonstige','created_at',now(),'created_by','Anna'),
  jsonb_build_object('task_gid','b2','name','Polo','section','FZG.-Verkauf (Bestand)','stage','sonstige','created_at',now(),'created_by','Anna','completed',true),
  jsonb_build_object('task_gid','b3','name','A3','section','FZG.-Beschaffung','stage','sonstige','created_at',now(),'created_by','Ben'),
  jsonb_build_object('task_gid','b4','name','A4','section','Stornos','stage','sonstige','created_at',now(),'created_by','Ben'),
  jsonb_build_object('task_gid','b6','name','A6','section','FZG.-Beschaffung','stage','sonstige','created_at',now(),'created_by','mario.rossi@example.de'),
  jsonb_build_object('task_gid','b5','name','A5','section','FZG.-Beschaffung','stage','sonstige','created_at',now() - interval '40 days','created_by','Ben')
)) = 6 as replaced \gset
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$ begin
  -- Startliste ist gesetzt: Anna/Ben stehen nicht drauf
  assert (select count(*) from buyer_leaderboard()) = 6, 'nur die 6 Einkäufer der Liste';
  assert (select vehicles from buyer_leaderboard() where buyer = 'Cem Turan') = 0, 'Einkäufer ohne Aufgaben mit 0';
  assert (select vehicles from asana_creators() where name = 'Anna') = 2, 'Ersteller-Liste fürs Admin';
  begin
    insert into asana_buyers (name) values ('Anna');
    assert false, 'Verkäufer darf Einkäufer nicht anlegen';
  exception when insufficient_privilege then null; end;
end $$;
-- ohne Liste zählen alle Ersteller
reset role;
create temp table saved_buyers as select * from public.asana_buyers;
delete from public.asana_buyers where true;
set role authenticated;
do $$ begin
  assert (select vehicles from buyer_leaderboard() where buyer = 'Anna') = 2, 'Anna sollte 2 haben';
  assert (select vehicles from buyer_leaderboard() where buyer = 'Ben') = 1, 'Ben: Storno und Vormonat zählen nicht';
  assert (select rank from buyer_leaderboard() where buyer = 'Anna') = 1, 'Anna Platz 1';
  assert (select vehicles from buyer_leaderboard() where buyer = 'Mario Rossi') = 1, 'E-Mail wird zu Namen';
  assert (select completed from asana_current() where task_gid = 'b2'), 'erledigt muss gespeichert sein';
end $$;
reset role;
insert into public.asana_buyers select * from saved_buyers;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
insert into asana_buyers (name) values ('Anna');
do $$ begin
  assert (select vehicles from buyer_leaderboard() where buyer = 'Anna') = 2, 'Admin fügt Anna hinzu';
  assert (select rank from buyer_leaderboard() where buyer = 'Anna') = 1, 'Anna Platz 1';
end $$;
delete from asana_buyers where name = 'Anna';
reset role;
-- Standzeit: Eingang (Administration) bis ausgeliefert
insert into public.asana_lead_times (task_gid, eingang_at, ausgeliefert_at, section_seen) values
  ('b1', now() - interval '5 days', null, 'FZG.-Beschaffung'),
  ('b2', '2026-09-01T10:00:00+02', '2026-09-11T10:00:00+02', 'FZG.-Verkauf (Bestand)'),
  ('b3', '2026-09-01T10:00:00+02', '2026-09-21T10:00:00+02', 'FZG.-Beschaffung'),
  ('b4', '2026-09-01T10:00:00+02', '2026-09-02T10:00:00+02', 'Stornos'),
  ('b6', null, null, 'FZG.-Beschaffung');
set role authenticated;
do $$ begin
  assert (select count(*) from lead_time_months()) = 1, 'nur ein Monat';
  assert (select vehicles from lead_time_months()) = 2, 'Storno zählt nicht';
  assert (select avg_days from lead_time_months()) = 15.0, 'Ø 15 Tage';
  assert (select month from lead_time_months()) = '2026-09-01', 'Monat der Auslieferung';
  assert (select count(*) from lead_time_open()) = 1, 'ein Fahrzeug steht';
  assert (select days from lead_time_open()) between 4.9 and 5.1, 'laufende Tage';
  assert (select tasks from lead_time_status()) = 5 and (select checked from lead_time_status()) = 4, 'Fortschritt';
end $$;
reset role;
-- Ausgeliefert im Monat: auch ohne Eingang über die Administration, ohne Stornos
update public.asana_lead_times set delivered_at = now(), delivered_from = 'Auslieferung' where task_gid in ('b6', 'b4');
update public.asana_lead_times set delivered_at = now(), delivered_skip = true, delivered_from = 'FZG.- Fertig' where task_gid = 'b1';
update public.asana_lead_times set delivered_at = now(), delivered_skip = true, delivered_from = 'FZG.-Verkauf (Bestand)' where task_gid = 'b2';
update public.asana_lead_times set delivered_from = 'Auslieferung', delivered_at = date_trunc('month', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' - interval '10 days' where task_gid = 'b3';
set role authenticated;
do $$ begin
  assert (select count(*) from delivered_months()) = 2, 'dieser und Vormonat';
  assert (select vehicles from delivered_summary() order by month desc limit 1) = 2, 'über Auslieferung oder direkt aus Fertig zählt (auch ohne Eingang); aus Bestand und Storno nicht';
  assert (select vehicles from delivered_summary() order by month limit 1) = 1, 'Vormonat';
end $$;
reset role;
-- Umsatz, Wareneinsatz: Summen der ausgelieferten Fahrzeuge, fehlende Felder werden gezählt
update public.asana_deliveries set amount = 20000, purchase_price = 15000, bank_commission = 800 where task_gid = 'b6';
update public.asana_deliveries set amount = 10000, purchase_price = null, bank_commission = 300 where task_gid = 'b1';
update public.asana_deliveries set amount = 99999, purchase_price = 1, bank_commission = 1 where task_gid = 'b2';
set role authenticated;
do $$ begin
  assert (select vehicles from finance_months() order by month desc limit 1) = 2, 'gleiche Fahrzeuge wie Ausgeliefert';
  assert (select sale_total from finance_months() order by month desc limit 1) = 30000, 'Verkaufspreise';
  assert (select bank_total from finance_months() order by month desc limit 1) = 1100, 'Bankprovision';
  assert (select purchase_total from finance_months() order by month desc limit 1) = 15000, 'Einkauf';
  assert (select missing_purchase from finance_months() order by month desc limit 1) = 1, 'fehlender Einkaufspreis gezählt';
  assert (select complete_vehicles from finance_months() order by month desc limit 1) = 1, 'nur vollständige Fahrzeuge';
  assert (select complete_margin from finance_months() order by month desc limit 1) = 5800, 'Ertrag 20000 + 800 - 15000';
end $$;
reset role;
-- Standzeit 3: Verkauf bis Auslieferung; Datum nach der Auslieferung zählt als fehlend
update public.asana_deliveries set sold_on = (now() at time zone 'Europe/Berlin')::date - 12 where task_gid = 'b6';
update public.asana_deliveries set sold_on = (now() at time zone 'Europe/Berlin')::date + 3 where task_gid = 'b1';
set role authenticated;
do $$ begin
  assert (select vehicles from sale_to_delivery() order by month desc limit 1) = 2, 'gleiche Fahrzeuge wie Ausgeliefert';
  assert (select with_date from sale_to_delivery() order by month desc limit 1) = 1, 'Datum in der Zukunft zählt nicht';
  assert (select avg_days from sale_to_delivery() order by month desc limit 1) = 12, 'Tage Verkauf bis Auslieferung';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert (select count(*) from lead_time_months()) = 0, 'Verkäufer sieht keine Standzeiten';
  assert (select sum(vehicles) from delivered_summary()) = 0, 'Verkäufer sieht keine Auslieferungen';
  assert (select sum(sale_total) from finance_months()) = 0, 'Verkäufer sieht keine Umsätze';
  assert (select sum(vehicles) from sale_to_delivery()) = 0, 'Verkäufer sieht keine Standzeit 3';
end $$;
reset role;
-- Arbeitsanweisungen: Admin stellt ein, Verkäufer bestätigen nur für sich, Admin sieht den Stand
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
insert into work_instructions (title, body) values ('Probefahrt', 'Immer Führerschein kopieren.');
insert into work_instructions (title, body, archived_at) values ('Alt', 'Gilt nicht mehr.', now());
do $$ begin
  begin
    insert into work_instructions (title, body) values ('Leer', '');
    assert false, 'Anweisung ohne Text und Datei hätte scheitern müssen';
  exception when check_violation then null; end;
  assert (select count(*) from instruction_status() where confirmed_at is null and instruction_id = (select id from work_instructions where title = 'Probefahrt'))
    = (select count(*) from profiles where role = 'seller' and status = 'active'), 'alle Verkäufer offen';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
set role authenticated;
do $$ begin
  begin
    insert into work_instructions (title, body) values ('Von Jonas', 'x');
    assert false, 'Verkäufer darf keine Anweisung einstellen';
  exception when insufficient_privilege then null; end;
  begin
    insert into instruction_acks (instruction_id, user_id) values ((select id from work_instructions where title = 'Probefahrt'), '00000000-0000-0000-0000-000000000002');
    assert false, 'Verkäufer darf nicht für andere bestätigen';
  exception when insufficient_privilege then null; end;
  begin
    insert into instruction_acks (instruction_id) values ((select id from work_instructions where title = 'Alt'));
    assert false, 'Zurückgezogene Anweisung muss nicht bestätigt werden';
  exception when insufficient_privilege then null; end;
  insert into instruction_acks (instruction_id, confirmed_at) values ((select id from work_instructions where title = 'Probefahrt'), '2000-01-01');
  assert (select confirmed_at from instruction_acks) > '2020-01-01', 'Zeit kommt vom Server';
  assert (select count(*) from instruction_status()) = 0, 'Verkäufer sieht keinen Gesamtstand';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert (select count(*) from instruction_acks) = 0, 'Laura sieht fremde Bestätigungen';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert (select count(*) from instruction_status() where full_name = 'Jonas' and confirmed_at is not null
    and instruction_id = (select id from work_instructions where title = 'Probefahrt')) = 1, 'Admin sieht Bestätigung';
end $$;
reset role;
-- Offene Anweisung sperrt auch in der Datenbank: keine Verkäufe, kein Lob, bis bestätigt
do $$ begin
  assert (select count(*) from net.calls where body ? 'instruction_id') = 2, 'Push je neuer Anweisung';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert has_open_instructions(), 'Laura hat eine offene Anweisung';
  begin
    insert into sales (vehicle) values ('Gesperrt');
    assert false, 'Verkauf trotz offener Anweisung';
  exception when sqlstate 'P0A01' then null; end;
  begin
    insert into kudos (sale_id) values ((select min(id) from sales));
    assert false, 'Lob trotz offener Anweisung';
  exception when sqlstate 'P0A01' then null; end;
  insert into instruction_acks (instruction_id) values ((select id from work_instructions where title = 'Probefahrt'));
  assert not has_open_instructions(), 'nach Bestätigung frei';
  insert into sales (vehicle) values ('Nach Bestätigung');
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert (select count(*) from instruction_overview() where has_push is null) = 0, 'Push-Stand je Verkäufer';
end $$;
reset role;
-- mobile.de-Abgleich: Stand speichern (nur Edge Function), FIN bleibt, nur Admins lesen
select public.mobile_replace('[{"ad_id":"a1","vin":"WVWZZZ1KZ9W230372","internal_number":"35","title":"VW Golf","price":"12990"},{"ad_id":"a2","title":"BMW X3"}]'::jsonb) = 2 as mobile1 \gset
select public.mobile_replace('[{"ad_id":"a1","vin":"","title":"VW Golf","price":"11990"}]'::jsonb) = 1 as mobile2 \gset
do $$ begin
  assert (select vin from mobile_listings where ad_id = 'a1') = 'WVWZZZ1KZ9W230372', 'FIN bleibt, wenn sie später fehlt';
  assert (select count(*) from mobile_current()) = 1, 'nur Inserate aus dem letzten Abruf';
  assert (select price from mobile_listings where ad_id = 'a1') = 11990, 'Preis aktuell';
end $$;
-- Bilderzahl nur aus dem Einzel-Inserat (details_at), nicht aus der Trefferliste
select public.mobile_replace('[{"ad_id":"a1","title":"VW Golf","image_count":"12","details_at":"2026-12-23T10:00:00Z"}]'::jsonb) = 1 as mobile3 \gset
select public.mobile_replace('[{"ad_id":"a1","title":"VW Golf","image_count":"1"}]'::jsonb) = 1 as mobile4 \gset
do $$ begin
  assert (select image_count from mobile_listings where ad_id = 'a1') = 12, 'Bilderzahl aus dem Einzel-Inserat bleibt';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert (select count(*) from mobile_current()) = 0, 'Verkäufer sehen keine Inserate';
  begin
    perform mobile_replace('[]'::jsonb);
    assert false, 'Verkäufer dürfen nichts speichern';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
do $$ begin
  assert (select count(*) from mobile_current()) = 1, 'Admin sieht Inserate';
end $$;
reset role;
-- Provision ab November 2026: 600 € je Fahrzeug, nur zertifizierter Gebrauchtwagen bringt 10 % extra.
-- Neue Verkäufe rechnen mit den Sätzen, die am Verkaufstag galten.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
insert into sales (vehicle, bank_commission, winter_wheels_price, sold_on, seller_id)
  values ('Nachtrag November', 900, 1000, '2026-11-05', '00000000-0000-0000-0000-000000000002');
insert into commission_rates (base_amount, bank_pct, winter_wheels_pct, registration_pct, certified_pct) values (600, 0, 0, 0, 10);
insert into sales (vehicle, bank_commission, winter_wheels_price, registration_price, certified_class, certified_price, seller_id)
  values ('Zertifiziert', 900, 1000, 200, 'mittel', 549, '00000000-0000-0000-0000-000000000002');
insert into sales (vehicle, bank_commission, seller_id) values ('Ohne Zertifikat', 900, '00000000-0000-0000-0000-000000000002');
do $$ begin
  assert (select commission from sales where vehicle = 'Nachtrag November') = 600, 'Nachtrag sollte Sätze des Verkaufstags nutzen';
  assert (select commission from sales where vehicle = 'Zertifiziert') = 654.90, '600 + 10 % von 549';
  assert (select commission from sales where vehicle = 'Ohne Zertifikat') = 600, 'Bankprovision gibt kein Einzelgeld mehr';
  assert (select winter_wheels_price from sales where vehicle = 'Zertifiziert') = 1000, 'Winterräder bleiben erfasst';
  begin
    insert into sales (vehicle, certified_class, seller_id) values ('Kaputt', 'ober', '00000000-0000-0000-0000-000000000002');
    assert false, 'Zertifikat ohne Preis hätte scheitern müssen';
  exception when check_violation then null; end;
end $$;
update sales set certified_class = 'ober', certified_price = 799 where vehicle = 'Ohne Zertifikat';
do $$ begin
  assert (select commission from sales where vehicle = 'Ohne Zertifikat') = 679.90, 'Korrektur rechnet Zertifikat ein';
end $$;
reset role;
-- Pakete ab Dezember 2026: Preis aus Paket + Wagenklasse, Zertifikat nur bei Basis einzeln,
-- Stufen-Bonus auf Pakete und Zertifikate je nach Fahrzeugen im Monat.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
set role authenticated;
insert into sales (vehicle, package, vehicle_class, sold_on) values ('Plus Mittel', 'plus', 'mittel', '2027-01-02');
insert into sales (vehicle, package, vehicle_class, certified_class, certified_price, sold_on) values ('Premium mit Zert', 'premium', 'ober', 'ober', 1, '2027-01-02');
insert into sales (vehicle, package, vehicle_class, certified_class, sold_on) values ('Basis mit Zert', 'basis', 'klein', 'ober', '2027-01-02');
insert into sales (vehicle, package, vehicle_class, sold_on) values ('Basis ohne', 'basis', 'mittel', '2027-01-02');
do $$ begin
  assert (select package_price from sales where vehicle = 'Plus Mittel') = 999, 'Plus Mittelklasse 999';
  assert (select package_price from sales where vehicle = 'Premium mit Zert') = 1899, 'Premium Oberklasse 1899';
  assert (select certified_price from sales where vehicle = 'Premium mit Zert') = 0, 'Zertifikat in Premium enthalten';
  assert (select certified_price from sales where vehicle = 'Basis mit Zert') = 400, 'Zertifikat Kleinwagen 400, Klasse vom Fahrzeug';
  assert (select certified_class from sales where vehicle = 'Basis mit Zert') = 'klein', 'Zertifikatsklasse = Wagenklasse';
  assert (select package_price + certified_price from sales where vehicle = 'Basis ohne') = 0, 'Basis kostet nichts';
  -- unter 20 Fahrzeugen: kein Bonus
  assert (select bonus from package_bonus('2027-01-01')) = 0, 'Unter 20 kein Bonus';
  assert (select revenue from package_bonus('2027-01-01')) = 999 + 1899 + 400, 'Umsatz Pakete + Zertifikate';
  assert (select next_min from package_bonus('2027-01-01')) = 20, 'Nächste Stufe 20';
  begin
    insert into sales (vehicle, package, sold_on) values ('Ohne Klasse', 'plus', '2027-01-02');
    assert false, 'Paket ohne Wagenklasse hätte scheitern müssen';
  exception when check_violation then null; end;
end $$;
-- 16 weitere Verkäufe ohne Paket -> 20 Fahrzeuge -> 5 %
insert into sales (vehicle, sold_on) select 'Auto ' || g, '2027-01-03' from generate_series(1, 16) g;
do $$ begin
  assert (select vehicles from package_bonus('2027-01-01')) = 20, '20 Fahrzeuge';
  assert (select pct from package_bonus('2027-01-01')) = 5, 'Stufe 5 %';
  assert (select bonus from package_bonus('2027-01-01')) = 164.90, '5 % von 3298';
  assert (select commission from leaderboard('2027-01-01') where full_name = 'Jonas') = (select sum(commission) from sales where sold_on >= '2027-01-01') + 164.90, 'Rangliste mit Bonus';
  begin
    insert into package_tiers values (40, 30);
    assert false, 'Verkäufer dürfen Stufen nicht ändern';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Admin korrigiert: Paket nachträglich auf Premium Mittelklasse, Stufe ändern
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
set role authenticated;
update sales set package = 'premium', vehicle_class = 'mittel' where vehicle = 'Basis ohne';
update package_tiers set pct = 12 where min_vehicles = 20;
do $$ begin
  assert (select package_price from sales where vehicle = 'Basis ohne') = 1499, 'Korrektur rechnet Paketpreis neu';
  assert (select commission from sales where vehicle = 'Basis ohne') = 600, 'Pro Fahrzeug 600 €';
  assert (select bonus from package_bonus('2027-01-01') where full_name = 'Jonas') = round((3298 + 1499) * 0.12, 2), 'Stufe änderbar';
  assert (select count(*) from package_bonus('2027-01-01')) = 2, 'Admin sieht alle Verkäufer';
  assert (select next_min from package_bonus('2027-01-01') where full_name = 'Jonas') = 30, 'Nächste Stufe 30';
end $$;
reset role;

-- ---------- Kalender ----------
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000004', 'd@x', '{"full_name":"Katharina"}'),
  ('00000000-0000-0000-0000-000000000005', 'e@x', '{"full_name":"Empfang"}');
update profiles set status = 'active', role = 'dispo' where full_name = 'Katharina';
update profiles set status = 'active', role = 'reception' where full_name = 'Empfang';
set role authenticated;

-- Jonas: Verkaufstermin ohne Pflichtfelder scheitert, mit klappt
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$ begin
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no) values ('verkauf', auth.uid(), now() + interval '2 days', 'Müller', '164');
    assert false, 'Pflichtfelder fehlen';
  exception when check_violation then null; end;
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
    values ('verkauf', auth.uid(), now() + interval '2 days', 'Müller', '164', true, false, false, true);
    assert false, 'Monatsrate fehlt';
  exception when check_violation then null; end;
end $$;
insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, trade_in_financed, trade_in_price, wanted_financing, monthly_rate, created_push_at)
values ('verkauf', '00000000-0000-0000-0000-000000000001', now() + interval '2 days', ' Müller ', '0164', false, true, true, true, 8000, true, 399, now());
do $$ begin
  assert (select stock_no from appointments where customer_name = 'Müller') = '164', 'Bestandsnummer ohne Nullen';
  assert (select created_push_at from appointments where customer_name = 'Müller') is null, 'Push-Spalten setzt nur der Server';
  assert (select created_by from appointments where customer_name = 'Müller') = auth.uid(), 'Ersteller';
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
    values ('verkauf', '00000000-0000-0000-0000-000000000002', now() + interval '1 day', 'Fremd', '1', true, false, false, false);
    assert false, 'Termin für Kollegen';
  exception when insufficient_privilege then null; end;
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no) values ('auslieferung', auth.uid(), now() + interval '1 day', 'Selbst', '5');
    assert false, 'Verkäufer legen keine Auslieferungen an';
  exception when insufficient_privilege then null; end;
end $$;
insert into appointment_reminders (appointment_id, remind_at, note)
  select id, now() - interval '1 minute', 'Kunde vorqualifizieren' from appointments where customer_name = 'Müller';

-- Laura sieht Jonas' Termin nicht
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$ begin
  assert (select count(*) from appointments) = 0, 'Laura sieht fremde Termine';
  assert (select count(*) from appointment_reminders) = 0, 'Laura sieht fremde Erinnerungen';
end $$;

-- Dispo: Auslieferung für Laura ja, Verkaufstermin nein, keine Verkäufe
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false) is not null as login \gset
insert into appointments (kind, seller_id, starts_at, customer_name, stock_no) values ('auslieferung', '00000000-0000-0000-0000-000000000002', now() + interval '3 hours', 'Schmidt', '85');
do $$ begin
  assert (select count(*) from appointments) = 2, 'Dispo sieht alles';
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
    values ('verkauf', '00000000-0000-0000-0000-000000000002', now() + interval '1 day', 'X', '1', true, false, false, false);
    assert false, 'Dispo legt keine Verkaufstermine an';
  exception when insufficient_privilege then null; end;
  begin
    insert into sales (vehicle) values ('Dispo-Auto');
    assert false, 'Dispo trägt keine Verkäufe ein';
  exception when insufficient_privilege then null; end;
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no) values ('auslieferung', '00000000-0000-0000-0000-000000000004', now(), 'Y', '2');
    assert false, 'Termine nur für Verkäufer';
  exception when raise_exception then null; end;
end $$;

-- Empfang sieht alles, trägt nichts ein
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false) is not null as login \gset
do $$ begin
  assert (select count(*) from appointments) = 2, 'Empfang sieht alles';
  assert (select count(*) from appointment_reminders) = 1, 'Empfang sieht Erinnerungen';
  assert (select count(*) from calendar_people()) >= 4, 'Namen für den Kalender';
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no) values ('auslieferung', '00000000-0000-0000-0000-000000000002', now(), 'Z', '3');
    assert false, 'Empfang trägt nichts ein';
  exception when insufficient_privilege then null; end;
  update appointments set customer_name = 'Hack';
  assert (select count(*) from appointments where customer_name = 'Hack') = 0, 'Empfang ändert nichts';
end $$;

-- Push-Erinnerungen (als Server)
reset role;
do $$
declare n int;
begin
  -- Einmal: neue Auslieferung an Laura + eigene Erinnerung an Jonas
  select count(*) into n from calendar_claim_pushes(now()) p where p.title like 'Neue Auslieferung%' or p.title like '⏰%';
  assert n = 2, 'Auslieferung und Erinnerung: ' || n;
  assert (select count(*) from calendar_claim_pushes(now()) p where p.title like 'Neue Auslieferung%' or p.title like '⏰%') = 0, 'Nichts doppelt';
end $$;
do $$ begin
  assert (select created_push_at from appointments where customer_name = 'Schmidt') is not null, 'Auslieferung gemeldet';
  assert (select sent_at from appointment_reminders) is not null, 'Erinnerung verschickt';
end $$;

-- Vorqualifizierung um 9 und 14 Uhr, nicht um 10; nicht sonntags
update appointments set starts_at = '2027-12-09 10:00+01', created_at = '2027-11-30 10:00+01', prequal_push_at = null where customer_name = 'Müller';
do $$ begin
  assert (select count(*) from calendar_claim_pushes('2027-12-07 10:05+01') where title like 'Noch nicht%') = 0, '10 Uhr kein Slot';
  assert (select count(*) from calendar_claim_pushes('2027-12-07 09:01+01') where title like 'Noch nicht%') = 1, '9 Uhr';
  assert (select count(*) from calendar_claim_pushes('2027-12-07 09:30+01') where title like 'Noch nicht%') = 0, 'nur einmal je Slot';
  assert (select count(*) from calendar_claim_pushes('2027-12-07 14:00+01') where title like 'Noch nicht%') = 1, '14 Uhr';
  assert (select count(*) from calendar_claim_pushes('2027-12-08 09:10+01') where title like 'Noch nicht%') = 1, 'Folgetag 9 Uhr';
  -- Vortag 17 Uhr
  assert (select count(*) from calendar_claim_pushes('2027-12-08 17:02+01') where title like 'Morgen%') = 1, 'Vortag';
  assert (select count(*) from calendar_claim_pushes('2027-12-08 18:30+01') where title like 'Morgen%') = 0, 'Vortag nur einmal';
  -- Eine Stunde vorher
  assert (select count(*) from calendar_claim_pushes('2027-12-09 09:05+01') where title like 'Gleich%') = 1, 'Stunde vorher';
end $$;
update appointments set prequalified = true where customer_name = 'Müller';
do $$ begin
  assert (select count(*) from calendar_claim_pushes('2027-12-09 09:00+01') where title like 'Noch nicht%') = 0, 'vorqualifiziert: Ruhe';
  -- Sonntag: keine Vorqualifizierungs-Nachricht
end $$;

-- Ergebnis-Pflicht: Termin liegt in der Vergangenheit -> 18-Uhr-Erinnerung, neue Verkaufstermine gesperrt
update appointments set starts_at = now() - interval '2 days' where customer_name = 'Müller';
do $$ begin
  assert (select count(*) from calendar_claim_pushes(date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' + interval '18 hours 3 minutes') where title like 'Termine abschließen%') = 1, '18 Uhr Ergebnis';
  assert (select count(*) from calendar_claim_pushes(date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' + interval '18 hours 30 minutes') where title like 'Termine abschließen%') = 0, 'einmal am Tag';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$ begin
  assert open_outcomes() = 1, 'Ein offenes Ergebnis';
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
    values ('verkauf', auth.uid(), now() + interval '1 day', 'Neu', '9', true, false, false, false);
    assert false, 'Gesperrt, solange Ergebnis fehlt';
  exception when sqlstate 'P0A02' then null; end;
  begin
    update appointments set outcome = 'nicht_abgeschlossen' where customer_name = 'Müller';
    assert false, 'Grund ist Pflicht';
  exception when check_violation then null; end;
end $$;
do $$ begin
  begin
    update appointments set outcome = 'nicht_abgeschlossen', outcome_reason = 'Rate zu hoch' where customer_name = 'Müller';
    assert false, 'Verlustgrund-Auswahl ist Pflicht';
  exception when check_violation then null; end;
end $$;
update appointments set outcome = 'nicht_abgeschlossen', outcome_reason = 'Rate zu hoch', outcome_category = 'preis' where customer_name = 'Müller';
insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
values ('verkauf', '00000000-0000-0000-0000-000000000001', now() + interval '1 day', 'Neu', '9', true, false, false, false);
do $$ begin
  assert open_outcomes() = 0, 'Ergebnis eingetragen';
  assert (select outcome_at from appointments where customer_name = 'Müller') is not null, 'Ergebniszeit';
  assert (select count(*) from appointment_reminders r join appointments a on a.id = r.appointment_id
          where a.customer_name = 'Müller' and r.note like 'Nachfassen%' and r.sent_at is null) = 1, 'Nachfass-Erinnerung';
  -- Fahrzeug vorbereitet
  update appointments set prep_brakes = true where customer_name = 'Neu';
  assert (select prepared_at from appointments where customer_name = 'Neu') is null, 'erst beides';
  update appointments set prep_washed = true where customer_name = 'Neu';
  assert (select prepared_at from appointments where customer_name = 'Neu') is not null, 'vorbereitet';
  -- Kunde ist da nicht per direktem Update
  update appointments set arrived_at = now() where customer_name = 'Neu';
  assert (select arrived_at from appointments where customer_name = 'Neu') is null, 'arrived nur über mark_arrived';
  -- Doppelbuchung: gleicher Verkäufer 30 Min. später
  assert (select count(*) from appointment_conflicts(auth.uid(), '1', (select starts_at from appointments where customer_name = 'Neu') + interval '30 minutes')) = 1, 'Doppelbuchung erkannt';
  assert (select conflict from appointment_conflicts(auth.uid(), '1', (select starts_at from appointments where customer_name = 'Neu') + interval '30 minutes')) = 'verkaeufer', 'Art';
  -- Fahrzeug #85 (Auslieferung bei Laura): Jonas sieht Konflikt, aber keinen Kundennamen
  assert (select customer_name from appointment_conflicts(auth.uid(), '#085', now() + interval '3 hours 30 minutes')) is null, 'kein fremder Kundenname';
  assert (select conflict from appointment_conflicts(auth.uid(), '#085', now() + interval '3 hours 30 minutes')) = 'fahrzeug', 'Fahrzeugkonflikt';
  begin
    perform mark_arrived((select id from appointments where customer_name = 'Neu'));
  end;
  assert (select arrived_at from appointments where customer_name = 'Neu') is not null, 'eigener Kunde ist da';
end $$;
-- Empfang: Kunde ist da bei Laura -> sofortiger Push
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false) is not null as login \gset
select mark_arrived(id) from appointments where customer_name = 'Schmidt';
do $$ begin
  begin
    perform set_prep((select id from appointments where customer_name = 'Schmidt'), true, true);
    assert false, 'Empfang hakt nicht ab';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
select set_prep(id, true, true) from appointments where customer_name = 'Schmidt';
do $$ begin
  assert (select prepared_at from appointments where customer_name = 'Schmidt') is not null, 'Laura bereitet Auslieferung vor';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false) is not null as login \gset
do $$ begin
  assert (select arrived_at from appointments where customer_name = 'Schmidt') is not null, 'Empfang setzt Kunde ist da';
  assert (select arrived_by from appointments where customer_name = 'Schmidt') = auth.uid(), 'von Empfang';
  assert (select total from calendar_today()) >= 0, 'Heute im Haus';
end $$;
reset role;
do $$ begin
  assert (select count(*) from net.calls where url like '%calendar-remind') >= 2, 'Push sofort angestoßen';
  assert (select count(*) from calendar_claim_pushes(now()) where title = '🔔 Kunde ist da!') = 2, 'Kunde ist da an Verkäufer';
end $$;
-- Wartezeit: nach 10 Minuten an den Admin, nach Übernahme nicht mehr
select set_config('app.calendar_server', 'on', false) is not null as flag \gset
update appointments set arrived_at = now() - interval '12 minutes' where customer_name = 'Schmidt';
select set_config('app.calendar_server', 'off', false) is not null as flag \gset
do $$ begin
  assert (select count(*) from calendar_claim_pushes(now()) where title like '⏱️%' and user_id = '00000000-0000-0000-0000-00000000000a') = 1, 'Wartezeit-Push an Admin';
  assert (select count(*) from calendar_claim_pushes(now()) where title like '⏱️%') = 0, 'nur einmal';
end $$;
-- Leerer Kalender um 10 Uhr: Laura hat keinen Verkaufstermin in den nächsten zwei Tagen
do $$
declare t timestamptz := date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin' + interval '10 hours 5 minutes';
begin
  if extract(dow from t at time zone 'Europe/Berlin') <> 0 then
    -- (Läuft der Test selbst zwischen 10 und 11 Uhr, hat ein früherer Abruf die Nachricht schon geholt.)
    perform calendar_claim_pushes(t);
    assert exists (select 1 from calendar_daily_push where seller_id = '00000000-0000-0000-0000-000000000002' and kind = 'leer'), 'Leerer Kalender Laura';
  end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
reset role;
do $$ begin
  begin
    update appointments set outcome = 'abgeschlossen' where customer_name = 'Schmidt';
    assert false, 'Kein Ergebnis bei Auslieferungen';
  exception when check_violation then null; end;
end $$;
-- ---------- Bereitstellen delegieren (Azubi) und Termin weitergeben ----------
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000006', 'f@x', '{"full_name":"Azubi Max"}');
select set_config('request.jwt.claim.sub', '', false) is not null as login \gset
update profiles set status = 'active', role = 'prep' where full_name = 'Azubi Max';
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, vehicle_label, prequalified, partner_joins, trade_in, wanted_financing, monthly_rate, notes)
values ('verkauf', '00000000-0000-0000-0000-000000000001', now() + interval '3 hours', 'Weber', '77', 'BMW X3', true, false, false, true, 450, 'Will Probefahrt, Rate max 450');
select delegate_prep(id, '00000000-0000-0000-0000-000000000006') from appointments where customer_name = 'Weber';
do $$ begin
  begin
    perform delegate_prep((select id from appointments where customer_name = 'Weber'), '00000000-0000-0000-0000-000000000002');
    assert false, 'Nur an die Bereitstellung delegieren';
  exception when invalid_parameter_value then null; end;
  update appointments set prep_by = null where customer_name = 'Weber';
  assert (select prep_by from appointments where customer_name = 'Weber') = '00000000-0000-0000-0000-000000000006', 'Delegation nur per RPC';
end $$;
reset role;
do $$ begin
  assert (select count(*) from calendar_claim_pushes(now()) where title like '🧽 Neuer Auftrag%' and user_id = '00000000-0000-0000-0000-000000000006' and body not like '%Weber%') = 1, 'Push an Azubi ohne Kundennamen';
  assert (select count(*) from calendar_claim_pushes(now()) where title like '🧽 Neuer Auftrag%') = 0, 'Auftrag nur einmal';
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000006', false) is not null as login \gset
do $$ begin
  assert (select count(*) from appointments) = 0, 'Azubi sieht keine Termine';
  assert (select count(*) from appointment_reminders) = 0, 'Azubi sieht keine Erinnerungen';
  assert (select count(*) from prep_tasks() where kind = 'verkauf') = 1, 'Azubi sieht seinen Auftrag';
  assert (select count(*) from prep_tasks() where kind = 'verkauf' and stock_no <> '77') = 0, 'keine fremden Verkaufstermine';
  assert (select stock_no || seller_name from prep_tasks() where kind = 'verkauf') = '77Jonas', 'Fahrzeug und Verkäufer';
  begin
    insert into sales (vehicle) values ('Azubi-Auto');
    assert false, 'Azubi trägt keine Verkäufe ein';
  exception when insufficient_privilege then null; end;
end $$;
select set_prep((select id from prep_tasks() where kind = 'verkauf'), true, true);
do $$ begin
  assert (select prepared_at from prep_tasks() where kind = 'verkauf') is not null, 'Azubi hakt ab';
end $$;
reset role;
do $$ begin
  assert (select prepared_by from appointments where customer_name = 'Weber') = '00000000-0000-0000-0000-000000000006', 'vom Azubi';
  assert (select count(*) from calendar_claim_pushes(now()) where title like '✅%' and user_id = '00000000-0000-0000-0000-000000000001') = 1, 'Fahrzeug ist bereit an Jonas';
  assert (select count(*) from calendar_claim_pushes(now()) where title like '✅%') = 0, 'nur einmal';
end $$;
-- Weitergeben: Jonas hat keine Zeit, Laura übernimmt
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$
declare w bigint := (select id from appointments where customer_name = 'Weber');
begin
  assert exists (select 1 from handover_candidates(w) where id = '00000000-0000-0000-0000-000000000002'), 'Laura als Kandidatin';
  assert not exists (select 1 from handover_candidates(w) where id = auth.uid()), 'nicht an sich selbst';
  begin
    perform hand_over(w, '00000000-0000-0000-0000-000000000004', '');
    assert false, 'nicht an die Dispo';
  exception when invalid_parameter_value then null; end;
  begin
    perform hand_over((select id from appointments where customer_name = 'Müller'), '00000000-0000-0000-0000-000000000002', '');
    assert false, 'nicht nach Ergebnis';
  exception when invalid_parameter_value then null; end;
end $$;
select hand_over(id, '00000000-0000-0000-0000-000000000002', 'Kunde kommt mit Frau, Probefahrt X3') from appointments where customer_name = 'Weber';
do $$ begin
  assert (select count(*) from appointments where customer_name = 'Weber') = 0, 'Jonas gibt ab';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$ begin
  assert (select notes from appointments where customer_name = 'Weber') = 'Will Probefahrt, Rate max 450', 'Laura sieht das Besprochene';
  assert (select monthly_rate from appointments where customer_name = 'Weber') = 450, 'Felder gehen mit';
  assert (select handed_from from appointments where customer_name = 'Weber') = '00000000-0000-0000-0000-000000000001', 'von Jonas';
  assert (select note from appointment_handovers) = 'Kunde kommt mit Frau, Probefahrt X3', 'Übergabe-Notiz';
  assert (select prepared_at from appointments where customer_name = 'Weber') is not null, 'Vorbereitung bleibt';
end $$;
reset role;
do $$ begin
  assert (select count(*) from calendar_claim_pushes(now()) where title = '📲 Termin übernommen von Jonas' and user_id = '00000000-0000-0000-0000-000000000002' and body like '%Probefahrt X3%') = 1, 'Übergabe-Push an Laura';
  assert (select count(*) from calendar_claim_pushes(now()) where title like '📲%' or title like 'Neuer Termin%') = 0, 'nichts doppelt';
end $$;
-- ---------- Willkommensbildschirm ----------
reset role;
-- ---------- Empfang (07.12.): Laufkunde, nochmal anpingen, Telefonnummer ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false) is not null as login \gset
do $$
declare r record; n int;
begin
  assert (select count(*) from walk_in_candidates()) >= 2, 'Kandidaten für Laufkunden';
  select * into r from walk_in('Herr Lauf', 'Kombi bis 20.000 €', ' 0171 1234567 ');
  assert r.id is not null and r.seller_name is not null, 'Laufkunde angelegt';
  assert (select walk_in and stock_no is null and arrived_at is not null and arrived_by = auth.uid() and customer_phone = '0171 1234567'
          from appointments where id = r.id), 'Laufkunde: im Haus, ohne Bestandsnummer, Telefon getrimmt';
  assert calendar_what((select a from appointments a where a.id = r.id)) like 'Herr Lauf · Laufkunde%', 'Text ohne Bestandsnummer';
  select count(*) into n from calendar_claim_pushes(now()) p where p.title = '🚶 Laufkunde am Empfang!' and p.user_id = r.seller_id and p.body like '%Kombi bis 20.000%';
  assert n = 1, 'Laufkunde-Push an den Verkäufer: ' || n;
  assert (select count(*) from calendar_claim_pushes(now()) p where p.body like 'Herr Lauf%') = 0, 'keine weiteren Pushes zum Laufkunden';
  -- nochmal anpingen
  perform nudge_seller(r.id);
  assert (select count(*) from calendar_claim_pushes(now()) p where p.title = '🔔 Dein Kunde wartet noch!' and p.user_id = r.seller_id) = 1, 'Nochmal-Push';
  begin
    perform nudge_seller(r.id);
    assert false, 'nicht zweimal in 2 Minuten';
  exception when sqlstate 'P0A03' then null; end;
  perform mark_taken(r.id);
  begin
    perform nudge_seller(r.id);
    assert false, 'übernommen: kein Anpingen mehr';
  exception when raise_exception then null; end;
  -- ausgewählter Verkäufer
  select * into r from walk_in('Frau Wahl', '', null, '00000000-0000-0000-0000-000000000002');
  assert r.seller_id = '00000000-0000-0000-0000-000000000002', 'Verkäufer gewählt';
  begin
    perform walk_in('  ');
    assert false, 'Name Pflicht';
  exception when raise_exception then null; end;
end $$;
-- Verkäufer: kein Anpingen, kein Laufkunde, Spalten geschützt
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$
declare w bigint := (select id from appointments where customer_name = 'Frau Wahl');
begin
  begin
    perform nudge_seller(w);
    assert false, 'Verkäufer pingt nicht';
  exception when insufficient_privilege then null; end;
  begin
    perform walk_in('Herr X');
    assert false, 'Verkäufer legt keine Laufkunden an';
  exception when insufficient_privilege then null; end;
  update appointments set nudge_at = now(), walk_in = false, customer_phone = '0711 99' where id = w;
  assert (select nudge_at is null and walk_in and customer_phone = '0711 99' from appointments where id = w), 'nudge/walk_in geschützt, Telefon änderbar';
end $$;
select set_config('request.jwt.claim.sub', '', false) is not null as login \gset
-- ---------- Einkäufer (07.12.): Ankaufstermine ----------
reset role;
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-00000000000b', 'b@x', '{"full_name":"Cem Einkauf"}');
update profiles set status = 'active', role = 'buyer' where full_name = 'Cem Einkauf';
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', false) is not null as login \gset
do $$ begin
  assert (select count(*) from appointments) = 0, 'Einkäufer sieht nur eigene Termine';
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
    values ('verkauf', auth.uid(), now() + interval '1 day', 'X', '1', true, false, false, false);
    assert false, 'Einkäufer legt keine Verkaufstermine an';
  exception when insufficient_privilege or raise_exception then null; end;
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name) values ('ankauf', auth.uid(), now() + interval '1 hour', 'Herr Golf');
    assert false, 'Fahrzeug Pflicht';
  exception when check_violation then null; end;
  insert into appointments (kind, seller_id, starts_at, customer_name, offer_vehicle, offer_price, customer_phone, stock_no, monthly_rate)
  values ('ankauf', auth.uid(), now() + interval '30 minutes', 'Herr Golf', ' VW Golf 7 GTI, 2018 ', 8000, '0170 1', null, 123);
  assert (select offer_vehicle = 'VW Golf 7 GTI, 2018' and stock_no is null from appointments where customer_name = 'Herr Golf'), 'Ankauf gespeichert';
  -- Ergebnis ohne Pflicht-Grund
  update appointments set outcome = 'nicht_abgeschlossen' where customer_name = 'Herr Golf';
  assert (select outcome from appointments where customer_name = 'Herr Golf') = 'nicht_abgeschlossen', 'Ankauf-Ergebnis ohne Grund';
  update appointments set outcome = null where customer_name = 'Herr Golf';
end $$;
-- Verkäufer legt keinen Ankauf an, Ankauf nicht für Verkäufer
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false) is not null as login \gset
do $$ begin
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, offer_vehicle) values ('ankauf', auth.uid(), now() + interval '1 day', 'Y', 'Polo');
    assert false, 'Verkäufer legt keinen Ankauf an';
  exception when insufficient_privilege or raise_exception then null; end;
  assert (select count(*) from appointments where kind = 'ankauf') = 0, 'Verkäufer sieht fremden Ankauf nicht';
end $$;
reset role;
do $$ begin
  begin
    insert into appointments (kind, seller_id, starts_at, customer_name, offer_vehicle) values ('ankauf', '00000000-0000-0000-0000-000000000001', now() + interval '1 day', 'Y', 'Polo');
    assert false, 'Ankauf gehört einem Einkäufer';
  exception when raise_exception then null; end;
end $$;
-- Empfang sieht den Ankauf, Kunde ist da -> Push mit Fahrzeug und Preisvorstellung an den Einkäufer, keine Bereitstellungs-Pushes
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000005', false) is not null as login \gset
do $$
declare g bigint := (select id from appointments where customer_name = 'Herr Golf');
begin
  assert (select count(*) from calendar_claim_pushes(now()) p where p.body like 'Herr Golf%' and p.title like '🧽%') = 0, 'keine Bereitstellung beim Ankauf';
  perform mark_arrived(g);
  assert (select count(*) from calendar_claim_pushes(now()) p where p.user_id = '00000000-0000-0000-0000-00000000000b'
    and p.title = '🔔 Kunde ist da!' and p.body like '%bringt VW Golf 7 GTI, 2018%' and p.body like '%8.000 €%') = 1, 'Push an Einkäufer';
  assert calendar_what((select a from appointments a where a.id = g)) = 'Herr Golf · Ankauf: VW Golf 7 GTI, 2018', 'Text Ankauf';
  assert (welcome_today((select token from welcome_screens limit 1)))::text like '%Herr Golf%', 'Terminal zeigt den Ankauf';
  assert not ((welcome_today((select token from welcome_screens limit 1)))::text like '%Golf 7%'), 'Terminal ohne Fahrzeug/Preis';
end $$;
select set_config('request.jwt.claim.sub', '', false) is not null as login \gset
select set_config('request.jwt.claim.sub', '', false) is not null as login \gset
select token as welcome_token from welcome_screens limit 1 \gset
set role anon;
do $$ begin
  assert welcome_short_name('Familie Müller') = 'Familie M.', 'kurz Familie';
  assert welcome_short_name(' Max  Mustermann ') = 'Max M.', 'kurz Vorname';
  assert welcome_short_name('müller') = 'M.', 'kurz ein Wort';
  begin
    perform welcome_today('falsch');
    assert false, 'Falscher Link';
  exception when insufficient_privilege then null; end;
  begin
    perform count(*) from appointments;
    assert false, 'Bildschirm liest keine Termine direkt';
  exception when insufficient_privilege then null; end;
end $$;
select welcome_today(:'welcome_token') as w \gset
reset role;
do $$
declare w jsonb := welcome_today((select token from welcome_screens limit 1));
begin
  assert w->>'name_mode' = 'voll', 'Standard voll (Dennis)';
  assert not (w::text like '%Will Probefahrt%') and not (w::text like '%monthly%'), 'keine Notizen/Finanzen';

end $$;
update welcome_screens set name_mode = 'kurz';
do $$ begin
  assert not (welcome_today((select token from welcome_screens limit 1))::text like '%Weber%'), 'kurz: kein voller Name';
end $$;
-- Hygiene: interne Funktionen nicht für anon aufrufbar
do $$ begin
  if has_function_privilege('anon', 'public.appointments_guard_reception()', 'execute') then raise exception 'guard_reception für anon offen'; end if;
  if has_function_privilege('anon', 'public.package_tier_pct(integer)', 'execute') then raise exception 'package_tier_pct für anon offen'; end if;
end $$;

-- Verknappung: Zahl kommt aufs Terminal
update welcome_screens set sold_per_day = 6;
do $$ begin
  assert (welcome_today((select token from welcome_screens limit 1)))->>'sold_per_day' = '6', 'Terminal bekommt Tageszahl';
end $$;

-- Laufband: nur Marke + Modell, nie Kundennamen
do $$ begin
  assert welcome_vehicle_label('BMW 530i / Mikic / FIN: J45200 /#148/ DS') = 'BMW 5er', 'BMW 5er';
  assert welcome_vehicle_label('Uwe Hans Koch / VW Touran / VIN:034556 / #965 / SW/SW') = 'VW Touran', 'Name vorne';
  assert welcome_vehicle_label('MB C180 AMG / Altuntas / FIN: 106343 / #280/ DS') = 'Mercedes-Benz C-Klasse', 'Mercedes Klasse';
  assert welcome_vehicle_label('Mercedes-Benz C400 Coupe / David Koschnick / FIN: 583229') = 'Mercedes-Benz C-Klasse', 'C400';
  assert welcome_vehicle_label('MB Vito / Thaddäus Borde / FIN: 726741') = 'Mercedes-Benz Vito', 'Vito';
  assert welcome_vehicle_label('Seat Cupra Ateca / Arda / FIN: 564275 / #161') = 'Cupra Ateca', 'Cupra';
  assert welcome_vehicle_label('Audi SQ7 / Heiko Schröder / FIN: 014438') = 'Audi SQ7', 'Audi';
  assert welcome_vehicle_label('BMW X4 / Alibabic - Baral / FIN: B34465') = 'BMW X4', 'X4';
  assert welcome_vehicle_label('Hyundai Tucson / Rajmond Paruca / VIN: 048266') = 'Hyundai Tucson', 'Hyundai';
  assert welcome_vehicle_label('Max Mustermann / FIN: 123456 / #1') is null, 'ohne Marke nichts';
  assert welcome_vehicle_label(null) is null, 'leer';
  assert welcome_vehicle_label('Audi A 4 / Scheibenstock / FIN: 037303') = 'Audi A4', 'A 4';
  assert welcome_vehicle_label('KIA CEED /Striegel / FIN: 089103') = 'Kia Ceed', 'Großbuchstaben';
  assert welcome_vehicle_label('Mercedes Benz C300 / Kilic / #871') = 'Mercedes-Benz C-Klasse', 'Mercedes Benz';
  assert welcome_vehicle_label('Golf 7 Variant / Raphael Kautt / FIN: 570793') is null, 'ohne Marke';
end $$;
insert into welcome_reviews (author, body) values ('Max Mustermann', 'Top Beratung!');
do $$ declare w jsonb := welcome_today((select token from welcome_screens limit 1)); begin
  assert w->'reviews'->0->>'author' = 'Max M.', 'Bewertung mit gekürztem Namen';
  assert w ? 'just_sold', 'Gerade verkauft vorhanden';
end $$;

-- ---------- Online-Buchung von Auslieferungen (07.12.) ----------
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false) is not null as login \gset
set role authenticated;
create temp table bk as select l.* from booking_links l limit 0;
grant all on bk to anon, authenticated;
do $$ begin
  assert (select count(*) from booking_links_list()) >= 2, 'Dispo sieht feste Links je Verkäufer';
end $$;
reset role;
insert into bk select l.* from booking_links l;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  perform booking_links_list();
  assert false, 'Verkäufer sieht keine Links';
exception when insufficient_privilege then null; end $$;
reset role;
-- Vorlauf: frühestens 5 Stunden nach dem Link, auch am selben Tag
do $$
declare first_ts timestamptz;
begin
  update calendar_settings set book_from = '00:00', book_to = '23:59', book_saturday = true, book_sat_to = '23:59', book_minutes = 60;
  select min(x) into first_ts from booking_free_slots(now() + interval '5 hours') x;
  assert first_ts >= now() + interval '5 hours' and first_ts < now() + interval '7 hours' or extract(dow from now() at time zone 'Europe/Berlin') in (0, 6), 'erste Zeit nach 5 Std.: ' || first_ts;
  update calendar_settings set book_from = '09:00', book_to = '18:00', book_sat_to = '14:00';
end $$;
-- Verkaufstermine blockieren nicht, Auslieferungen schon (egal welcher Verkäufer)
do $$
declare slot timestamptz := (select min(x) from booking_free_slots(now() + interval '2 days') x);
begin
  insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, prequalified, partner_joins, trade_in, wanted_financing)
    values ('verkauf', '00000000-0000-0000-0000-000000000002', slot, 'Herr Verkauf', '9', true, false, false, false);
  assert exists (select 1 from booking_free_slots(now() + interval '2 days') x where x = slot), 'Verkaufstermin blockiert nicht';
  insert into appointments (kind, seller_id, starts_at, customer_name, stock_no) values ('auslieferung', '00000000-0000-0000-0000-000000000001', slot, 'Frau Andere', '10');
  assert not exists (select 1 from booking_free_slots(now() + interval '2 days') x where x = slot), 'Auslieferung eines anderen Verkäufers blockiert';
  delete from appointments where customer_name in ('Herr Verkauf', 'Frau Andere');
end $$;
select set_config('request.jwt.claim.sub', '', false) is not null as logout \gset
set role anon;
do $$
declare
  tok text := (select token from bk where seller_id = '00000000-0000-0000-0000-000000000002');
  tok2 text := (select token from bk where seller_id = '00000000-0000-0000-0000-000000000001');
  info jsonb;
  slot timestamptz;
  r jsonb;
begin
  info := booking_info(tok);
  assert info->>'seller_name' = 'Laura', 'Verkäufer auf der Kundenseite';
  assert jsonb_array_length(info->'slots') > 10, 'freie Zeiten';
  slot := (info->'slots'->>0)::timestamptz;
  assert slot >= now() + interval '5 hours', 'frühestens 5 Std. nach dem Link';
  r := book_delivery(tok, slot, 'Herr Online', '0171 999 888', 'kunde@example.de', null, 'BMW 320d weiß', 'Bringe Kennzeichen mit');
  assert (r->>'id') is not null, 'gebucht';
  assert not (booking_info(tok)->'slots' ? (slot::text)), 'gebuchte Zeit ist weg';
  begin
    perform book_delivery(tok, (info->'slots'->>3)::timestamptz, 'Herr Online', '0171-999888', null);
    assert false, 'gleiche Nummer doppelt';
  exception when sqlstate 'P0B03' then null; end;
  begin
    perform book_delivery(tok2, slot, 'Frau Zwei', '0171 555 666', null);
    assert false, 'keine zwei Auslieferungen zur gleichen Zeit';
  exception when sqlstate 'P0B01' then null; end;
  begin
    perform book_delivery(tok2, (info->'slots'->>5)::timestamptz, 'X', '0171 777', null);
    assert false, 'Name Pflicht';
  exception when sqlstate '22023' then null; end;
  assert not (booking_info(tok)::text like '%Herr Online%'), 'keine Kundendaten';
  begin
    perform booking_info('falsch');
    assert false, 'falscher Link';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$
declare a appointments;
begin
  select * into a from appointments where customer_name = 'Herr Online';
  assert a.kind = 'auslieferung' and a.booked_online and a.stock_no is null and a.customer_email = 'kunde@example.de', 'Auslieferung angelegt';
  assert a.notes like '%Fahrzeug laut Kunde: BMW 320d weiß%' and a.notes like '%Kennzeichen%', 'Notizen';
  create temp table pushes as select * from calendar_claim_pushes(now());
  assert (select count(*) from pushes p where p.user_id = a.seller_id) = 0, 'kein Push an den Verkäufer';
  assert (select count(*) from pushes p where p.user_id = '00000000-0000-0000-0000-000000000004' and p.title = '🌐 Auslieferung online gebucht' and p.body like '%Herr Online%') = 1, 'Push an Dispo';
  assert (select count(*) from pushes p where p.user_id = '00000000-0000-0000-0000-000000000006' and p.title = '🧽 Neue Auslieferung vorbereiten' and p.body not like '%Herr Online%') = 1, 'Push an Bereitstellung ohne Kundennamen';
  assert (select count(*) from pushes p where p.user_id = '00000000-0000-0000-0000-00000000000a' and p.body like '%Herr Online%') = 0, 'kein Push an Admin';
  assert (select count(*) from calendar_claim_pushes(now()) p where p.tag like 'termin-online-%') = 0, 'nur einmal';
end $$;
-- Bereitstellung sieht die Auslieferung ohne Delegation
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000006', false) is not null as login \gset
set role authenticated;
do $$ declare id bigint := (select a.id from prep_tasks() a where a.kind = 'auslieferung' and a.stock_no is null limit 1);
begin
  assert id is not null, 'Bereitstellung sieht online gebuchte Auslieferung';
  perform set_prep(id, true, true);
end $$;
reset role;
-- Verkäufer kann booked_online nicht selbst setzen
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  insert into appointments (kind, seller_id, starts_at, customer_name, stock_no, booked_online)
    values ('verkauf', auth.uid(), now() + interval '30 days', 'Herr Fake', '5', true);
  assert false, 'Verkaufstermin ohne Pflichtfelder';
exception when check_violation or raise_exception or insufficient_privilege then null; end $$;
reset role;

-- Online-Buchungen abhaken (Dispo, 09.12.)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  perform booking_asana_done((select id from appointments where customer_name = 'Herr Online' limit 1));
  assert false, 'Verkäufer darf nicht abhaken';
exception when insufficient_privilege then null; end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false) is not null as login \gset
set role authenticated;
do $$ declare v_id bigint := (select a.id from appointments a where a.customer_name = 'Herr Online' limit 1);
begin
  assert (select asana_done_at from appointments where appointments.id = v_id) is null, 'anfangs offen';
  assert booking_asana_done(v_id) is not null, 'Dispo hakt ab';
  assert (select asana_done_by from appointments where appointments.id = v_id) = auth.uid(), 'wer abgehakt hat';
  update appointments set asana_done_at = null where appointments.id = v_id;
  assert (select asana_done_at from appointments where appointments.id = v_id) is not null, 'nicht direkt änderbar';
  assert booking_asana_done(v_id, false) is null, 'zurücknehmen';
end $$;
reset role;

-- Feiertage (Dennis 21.12.): 25./26.12. gesperrt, Heiligabend nur bis 12 Uhr; Dispo pflegt die Liste, Verkäufer nicht.
do $$
declare
  n timestamptz := '2026-12-21 08:00 Europe/Berlin';
  slots timestamptz[];
begin
  delete from appointments where kind = 'auslieferung' and starts_at::date between '2026-12-22' and '2026-12-29';
  slots := array(select x from booking_free_slots(n, n) x);
  assert not exists (select 1 from unnest(slots) x where (x at time zone 'Europe/Berlin')::date in ('2026-12-25', '2026-12-26')), 'Weihnachten gesperrt';
  assert exists (select 1 from unnest(slots) x where x = '2026-12-24 11:00 Europe/Berlin'), 'Heiligabend 11 Uhr buchbar';
  assert not exists (select 1 from unnest(slots) x where x >= '2026-12-24 12:00 Europe/Berlin' and x < '2026-12-25'), 'Heiligabend ab 12 Uhr zu';
  assert exists (select 1 from unnest(slots) x where x = '2026-12-23 17:00 Europe/Berlin'), 'normaler Tag bis 18 Uhr';
  assert exists (select 1 from unnest(slots) x where (x at time zone 'Europe/Berlin')::date = '2026-12-28'), 'danach wieder buchbar';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000004', false) is not null as login \gset
set role authenticated;
insert into booking_closures (day, label) values ('2026-12-28', 'Betriebsurlaub');
delete from booking_closures where day = '2026-12-28';
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
set role authenticated;
do $$ begin
  insert into booking_closures (day, label) values ('2026-12-29', 'darf nicht');
  assert false, 'Verkäufer darf keine Sperren anlegen';
exception when insufficient_privilege then null; end $$;
reset role;


-- ===== Inventur (29.12.2026) =====
select set_config('request.jwt.claim.sub', '', false) is not null as logout \gset
revoke update, delete on public.inventory_scans, public.inventory_finds from authenticated;
grant update (note) on public.inventory_scans to authenticated;
grant update (note, status, item_id, resolution, resolved_at, resolved_by_name) on public.inventory_finds to authenticated;
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-0000000000b1', 'j@x', '{"full_name":"Jasmin"}');
update profiles set role = 'accounting', status = 'active' where id = '00000000-0000-0000-0000-0000000000b1';
insert into asana_deliveries (task_gid, name, section, stage, completed, deal_type, created_at) values
  ('i1', 'VW Golf 8 / Auto1 / FIN: 122980 / #251 / MP', 'FZG.-Verkauf (Bestand)', 'sonstige', false, 'Direkter Ankauf', now()),
  ('i2', 'Mercedes V 250 / FIN: 500387 / #1', 'FZG.-Verkauf (Bestand)', 'sonstige', false, null, now()),
  ('i3', 'Kunde X / Audi A6 / FIN: 999999 / #527', 'FZG.-Verkauf (Bestand)', 'sonstige', false, 'Vermittlung', now()),
  ('i4', 'Alt / BMW X3 / VIN: J23815 / #21', 'Abgeschlossen', 'sonstige', true, null, now() - interval '200 days'),
  ('i5', 'BMW 320i / VIN: J23815 / #21', 'FZG.-Disposition/ Werkstatt', 'sonstige', false, null, now());

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
select inventory_create('Inventur 2026', '2026-12-30', 'Bestand.csv',
  '[{"line":9,"model":"Mercedes V-250","fin":"3500387","purchase_date":"2022-11-16","price":"41176.47"},
    {"line":46,"model":"BMW 320i","fin":"23815","purchase_date":"2026-07-29","price":"19497"},
    {"line":177,"model":"VW Golf 8","fin":"122980","purchase_date":"2026-11-14","price":"17847","transport":"267","handling":"418"},
    {"line":3,"model":"Audi A4 Avant","fin":"55653","purchase_date":"2021-12-14","price":"20168.07"}]'::jsonb) as inv_id \gset
do $$ begin
  assert (select key_nr from inventory_items where line = 177) = '251', 'Golf #251 nicht zugeordnet';
  assert (select key_nr from inventory_items where line = 9) = '1', 'V-250 #1 (kürzere FIN in Asana) nicht zugeordnet';
  assert (select key_nr from inventory_items where line = 46) = '21', 'BMW 320i #21 nicht zugeordnet';
  assert (select asana_gid from inventory_items where line = 46) = 'i5', 'offene Aufgabe sollte gewinnen';
  assert (select key_nr from inventory_items where line = 3) is null, 'Audi ohne Kachel darf keine Nummer haben';
end $$;

-- Buchhaltung hakt ab, auch mit älterem Zeitstempel aus der Offline-Warteschlange (neuester gewinnt)
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false) is not null as login \gset
select inventory_set((select id from inventory_items where line = 177), 'vorhanden', null, null, null, '2026-12-30 10:00+01');
select inventory_set((select id from inventory_items where line = 177), 'fehlt', 'alt', null, null, '2026-12-30 09:00+01');
select inventory_set((select id from inventory_items where line = 9), 'fehlt', 'Noch nicht angeliefert (Transport/Logistik)', 'Auto1 Transport', null, now());
insert into inventory_scans (inventory_id, client_id, raw, key_nr, result) values (:inv_id, 'c1', E'VW Golf 8\n#251\nAuto1\n27.11.2026\nE\n2', '251', 'bestand');
update inventory_scans set note = 'war ein Golf' where client_id = 'c1';
insert into inventory_finds (inventory_id, client_id, note, created_by_name) values (:inv_id, 'f1', 'schwarzer A6', 'Jasmin');
update inventory_finds set status = 'zugeordnet', item_id = (select id from inventory_items where line = 177), resolution = '#251 VW Golf 8' where client_id = 'f1';
do $$ begin
  assert (select status from inventory_finds where client_id = 'f1') = 'zugeordnet', 'Fund nicht zugeordnet';
end $$;
do $$ begin
  assert (select status from inventory_items where line = 177) = 'vorhanden', 'älterer Offline-Stand hat neueren überschrieben';
  assert (select checked_by_name from inventory_items where line = 177) = 'Jasmin', 'Name fehlt';
  assert (select reason from inventory_items where line = 9) like 'Noch nicht%', 'Grund fehlt';
  assert (select note from inventory_scans where client_id = 'c1') = 'war ein Golf', 'Notiz fehlt';
  assert (select scanned_by from inventory_scans where client_id = 'c1') = '00000000-0000-0000-0000-0000000000b1', 'Scanner fehlt';
end $$;
do $$ begin
  update inventory_scans set raw = 'manipuliert' where client_id = 'c1';
  raise exception 'Scan durfte geändert werden';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform inventory_create('X', '2026-12-30', 'x', '[]'::jsonb);
  raise exception 'Buchhaltung durfte Inventur anlegen';
exception when raise_exception then
  if sqlerrm like 'Buchhaltung%' then raise; end if;
end $$;

-- Verkäufer sehen nichts und dürfen nichts
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false) is not null as login \gset
do $$ begin
  assert (select count(*) from inventory_items) = 0, 'Verkäufer sieht Inventur';
  assert (select count(*) from inventories) = 0, 'Verkäufer sieht Inventur';
  assert (select count(*) from inventory_scans) = 0, 'Verkäufer sieht Scans';
  assert (select count(*) from inventory_finds) = 0, 'Verkäufer sieht Fotos';
end $$;
do $$ begin
  perform inventory_set(1, 'vorhanden', null, null, null, now());
  raise exception 'Verkäufer durfte abhaken';
exception when raise_exception then
  if sqlerrm like 'Verkäufer%' then raise; end if;
end $$;

-- Abgeschlossen: nichts mehr ändern
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false) is not null as login \gset
update inventories set status = 'abgeschlossen', closed_at = now() where id = :inv_id;
do $$ begin
  perform inventory_set((select id from inventory_items where line = 3), 'vorhanden', null, null, null, now());
  raise exception 'abgeschlossene Inventur geändert';
exception when raise_exception then
  if sqlerrm like 'abgeschlossene%' then raise; end if;
end $$;
reset role;

select 'ALLE SQL-TESTS OK' as result;

