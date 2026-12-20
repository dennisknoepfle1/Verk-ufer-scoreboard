// Arbeitsplatz (Test): die App als Eingabe für Asana (Dennis, 20.12.2026).
// Liest das TEST-Board in die Tabellen wp_vehicles / wp_items und schreibt Eingaben aus der App zurück nach Asana:
// Checklistenpunkt abhaken, Feld setzen, Datei anhängen, Fahrzeug in die nächste Spalte schieben.
// Schreibt NUR in Fahrzeuge des Boards aus wp_settings und nie in die Haupt-Boards (PROTECTED_PROJECTS).
// Vorerst nur für Admins. Schlüssel: Edge-Function-Secret ASANA_TOKEN (derselbe wie für den Abruf).
import { createClient } from 'npm:@supabase/supabase-js@2';

import { columnOf, COLUMNS, itemsToCreate, missingFor, nextSection, PROTECTED_PROJECTS, ROLE_LABEL, sameName, type FieldValue } from './workplace.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
const TOKEN = Deno.env.get('ASANA_TOKEN') ?? '';
const API = 'https://app.asana.com/api/1.0';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      // „*“ wie bei asana-sync: supabase-js schickt je nach Version weitere Kopfzeilen mit (sonst blockiert der Browser).
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    },
  });

class UserError extends Error {}

