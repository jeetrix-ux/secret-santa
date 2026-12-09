// Secret Santa draw: one big gift cycle, so nobody draws themselves and no
// two people simply swap gifts (needs n >= 3).
// Pairs are a Map giverId -> gifteeId.

export type Pairs = Map<string, string>;

/** Uniform integer in [0, max) from the platform CSPRNG (rejection sampling). */
export function randomInt(max: number): number {
  if (!Number.isInteger(max) || max <= 0 || max > 2 ** 32) throw new RangeError("bad max");
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

export function shuffle<T>(items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function drawCycle(ids: readonly string[]): Pairs {
  if (new Set(ids).size !== ids.length) throw new Error("duplicate participant ids");
  if (ids.length < 3) throw new Error("need at least 3 participants");
  const order = shuffle(ids);
  const pairs: Pairs = new Map();
  order.forEach((id, i) => pairs.set(id, order[(i + 1) % order.length]));
  return pairs;
}

/** True when the pairs form exactly one cycle covering every giver. */
export function isSingleCycle(pairs: Pairs): boolean {
  const n = pairs.size;
  if (n < 3) return false;
  const givers = new Set(pairs.keys());
  const giftees = new Set(pairs.values());
  if (giftees.size !== n || [...giftees].some((g) => !givers.has(g))) return false;
  const start = pairs.keys().next().value as string;
  let cur = start;
  for (let steps = 1; steps <= n; steps++) {
    cur = pairs.get(cur)!;
    if (cur === start) return steps === n;
  }
  return false;
}

/** Add someone after the draw: a random giver A (A -> B) becomes A -> new -> B. */
export function spliceIn(pairs: Pairs, newId: string): { pairs: Pairs; changedGiver: string } {
  if (pairs.has(newId)) throw new Error("already in the draw");
  const givers = [...pairs.keys()];
  const a = givers[randomInt(givers.length)];
  const b = pairs.get(a)!;
  const next: Pairs = new Map(pairs);
  next.set(a, newId);
  next.set(newId, b);
  return { pairs: next, changedGiver: a };
}

/** Remove X after the draw: X's Santa now gives to X's giftee. */
export function spliceOut(pairs: Pairs, removedId: string): { pairs: Pairs; changedGiver: string } {
  if (!pairs.has(removedId)) throw new Error("not in the draw");
  if (pairs.size - 1 < 3) throw new Error("need at least 3 participants");
  const giftee = pairs.get(removedId)!;
  const santa = [...pairs].find(([, g]) => g === removedId)![0];
  const next: Pairs = new Map(pairs);
  next.delete(removedId);
  next.set(santa, giftee);
  return { pairs: next, changedGiver: santa };
}

/** Givers in cycle order starting from `start` (for the reveal chain). */
export function cycleOrder(pairs: Pairs, start?: string): string[] {
  if (pairs.size === 0) return [];
  const first = start ?? (pairs.keys().next().value as string);
  const out = [first];
  let cur = pairs.get(first)!;
  while (cur !== first && out.length <= pairs.size) {
    out.push(cur);
    cur = pairs.get(cur)!;
  }
  return out;
}
