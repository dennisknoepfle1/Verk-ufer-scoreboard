-- Neue Rollen für den gemeinsamen Kalender (Dennis, 04.12.2026):
-- dispo = plant Auslieferungen für die Verkäufer, reception = Empfang, sieht alle Termine.
-- Eigene Datei, weil neue Enum-Werte erst nach dem Abschluss der Transaktion benutzt werden dürfen.
alter type public.user_role add value if not exists 'dispo';
alter type public.user_role add value if not exists 'reception';
