import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { kv } from './pending';
import { disablePush } from './push';
import { supabase } from './supabase';

export type Profile = {
  id: string;
  full_name: string;
  role: 'seller' | 'admin' | 'dispo' | 'reception' | 'prep' | 'buyer' | 'accounting';
  status: 'pending' | 'active' | 'inactive';
  /** Teamleiter (bleibt Verkäufer, sieht zusätzlich die Teamleiter-Ansicht mit allen Terminen) */
  team_lead?: boolean;
};

/** Admin-Vorschau: die App so ansehen, wie sie ein Verkäufer, die Dispo oder der Empfang sieht. */
export type ViewAs = { role: Profile['role']; id?: string; name?: string };

type AuthState = {
  loading: boolean;
  session: Session | null;
  /** Wirksames Profil (in der Admin-Vorschau mit der gewählten Rolle). */
  profile: Profile | null;
  /** Echtes Profil des angemeldeten Nutzers. */
  realProfile: Profile | null;
  /** Läuft gerade eine Admin-Vorschau? */
  preview: ViewAs | null;
  setPreview: (v: ViewAs | null) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

function readCachedProfile(userId: string): Profile | null {
  try {
    const p = JSON.parse(kv.getItem('profile') ?? 'null') as Profile | null;
    return p?.id === userId ? p : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(p: Profile | null) {
  try {
    kv.setItem('profile', JSON.stringify(p));
  } catch {}
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const loadedFor = useRef<string | null>(null);
  const [viewAs, setViewAs] = useState<ViewAs | null>(() => {
    try {
      return JSON.parse(kv.getItem('viewAs') ?? 'null') as ViewAs | null;
    } catch {
      return null;
    }
  });
  const setPreview = useCallback((v: ViewAs | null) => {
    try {
      if (v) kv.setItem('viewAs', JSON.stringify(v));
      else kv.setItem('viewAs', 'null');
    } catch {}
    setViewAs(v);
  }, []);

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      return;
    }
    // Ohne Netz nicht ewig warten: nach 6 Sekunden gilt die Anfrage als gescheitert.
    const query = supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle();
    const timeout = new Promise<{ data: null; error: { message: string } }>((resolve) =>
      setTimeout(() => resolve({ data: null, error: { message: 'Zeitüberschreitung' } }), 6000),
    );
    const { data, error } = await Promise.race([query.then((r) => r), timeout]);
    if (error) {
      console.warn('Profil konnte nicht geladen werden', error.message);
      // Ohne Netz mit dem zuletzt geladenen Profil weiterarbeiten (Offline eintragen).
      setProfile(readCachedProfile(s.user.id));
      return;
    }
    loadedFor.current = s.user.id;
    writeCachedProfile((data as Profile | null) ?? null);
    setProfile((data as Profile | null) ?? null);
  }, []);

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        setSession(data.session);
        await loadProfile(data.session);
      })
      .finally(() => setLoading(false));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_OUT') {
        loadedFor.current = null;
        writeCachedProfile(null);
        setProfile(null);
        return;
      }
      // Nur bei neuem Login laden, nicht bei jedem Token-Refresh (sonst flackern offene Formulare weg).
      // Nicht direkt im Callback auf Supabase warten, sonst kann der Client blockieren.
      if (event === 'SIGNED_IN' && s && s.user.id !== loadedFor.current) {
        setLoading(true);
        setTimeout(() => loadProfile(s).finally(() => setLoading(false)), 0);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  const preview = profile?.role === 'admin' && viewAs && viewAs.role !== 'admin' ? viewAs : null;
  const effective: Profile | null =
    profile && preview ? { ...profile, role: preview.role, id: preview.id ?? profile.id, full_name: preview.name ?? profile.full_name } : profile;
  const value: AuthState = {
    loading,
    session,
    profile: effective,
    realProfile: profile,
    preview,
    setPreview,
    refreshProfile: () => loadProfile(session),
    signOut: async () => {
      // Dieses Gerät soll nach dem Abmelden keine Verkaufs-Nachrichten mehr bekommen.
      setPreview(null);
      await Promise.race([disablePush().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
      await supabase.auth.signOut();
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth außerhalb von AuthProvider');
  return ctx;
}