async function asana(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json', ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status === 401) throw new UserError('Asana-Schlüssel ungültig oder abgelaufen');
  if (!res.ok) throw new UserError(`Asana antwortet mit Status ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data;
}

async function settings() {
  const { data } = await db.from('wp_settings').select('project_gid, workshop_gid').maybeSingle();
  if (!data?.project_gid) throw new UserError('Kein Test-Board eingetragen');
  if (PROTECTED_PROJECTS.includes(data.project_gid)) throw new UserError('Das Haupt-Board ist für den Test gesperrt');
  return data as { project_gid: string; workshop_gid: string | null };
}

/** Schutz: nur Fahrzeuge, die im Test-Board liegen und in keinem Haupt-Board. */
async function assertTestVehicle(vehicleGid: string, projectGid: string) {
  const t = await asana(`/tasks/${vehicleGid}?opt_fields=memberships.project.gid,parent.gid`);
  const projects: string[] = (t.memberships ?? []).map((m: any) => m.project?.gid);
  if (t.parent?.gid || !projects.includes(projectGid)) throw new UserError('Fahrzeug liegt nicht im Test-Board');
  if (projects.some((p) => PROTECTED_PROJECTS.includes(p))) throw new UserError('Fahrzeug liegt im Haupt-Board, Schreiben gesperrt');
}

const FIELD_OPTS = 'custom_fields.gid,custom_fields.name,custom_fields.type,custom_fields.resource_subtype,custom_fields.display_value,custom_fields.enum_options.gid,custom_fields.enum_options.name,custom_fields.enum_options.enabled';
const TASK_OPTS = `name,completed,permalink_url,memberships.project.gid,memberships.section.name,${FIELD_OPTS}`;

function fieldsOf(t: any): FieldValue[] {
  return (t.custom_fields ?? []).map((f: any) => ({
    gid: f.gid,
    name: String(f.name ?? '').trim(),
    type: f.resource_subtype ?? f.type,
    display: f.display_value ?? null,
    enumOptions: f.enum_options?.filter((o: any) => o.enabled !== false).map((o: any) => ({ gid: o.gid, name: String(o.name).trim() })),
  }));
}

function sectionOf(t: any, projectGid: string): string {
  return (t.memberships ?? []).find((m: any) => m.project?.gid === projectGid)?.section?.name ?? '';
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x);
  }));
}

/** Ein Fahrzeug komplett aus Asana lesen; fehlende Checklistenpunkte legt es im Test-Board an. */
async function syncVehicle(t: any, projectGid: string) {
  const stages = await asana(`/tasks/${t.gid}/subtasks?opt_fields=name,completed&limit=100`);
  const items: any[] = [];
  let pos = 0;
  for (const s of stages) {
    const col = COLUMNS.find((c) => c.stage && sameName(c.stage, s.name));
    items.push({ gid: s.gid, vehicle_gid: t.gid, stage: s.name, name: s.name, completed: s.completed, is_stage: true, pos: pos++ });
    if (!col) continue;
    let children = await asana(`/tasks/${s.gid}/subtasks?opt_fields=name,completed&limit=100`);
    const create = itemsToCreate(col, children.map((c: any) => c.name));
    if (create.length) {
      for (const name of create) await asana(`/tasks/${s.gid}/subtasks`, { method: 'POST', body: JSON.stringify({ data: { name, completed: s.completed } }) });
      children = await asana(`/tasks/${s.gid}/subtasks?opt_fields=name,completed&limit=100`);
    }
    for (const c of children) items.push({ gid: c.gid, vehicle_gid: t.gid, stage: s.name, name: c.name, completed: c.completed, is_stage: false, pos: pos++ });
  }
  const att = await asana(`/tasks/${t.gid}/attachments?opt_fields=name,permanent_url,created_at&limit=100`);
  const row = {
    task_gid: t.gid,
    name: t.name,
    section: sectionOf(t, projectGid),
    permalink: t.permalink_url,
    fields: fieldsOf(t),
    attachments: att.map((a: any) => ({ name: a.name, url: a.permanent_url, at: a.created_at })),
    completed: t.completed,
    synced_at: new Date().toISOString(),
  };
  const { error } = await db.from('wp_vehicles').upsert(row);
  if (error) throw error;
  await db.from('wp_items').delete().eq('vehicle_gid', t.gid);
  if (items.length) {
    const { error: e2 } = await db.from('wp_items').insert(items);
    if (e2) throw e2;
  }
}

async function syncAll() {
  const { project_gid } = await settings();
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const tasks = await asana(`/projects/${project_gid}/tasks?completed_since=${since}&limit=100&opt_fields=${TASK_OPTS}`);
  await pool(tasks, 6, (t) => syncVehicle(t, project_gid));
  const keep = tasks.map((t: any) => t.gid);
  if (keep.length) await db.from('wp_vehicles').delete().not('task_gid', 'in', `(${keep.join(',')})`);
  await db.from('wp_settings').update({ last_sync_at: new Date().toISOString(), last_error: null }).eq('id', true);
  return { vehicles: tasks.length };
}

async function resyncOne(vehicleGid: string, projectGid: string) {
  const t = await asana(`/tasks/${vehicleGid}?opt_fields=${TASK_OPTS}`);
  await syncVehicle({ ...t, gid: vehicleGid }, projectGid);
}

async function comment(vehicleGid: string, text: string) {
  await asana(`/tasks/${vehicleGid}/stories`, { method: 'POST', body: JSON.stringify({ data: { text } }) });
}

function fieldValue(f: FieldValue, raw: unknown) {
  if (raw == null || raw === '') return null;
  if (f.type === 'number') {
    const n = Number(String(raw).replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(n)) throw new UserError(`${f.name}: bitte eine Zahl eingeben`);
    return n;
  }
  if (f.type === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw))) throw new UserError(`${f.name}: Datum als JJJJ-MM-TT`);
    return { date: String(raw) };
  }
  if (f.type === 'enum') {
    const o = f.enumOptions?.find((x) => x.gid === raw || sameName(x.name, String(raw)));
    if (!o) throw new UserError(`${f.name}: unbekannte Auswahl`);
    return o.gid;
  }
  return String(raw);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({});
  if (req.method !== 'POST') return json({ error: 'POST' }, 405);
  try {
    if (!TOKEN) throw new UserError('Kein Asana-Schlüssel hinterlegt');
    const body = await req.json().catch(() => ({}));
    if (body.selftest) return json({ ok: true, selftest: true });

    // Nur angemeldete Admins (Test: nur Dennis).
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json({ ok: false, error: 'Nicht angemeldet' });
    const { data: me } = await db.from('profiles').select('full_name, role, status').eq('id', u.user.id).maybeSingle();
    if (me?.role !== 'admin' || me?.status !== 'active') return json({ ok: false, error: 'Nur für Admins' });

    const action = String(body.action ?? '');
    if (action === 'sync') return json({ ok: true, ...(await syncAll()) });

    const { project_gid } = await settings();
    const vehicle = String(body.vehicle ?? '');
    if (!/^\d+$/.test(vehicle)) throw new UserError('Fahrzeug fehlt');
    const { data: known } = await db.from('wp_vehicles').select('task_gid, section, name, fields').eq('task_gid', vehicle).maybeSingle();
    if (!known) throw new UserError('Fahrzeug unbekannt, bitte neu laden');
    await assertTestVehicle(vehicle, project_gid);

    if (action === 'toggle') {
      const { data: item } = await db.from('wp_items').select('gid').eq('gid', String(body.item)).eq('vehicle_gid', vehicle).maybeSingle();
      if (!item) throw new UserError('Punkt gehört nicht zu diesem Fahrzeug');
      await asana(`/tasks/${item.gid}`, { method: 'PUT', body: JSON.stringify({ data: { completed: !!body.completed } }) });
      await db.from('wp_items').update({ completed: !!body.completed }).eq('gid', item.gid);
      return json({ ok: true });
    }

    if (action === 'field') {
      const f = (known.fields as FieldValue[]).find((x) => x.gid === String(body.field));
      if (!f) throw new UserError('Feld gibt es an diesem Fahrzeug nicht');
      await asana(`/tasks/${vehicle}`, { method: 'PUT', body: JSON.stringify({ data: { custom_fields: { [f.gid]: fieldValue(f, body.value) } } }) });
      await resyncOne(vehicle, project_gid);
      return json({ ok: true });
    }

    if (action === 'attach') {
      const path = String(body.path ?? '');
      if (!path.startsWith(`${vehicle}/`)) throw new UserError('Datei passt nicht zum Fahrzeug');
      const { data: file, error } = await db.storage.from('arbeitsplatz').download(path);
      if (error || !file) throw new UserError('Datei nicht gefunden');
      const form = new FormData();
      form.append('parent', vehicle);
      form.append('file', file, String(body.name ?? path.split('/').pop()));
      await asana('/attachments', { method: 'POST', body: form });
      await db.storage.from('arbeitsplatz').remove([path]);
      await resyncOne(vehicle, project_gid);
      return json({ ok: true });
    }

    if (action === 'advance') {
      // Frisch aus Asana prüfen, damit niemand an fehlenden Pflichtpunkten vorbeikommt.
      await resyncOne(vehicle, project_gid);
      const { data: v } = await db.from('wp_vehicles').select('section, fields').eq('task_gid', vehicle).single();
      const col = columnOf(v!.section);
      const next = nextSection(v!.section);
      if (!col || !next) throw new UserError('Für diese Spalte gibt es kein „weiter“');
      const { data: items } = await db.from('wp_items').select('gid, name, completed, stage, is_stage').eq('vehicle_gid', vehicle);
      const stageItems = (items ?? []).filter((i) => !i.is_stage && col.stage && sameName(i.stage, col.stage));
      const miss = missingFor(col, stageItems, v!.fields as FieldValue[]);
      if (miss.checklist.length || miss.fields.length) throw new UserError(`Noch offen: ${[...miss.fields, ...miss.checklist].join(', ')}`);
      const sections = await asana(`/projects/${project_gid}/sections?opt_fields=name`);
      const target = sections.find((s: any) => sameName(s.name, next));
      if (!target) throw new UserError(`Spalte „${next}“ fehlt im Test-Board`);
      const stage = (items ?? []).find((i) => i.is_stage && col.stage && sameName(i.stage, col.stage));
      if (stage) await asana(`/tasks/${stage.gid}`, { method: 'PUT', body: JSON.stringify({ data: { completed: true } }) });
      await asana(`/sections/${target.gid}/addTask`, { method: 'POST', body: JSON.stringify({ data: { task: vehicle } }) });
      const nextCol = columnOf(next);
      await comment(vehicle, `➡️ In der Scoreboard-App weitergegeben: ${v!.section} → ${next}${nextCol ? ` (${ROLE_LABEL[nextCol.role]})` : ''} · ${me.full_name}`);
      await resyncOne(vehicle, project_gid);
      return json({ ok: true, section: next });
    }

    throw new UserError('Unbekannte Aktion');
  } catch (e) {
    const msg = e instanceof UserError ? e.message : `Fehler: ${(e as Error)?.message ?? e}`;
    if (!(e instanceof UserError)) await db.from('wp_settings').update({ last_error: msg }).eq('id', true);
    // Immer Status 200, damit die App die Meldung lesen kann.
    return json({ ok: false, error: msg });
  }
});
