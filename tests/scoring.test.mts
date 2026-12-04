import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcCommission, certifiedPrice, isFlatModel, nextTier, packageAmounts, tierPct, gapToNextRank, goalProgress, parseEuro, rankBarShare, type BoardRow } from '../src/lib/scoring.ts';

const rates = { base_amount: 100, bank_pct: 20, winter_wheels_pct: 10, registration_pct: 10, certified_pct: 0 };

test('Provision: Grund + Anteile, gleich wie in der Datenbank', () => {
  assert.equal(calcCommission({ bank_commission: 500, winter_wheels_price: 1000, registration_price: 200 }, rates), 320);
  assert.equal(calcCommission({ bank_commission: 0, winter_wheels_price: 0, registration_price: 0 }, rates), 100);
  assert.equal(calcCommission({ bank_commission: 333.33, winter_wheels_price: 0, registration_price: 0 }, rates), 166.67);
});

test('Provision ab November 2026: 600 € je Fahrzeug + 10 % zertifizierter Gebrauchtwagen', () => {
  const flat = { base_amount: 600, bank_pct: 0, winter_wheels_pct: 0, registration_pct: 0, certified_pct: 10 };
  assert.equal(isFlatModel(flat), true);
  assert.equal(isFlatModel(rates), false);
  assert.equal(calcCommission({ bank_commission: 900, winter_wheels_price: 1000, registration_price: 200 }, flat), 600);
  assert.equal(calcCommission({ bank_commission: 0, winter_wheels_price: 0, registration_price: 0, certified_price: 399 }, flat), 639.9);
  assert.equal(calcCommission({ bank_commission: 0, winter_wheels_price: 0, registration_price: 0, certified_price: 549 }, flat), 654.9);
  assert.equal(calcCommission({ bank_commission: 0, winter_wheels_price: 0, registration_price: 0, certified_price: 799 }, flat), 679.9);
  assert.equal(certifiedPrice(null), 0);
});

test('Pakete ab Dezember 2026: Preis aus Paket und Wagenklasse, Zertifikat nur bei Basis', () => {
  assert.deepEqual(packageAmounts('plus', 'mittel', false), { package_price: 999, certified_price: 0 });
  assert.deepEqual(packageAmounts('premium', 'ober', true), { package_price: 1899, certified_price: 0 });
  assert.deepEqual(packageAmounts('basis', 'klein', true), { package_price: 0, certified_price: 400 });
  assert.deepEqual(packageAmounts('basis', 'ober', false), { package_price: 0, certified_price: 0 });
  assert.deepEqual(packageAmounts('plus', null, false), { package_price: 0, certified_price: 0 });
  assert.equal(certifiedPrice('mittel'), 550);
});

test('Stufen: unter 20 nichts, 20 bis 29 5 %, ab 30 10 %', () => {
  const tiers = [{ min_vehicles: 30, pct: 10 }, { min_vehicles: 20, pct: 5 }];
  assert.equal(tierPct(19, tiers), 0);
  assert.equal(tierPct(20, tiers), 5);
  assert.equal(tierPct(29, tiers), 5);
  assert.equal(tierPct(31, tiers), 10);
  assert.deepEqual(nextTier(12, tiers), { min_vehicles: 20, pct: 5 });
  assert.equal(nextTier(30, tiers), null);
});

const row = (id: string, vehicles: number, rank: number): BoardRow => ({
  seller_id: id, full_name: id, vehicles, commission: 0, target_vehicles: null, rank,
});

test('Abstand zum nächsten Platz', () => {
  const rows = [row('a', 9, 1), row('b', 7, 2), row('c', 7, 2), row('d', 5, 4)];
  assert.equal(gapToNextRank(rows, 'a'), null);
  assert.equal(gapToNextRank(rows, 'b')?.vehiclesNeeded, 3);
  const d = gapToNextRank(rows, 'd');
  assert.equal(d?.vehiclesNeeded, 3);
  assert.equal(d?.target.rank, 2);
});

test('Zielfortschritt', () => {
  assert.equal(goalProgress(3, null), null);
  assert.deepEqual(goalProgress(6, 8), { percent: 75, remaining: 2, reached: false });
  assert.deepEqual(goalProgress(9, 8), { percent: 113, remaining: 0, reached: true });
});

test('Euro-Eingaben', () => {
  assert.equal(parseEuro('1.250,50'), 1250.5);
  assert.equal(parseEuro('1250.5'), 1250.5);
  assert.equal(parseEuro('890 €'), 890);
  assert.equal(parseEuro(''), 0);
  assert.equal(parseEuro('abc'), 0);
  assert.equal(parseEuro('-5'), 0);
});

test('Autorennen: Ziellinie ist das eigene Monatsziel', async () => {
  const { raceLanes } = await import('../src/lib/scoring.ts');
  const row = (id: string, vehicles: number, target: number | null) => ({ seller_id: id, full_name: id, vehicles, commission: 0, target_vehicles: target, rank: 1 });
  const lanes = raceLanes([row('a', 5, 10), row('b', 12, 8), row('c', 3, null)]);
  assert.equal(lanes[0].progress, 0.5);
  assert.equal(lanes[1].progress, 1);
  assert.equal(lanes[1].finished, true);
  assert.equal(lanes[2].finish, 10); // kein eigenes Ziel: höchstes Ziel im Team
  assert.equal(raceLanes([row('x', 4, null), row('y', 2, null)])[1].progress, 0.5);
});

test('Ranglisten-Balken: Anteil am eigenen Ziel, nicht am Spitzenreiter', () => {
  assert.equal(rankBarShare(14, 40, 14), 0.35);
  assert.equal(rankBarShare(7, 30, 14), 7 / 30);
  assert.equal(rankBarShare(45, 40, 45), 1);
  assert.equal(rankBarShare(7, null, 14), 0.5);
  assert.equal(rankBarShare(0, null, 0), 0);
});
