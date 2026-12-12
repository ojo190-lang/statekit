import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateClassificationMetrics,
  sweepPositiveThreshold,
} from "../src/benchmark.ts";

void test("benchmark utilities calculate neutral classification metrics", () => {
  const metrics = calculateClassificationMetrics(
    [
      { predicted: "open", expected: "open" },
      { predicted: "open", expected: "closed" },
      { predicted: "closed", expected: "closed" },
      { predicted: "closed", expected: "open" },
    ],
    "open",
  );

  assert.equal(metrics.truePositive, 1);
  assert.equal(metrics.falsePositive, 1);
  assert.equal(metrics.trueNegative, 1);
  assert.equal(metrics.falseNegative, 1);
  assert.equal(metrics.precision, 0.5);
  assert.equal(metrics.recall, 0.5);
  assert.equal(metrics.f1, 0.5);
});

void test("benchmark threshold sweep contains every requested threshold", () => {
  const results = sweepPositiveThreshold(
    [
      { score: 0.8, expectedPositive: true },
      { score: 0.6, expectedPositive: true },
      { score: 0.4, expectedPositive: false },
    ],
    [0.5, 0.7],
  );

  assert.deepEqual(results.map((result) => result.threshold), [0.5, 0.7]);
  assert.equal(results[0]?.recall, 1);
  assert.equal(results[1]?.precision, 1);
  assert.equal(results[1]?.falsePositiveRate, 0);
});
