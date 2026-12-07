-- Rolle Einkäufer (Dennis 07.12.2026): eigene Ankaufstermine im Kalender.
-- Eigene Datei, weil neue Enum-Werte erst nach dem Abschluss der Transaktion benutzt werden dürfen.
alter type public.user_role add value if not exists 'buyer';
