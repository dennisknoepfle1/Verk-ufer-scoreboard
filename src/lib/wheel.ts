// Glücksrad fürs Verkäufermeeting (Dennis 23.12.2026). Reine Rechenlogik, damit testbar.

/** Zufälliger Gewinner; wer heute schon dran war, ist ausgeschlossen, solange noch andere übrig sind. */
export function pickWinner(ids: string[], alreadyDrawn: string[], rnd = Math.random): number {
  if (!ids.length) return -1;
  const open = ids.map((id, i) => ({ id, i })).filter((x) => !alreadyDrawn.includes(x.id));
  const pool = open.length ? open : ids.map((id, i) => ({ id, i }));
  return pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))].i;
}

/**
 * Neuer Drehwinkel (Grad, im Uhrzeigersinn), damit die Mitte von Feld `index` oben unter dem Zeiger landet.
 * Feld i liegt bei Drehung 0 zwischen i·w und (i+1)·w, gemessen ab oben im Uhrzeigersinn. Dreht immer vorwärts,
 * mindestens `turns` volle Runden; `jitter` (−0,5…0,5) verschiebt etwas innerhalb des Feldes, damit es echt wirkt.
 */
export function spinTarget(current: number, index: number, count: number, turns = 6, jitter = 0): number {
  const w = 360 / count;
  const want = (360 - (index + 0.5 + jitter * 0.7) * w) % 360; // Stellung mod 360, bei der Feld index oben steht
  const now = ((current % 360) + 360) % 360;
  let delta = (want - now + 360) % 360;
  if (delta < 1) delta += 360;
  return current + turns * 360 + delta;
}

/** Welches Feld steht bei diesem Drehwinkel oben unter dem Zeiger? */
export function segmentAt(rotation: number, count: number): number {
  const w = 360 / count;
  const r = ((rotation % 360) + 360) % 360;
  return Math.floor(((360 - r) % 360) / w) % count;
}
