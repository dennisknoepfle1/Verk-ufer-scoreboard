// Reine Rechenlogik ohne Abhängigkeiten, damit sie in App und Tests gleich läuft.
// Die verbindliche Provision rechnet die Datenbank; hier nur die Vorschau im Formular.

export type Rates = {
  base_amount: number;
  bank_pct: number;
  winter_wheels_pct: number;
  registration_pct: number;
  /** Anteil am Verkaufspreis „Zertifizierter Gebrauchtwagen“ (seit November 2026). */
  certified_pct: number;
};

export type SaleInput = {
  bank_commission: number;
  winter_wheels_price: number;
  registration_price: number;
  certified_price?: number;
};

export type CertifiedClass = 'klein' | 'mittel' | 'ober';

/** GW-Zertifikat einzeln (nur zum Basis-Paket): Verkaufspreis je Wagenklasse laut Paket-PDF (seit Dezember 2026). */
export const CERTIFIED: { key: CertifiedClass; label: string; price: number }[] = [
  { key: 'klein', label: 'Kleinwagen', price: 400 },
  { key: 'mittel', label: 'Mittelklasse', price: 550 },
  { key: 'ober', label: 'Oberklasse', price: 800 },
];

export type PackageKey = 'basis' | 'plus' | 'premium';

/**
 * Pakete laut PDF „Pakete Basis, Plus und Premium“ (Stand November 2026). Gleiche Preise rechnet die Datenbank
 * (package_list_price); sie ist verbindlich. In Plus und Premium ist das GW-Zertifikat enthalten.
 */
export const PACKAGES: { key: PackageKey; label: string; note: string; prices: Record<CertifiedClass, number> }[] = [
  { key: 'basis', label: 'Basis', note: 'Fahrzeug wie es ist, GW-Zertifikat einzeln dazu', prices: { klein: 0, mittel: 0, ober: 0 } },
  { key: 'plus', label: 'Plus', note: 'Zertifiziert, Historie, Zulassung, Aufbereitung', prices: { klein: 899, mittel: 999, ober: 1249 } },
  { key: 'premium', label: 'Premium', note: 'Alles aus Plus + Winterräder und Räderwechsel', prices: { klein: 1199, mittel: 1499, ober: 1899 } },
];

export const packageLabel = (p: string | null | undefined) => PACKAGES.find((x) => x.key === p)?.label ?? null;

/** Paketpreis + (nur bei Basis) Preis des einzeln dazugekauften GW-Zertifikats. */
export function packageAmounts(pkg: PackageKey | null, cls: CertifiedClass | null, withCertificate: boolean) {
  if (!pkg || !cls) return { package_price: 0, certified_price: 0 };
  const package_price = PACKAGES.find((p) => p.key === pkg)?.prices[cls] ?? 0;
  const certified_price = pkg === 'basis' && withCertificate ? certifiedPrice(cls) : 0;
  return { package_price, certified_price };
}

export type Tier = { min_vehicles: number; pct: number };

/** Satz der erreichten Stufe für Pakete und Zertifikate (unter der ersten Stufe 0 %). */
export function tierPct(vehicles: number, tiers: Tier[]): number {
  return [...tiers].sort((a, b) => b.min_vehicles - a.min_vehicles).find((t) => vehicles >= t.min_vehicles)?.pct ?? 0;
}

/** Nächste noch nicht erreichte Stufe, oder null. */
export function nextTier(vehicles: number, tiers: Tier[]): Tier | null {
  return [...tiers].sort((a, b) => a.min_vehicles - b.min_vehicles).find((t) => t.min_vehicles > vehicles) ?? null;
}

export const certifiedPrice = (c: CertifiedClass | null | undefined) => CERTIFIED.find((x) => x.key === c)?.price ?? 0;
export const certifiedLabel = (c: string | null | undefined) => CERTIFIED.find((x) => x.key === c)?.label ?? null;

/** Festbetrag je Fahrzeug statt Anteilen: Winterräder, Zulassung und Bankprovision bringen kein Einzelgeld. */
export const isFlatModel = (r: Rates) => r.bank_pct === 0 && r.winter_wheels_pct === 0 && r.registration_pct === 0;

export type BoardRow = {
  seller_id: string;
  full_name: string;
  vehicles: number;
  commission: number;
  target_vehicles: number | null;
  rank: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calcCommission(sale: SaleInput, r: Rates): number {
  return round2(
    r.base_amount +
      (sale.bank_commission * r.bank_pct) / 100 +
      (sale.winter_wheels_price * r.winter_wheels_pct) / 100 +
      (sale.registration_price * r.registration_pct) / 100 +
      ((sale.certified_price ?? 0) * (r.certified_pct ?? 0)) / 100,
  );
}

/** Wie viele Fahrzeuge fehlen bis zum nächstbesseren Platz. null = schon Platz 1. */
export function gapToNextRank(
  rows: BoardRow[],
  sellerId: string,
): { vehiclesNeeded: number; target: BoardRow } | null {
  const me = rows.find((r) => r.seller_id === sellerId);
  if (!me) return null;
  const ahead = rows.filter((r) => r.vehicles > me.vehicles);
  if (ahead.length === 0) return null;
  // Der direkt vor mir ist der mit den wenigsten Fahrzeugen unter denen, die vor mir liegen.
  const target = ahead.reduce((a, b) => (b.vehicles < a.vehicles ? b : a));
  return { vehiclesNeeded: target.vehicles - me.vehicles + 1, target };
}

export function goalProgress(vehicles: number, target: number | null) {
  if (!target || target <= 0) return null;
  return {
    percent: Math.round((vehicles / target) * 100),
    remaining: Math.max(0, target - vehicles),
    reached: vehicles >= target,
  };
}

/** Parst Eingaben wie "1.250,50" oder "1250.5". Leer oder ungültig ergibt 0. */
export function parseEuro(input: string): number {
  const s = input.trim().replace(/\s|€/g, '');
  if (!s) return 0;
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export type RaceLane = { seller_id: string; full_name: string; vehicles: number; finish: number; progress: number; finished: boolean; rank: number };

/**
 * Autorennen: Jeder fährt auf sein eigenes Monatsziel zu (Ziellinie = 100 %).
 * Ohne eigenes Ziel gilt das höchste Ziel im Team, sonst der Spitzenwert.
 */
export function raceLanes(rows: BoardRow[]): RaceLane[] {
  const fallback = Math.max(0, ...rows.map((r) => r.target_vehicles ?? 0)) || Math.max(1, ...rows.map((r) => r.vehicles));
  return rows.map((r) => {
    const finish = r.target_vehicles && r.target_vehicles > 0 ? r.target_vehicles : fallback;
    return {
      seller_id: r.seller_id,
      full_name: r.full_name,
      vehicles: r.vehicles,
      finish,
      progress: Math.min(1, r.vehicles / finish),
      finished: r.vehicles >= finish,
      rank: r.rank,
    };
  });
}

/** Balkenfüllung 0..1 in der Rangliste: verkauft / eigenes Monatsziel; ohne Ziel im Verhältnis zum Spitzenreiter. */
export function rankBarShare(vehicles: number, target: number | null, maxVehicles: number) {
  if (target && target > 0) return Math.min(1, vehicles / target);
  return maxVehicles > 0 ? Math.min(1, vehicles / maxVehicles) : 0;
}
