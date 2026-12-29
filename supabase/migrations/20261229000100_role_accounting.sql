-- Rolle Buchhaltung (Dennis 29.12.2026): Jasmin braucht Zugriff auf die Inventur.
-- Eigene Datei, weil neue Enum-Werte erst nach dem Abschluss der Transaktion benutzt werden dürfen.
alter type public.user_role add value if not exists 'accounting';
