import { describe, expect, it } from "vitest";
import { cycleOrder, drawCycle, isSingleCycle, randomInt, spliceIn, spliceOut } from "../supabase/functions/_shared/draw.ts";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

describe("drawCycle", () => {
  it("always gives one cycle over everyone with no self-gifts, n = 3..30", () => {
    for (let n = 3; n <= 30; n++) {
      for (let k = 0; k < 1000 / 28; k++) {
        const pairs = drawCycle(ids(n));
        expect(pairs.size).toBe(n);
        for (const [g, r] of pairs) {
          expect(g).not.toBe(r); // no self-gifts
          expect(pairs.get(r)).not.toBe(g); // no A <-> B swaps
        }
        expect(isSingleCycle(pairs)).toBe(true);
      }
    }
  });

  it("rejects fewer than 3 and duplicate ids", () => {
    expect(() => drawCycle(ids(2))).toThrow();
    expect(() => drawCycle(["a", "a", "b"])).toThrow();
  });

  it("is roughly uniform over who a given person draws", () => {
    const n = 6;
    const counts = new Map<string, number>();
    const runs = 12000;
    for (let i = 0; i < runs; i++) {
      const r = drawCycle(ids(n)).get("p0")!;
      counts.set(r, (counts.get(r) ?? 0) + 1);
    }
    expect(counts.size).toBe(n - 1);
    for (const c of counts.values()) expect(Math.abs(c / runs - 1 / (n - 1))).toBeLessThan(0.02);
  });
});

describe("randomInt", () => {
  it("stays in range", () => {
    for (let i = 0; i < 5000; i++) {
      const v = randomInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
  });
});

describe("splicing", () => {
  it("spliceIn keeps a single cycle and changes exactly one existing giver", () => {
    for (let i = 0; i < 300; i++) {
      const before = drawCycle(ids(5));
      const { pairs, changedGiver } = spliceIn(before, "new");
      expect(isSingleCycle(pairs)).toBe(true);
      expect(pairs.get(changedGiver)).toBe("new");
      expect(pairs.get("new")).toBe(before.get(changedGiver));
      const changed = [...before].filter(([g, r]) => pairs.get(g) !== r).map(([g]) => g);
      expect(changed).toEqual([changedGiver]);
    }
  });

  it("spliceOut hands the removed person's giftee to their Santa", () => {
    for (let i = 0; i < 300; i++) {
      const before = drawCycle(ids(5));
      const santa = [...before].find(([, r]) => r === "p2")![0];
      const { pairs, changedGiver } = spliceOut(before, "p2");
      expect(changedGiver).toBe(santa);
      expect(pairs.has("p2")).toBe(false);
      expect(pairs.get(santa)).toBe(before.get("p2"));
      expect(isSingleCycle(pairs)).toBe(true);
    }
  });

  it("spliceOut refuses to go below 3", () => {
    expect(() => spliceOut(drawCycle(ids(3)), "p0")).toThrow();
  });

  it("cycleOrder walks the whole cycle from the start", () => {
    const pairs = drawCycle(ids(7));
    const order = cycleOrder(pairs, "p3");
    expect(order[0]).toBe("p3");
    expect(new Set(order).size).toBe(7);
    for (let i = 0; i < order.length; i++) expect(pairs.get(order[i])).toBe(order[(i + 1) % order.length]);
  });
});
