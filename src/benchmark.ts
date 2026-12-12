export type BenchmarkCase<L extends string = string> = {
  predicted: L;
  expected: L;
};

export type ClassificationMetrics<L extends string = string> = {
  total: number;
  positiveLabel: L;
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
  precision?: number;
  recall?: number;
  f1?: number;
  falsePositiveRate?: number;
  falseNegativeRate?: number;
};

export function calculateClassificationMetrics<L extends string>(
  cases: readonly BenchmarkCase<L>[],
  positiveLabel: L,
): ClassificationMetrics<L> {
  let truePositive = 0;
  let falsePositive = 0;
  let trueNegative = 0;
  let falseNegative = 0;

  for (const item of cases) {
    const predictedPositive = item.predicted === positiveLabel;
    const expectedPositive = item.expected === positiveLabel;
    if (predictedPositive && expectedPositive) truePositive++;
    else if (predictedPositive) falsePositive++;
    else if (expectedPositive) falseNegative++;
    else trueNegative++;
  }

  const precision =
    truePositive + falsePositive === 0
      ? undefined
      : truePositive / (truePositive + falsePositive);
  const recall =
    truePositive + falseNegative === 0
      ? undefined
      : truePositive / (truePositive + falseNegative);
  const f1 =
    precision === undefined || recall === undefined || precision + recall === 0
      ? undefined
      : (2 * precision * recall) / (precision + recall);
  const falsePositiveRate =
    falsePositive + trueNegative === 0
      ? undefined
      : falsePositive / (falsePositive + trueNegative);
  const falseNegativeRate =
    falseNegative + truePositive === 0
      ? undefined
      : falseNegative / (falseNegative + truePositive);

  return {
    total: cases.length,
    positiveLabel,
    truePositive,
    falsePositive,
    trueNegative,
    falseNegative,
    ...(precision !== undefined ? { precision } : {}),
    ...(recall !== undefined ? { recall } : {}),
    ...(f1 !== undefined ? { f1 } : {}),
    ...(falsePositiveRate !== undefined ? { falsePositiveRate } : {}),
    ...(falseNegativeRate !== undefined ? { falseNegativeRate } : {}),
  };
}

export type ThresholdCase = {
  score: number;
  expectedPositive: boolean;
};

export type ThresholdMetrics = {
  threshold: number;
} & ClassificationMetrics<"positive" | "negative">;

export function sweepPositiveThreshold(
  cases: readonly ThresholdCase[],
  thresholds: readonly number[],
): ThresholdMetrics[] {
  return thresholds.map((threshold) => {
    const classified: BenchmarkCase<"positive" | "negative">[] = cases.map(
      (item) => ({
        predicted: item.score >= threshold ? "positive" : "negative",
        expected: item.expectedPositive ? "positive" : "negative",
      }),
    );
    return {
      threshold,
      ...calculateClassificationMetrics(classified, "positive"),
    };
  });
}
