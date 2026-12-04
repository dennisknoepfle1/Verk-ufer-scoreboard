// Kalender-Erinnerungen per Push (Zeitplan calendar-remind, jede Minute).
// Welche Nachricht fällig ist, entscheidet die Datenbank (calendar_claim_pushes): neue Auslieferung,
// Vortag 17 Uhr, 1 Stunde vorher, eigene Erinnerungen, nicht vorqualifiziert (9 und 14 Uhr), 18 Uhr Ergebnis.
// Jede Nachricht wird dort genau einmal herausgegeben, daher ist ein Aufruf ohne Login unbedenklich.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const VAPID_PUBLIC_KEY = 'BH42_DGCFNcdejwm2vopNYSysc8SGay3uBS4C5ouaaoudK_-43AUjSBmNoEmu4yj1VPHZkO7IwB8ZuAFcRsp1l4';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Msg = { user_id: string; title: string; body: string; url: string; tag: string };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST' }, 405);
  const { data, error } = await db.rpc('calendar_claim_pushes');
  if (error) return json({ error: error.message }, 500);
  const msgs = (data ?? []) as Msg[];
  if (msgs.length === 0) return json({ messages: 0 });

  const users = [...new Set(msgs.map((m) => m.user_id))];
  const { data: subs } = await db
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth, user_id, profiles!inner(status)')
    .eq('profiles.status', 'active')
    .in('user_id', users);

  const { data: key } = await db.rpc('push_vapid_private_key');
  if (!key) return json({ error: 'VAPID-Schlüssel fehlt' }, 500);
  webpush.setVapidDetails('https://verkaeufer-scoreboard.expo.app', VAPID_PUBLIC_KEY, key as string);

  let sent = 0;
  const gone = new Set<string>();
  await Promise.all(
    msgs.flatMap((m) =>
      (subs ?? [])
        .filter((s) => s.user_id === m.user_id)
        .map(async (s) => {
          const payload = JSON.stringify({ title: m.title, body: m.body, url: m.url, tag: m.tag, requireInteraction: m.tag.startsWith('termin-vq') || m.tag.startsWith('ergebnis') });
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
            sent++;
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode;
            if (code === 404 || code === 410) gone.add(s.endpoint);
            else console.error('push failed', code, (e as Error).message);
          }
        }),
    ),
  );
  if (gone.size) await db.from('push_subscriptions').delete().in('endpoint', [...gone]);
  return json({ messages: msgs.length, sent, removed: gone.size });
});
