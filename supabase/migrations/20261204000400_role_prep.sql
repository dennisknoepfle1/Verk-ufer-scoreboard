-- Neue Rolle für den Kalender (Dennis, 04.12.2026 abends): Bereitstellung, z. B. der Azubi.
-- Bekommt delegierte Aufträge „Fahrzeug bereitstellen“ (Bremsen freibremsen, waschen) und sieht nur diese.
-- Eigene Migration, weil neue Enum-Werte erst nach dem Commit benutzt werden können.
alter type public.user_role add value if not exists 'prep';
