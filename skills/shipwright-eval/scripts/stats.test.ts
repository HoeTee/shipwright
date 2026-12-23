/** Observable aggregation failures and verdict boundaries. */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  decide,
  interleave,
  summarize,
  summarize_quality,
} from "./stats.ts";
import type { PerTaskSamples } from "./stats.ts";

const FLAGS = {
  limiter_named: true,
  settings_match: true,
  errors_checked: true,
  work_confirmed: true,
} as const;

function repeat(val: number, n: number): number[] {
  return Array.from({ length: n }, () => val);
}

function assertAlmostEqual(actual: number, expected: number, eps = 1e-7): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`,
  );
}

describe("StatsTests", () => {
  it("pass counts are not medians", () => {
    const q = summarize_quality({ bug: [[1, 1, 1, 0, 0], repeat(1, 5)] });
    assert.equal(q.experiment.passes, 3);
    assert.equal(q.experiment.pooled_rate, 0.6);
    assert.equal(q.control.pooled_rate, 1);
    assertAlmostEqual(q.difference, -0.4);
  });

  it("zeros and full marks preserve attempts and uncertainty", () => {
    const pairs: Array<[number, number]> = [
      [0, 1],
      [0, 0],
      [1, 1],
    ];
    for (const [a, b] of pairs) {
      const q = summarize_quality({ bug: [repeat(a, 5), repeat(b, 5)] });
      assert.equal(q.experiment.attempts, 5);
      assert.equal(q.tasks.length, 1);
      assert.ok(q.range95[0] < q.range95[1]);
    }
  });

  it("task weight and repeat dependence are explicit", () => {
    const q = summarize_quality({
      a: [repeat(1, 100), repeat(0, 100)],
      b: [[0], [1]],
    });
    assert.equal(q.difference, 0);
    assert.equal(q.experiment.mean, 0.5);
    assert.notEqual(q.experiment.pooled_rate, 0.5);
    const less = summarize_quality({ a: [[1], [0]], b: [[0], [1]] });
    assert.deepEqual(q.range95, less.range95);
  });

  it("fixed bank independent runs have declared scope", () => {
    const q = summarize_quality(
      { a: [repeat(1, 100), repeat(1, 100)] },
      { design: "independent_runs" },
    );
    assert.equal(q.design, "independent_runs");
    assert.ok(q.range95[0] < 0);
    assert.ok(q.range95[1] > 0);
  });

  it("invalid quality is rejected", () => {
    const cases: PerTaskSamples[] = [
      {},
      { a: [[], [1]] },
      { a: [[2], [1]] },
      { a: [[Number.NaN], [1]] },
    ];
    for (const values of cases) {
      assert.throws(() => summarize_quality(values), RangeError);
    }
  });

  it("continuous judge scores use declared bounds", () => {
    const q = summarize_quality(
      { q: [[0.4, 0.9, 0.9, 0.9, 0.9], [0.5, 0.5, 0.5, 1, 1]] },
      { binary: false },
    );
    const h = summarize({ h: [repeat(5, 5), repeat(10, 5)] }, { draws: 40 });
    assertAlmostEqual(q.difference, 0.1);
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: h as unknown as Record<string, unknown>,
        ...FLAGS,
      }),
      "inconclusive",
    );
  });

  it("continuous bootstrap includes within task noise", () => {
    const h = summarize(
      { noisy: [[0.4, 0.9, 0.9, 0.9, 0.9], [0.5, 0.5, 0.5, 1, 1]] },
      { draws: 1000 },
    );
    assert.ok(h.range95 !== null);
    assert.ok(h.range95[0] < h.range95[1]);
    assert.equal(h.crosses_one, true);
  });

  it("zero cost is listed not logged or claimed as win", () => {
    const pairs: Array<[number, number]> = [
      [0, 1],
      [1, 0],
      [0, 0],
    ];
    for (const [a, b] of pairs) {
      const h = summarize({ zero: [repeat(a, 5), repeat(b, 5)] }, { draws: 40 });
      assert.equal(h.ratio, null);
      assert.deepEqual(h.undefined, ["zero"]);
    }
  });

  it("cheaper uncertain quality is inconclusive", () => {
    const q = summarize_quality({ q: [repeat(1, 5), repeat(1, 5)] });
    const h = summarize({ h: [repeat(5, 5), repeat(10, 5)] }, { draws: 40 });
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: h as unknown as Record<string, unknown>,
        ...FLAGS,
      }),
      "inconclusive",
    );
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: h as unknown as Record<string, unknown>,
        quality_noninferiority: { margin: 0.05 },
        ...FLAGS,
      }),
      "inconclusive",
    );
  });

  it("quality loss is not overridden by cheaper cost", () => {
    const perTask: PerTaskSamples = {};
    for (let i = 0; i < 40; i++) {
      perTask[String(i)] = [repeat(0, 5), repeat(1, 5)];
    }
    const q = summarize_quality(perTask);
    const h = summarize({ h: [repeat(5, 5), repeat(10, 5)] }, { draws: 40 });
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: h as unknown as Record<string, unknown>,
        ...FLAGS,
      }),
      "regressed",
    );
  });

  it("predeclared margin uses computed evidence", () => {
    const q = summarize_quality(
      { q: [repeat(1, 2000), repeat(1, 2000)] },
      { design: "independent_runs" },
    );
    const h = summarize({ h: [repeat(5, 5), repeat(10, 5)] }, { draws: 40 });
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: h as unknown as Record<string, unknown>,
        quality_noninferiority: { margin: 0.05 },
        ...FLAGS,
      }),
      "improved",
    );
    const invalidEvidence = [
      { margin: -0.1 },
      { margin: Number.NaN },
      { margin: 0, range95: [0, 0] as [number, number] },
    ];
    for (const evidence of invalidEvidence) {
      assert.throws(
        () =>
          decide({
            quality: q as unknown as Record<string, unknown>,
            hard: h as unknown as Record<string, unknown>,
            quality_noninferiority: evidence,
            ...FLAGS,
          }),
        RangeError,
      );
    }
  });

  it("missing proof and missing measurements are inconclusive", () => {
    const perTask: PerTaskSamples = {};
    for (let i = 0; i < 40; i++) {
      perTask[String(i)] = [repeat(1, 5), repeat(0, 5)];
    }
    const q = summarize_quality(perTask);
    const h = summarize({ h: [repeat(5, 5), repeat(10, 5)] }, { draws: 40 });
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: h as unknown as Record<string, unknown>,
        ...FLAGS,
        settings_match: false,
      }),
      "inconclusive",
    );
    assert.equal(
      decide({
        quality: q as unknown as Record<string, unknown>,
        hard: summarize({ h: [[0], [1]] }, { draws: 40 }) as unknown as Record<
          string,
          unknown
        >,
        ...FLAGS,
      }),
      "inconclusive",
    );
  });

  it("legacy quality ratio cannot bypass gate", () => {
    assert.throws(
      () =>
        decide({
          quality: { ratio: 1.8, crosses_one: false },
          hard: { ratio: 0.5, crosses_one: false },
          ...FLAGS,
        }),
      RangeError,
    );
  });

  it("interleave alternates arms", () => {
    const order = interleave(["new", "previous", "none"], ["bug-1"], 2);
    assert.deepEqual(
      order.map((r) => r.arm),
      ["new", "previous", "none", "new", "previous", "none"],
    );
  });
});
