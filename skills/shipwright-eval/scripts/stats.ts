#!/usr/bin/env node
/** Bounded quality differences and continuous cost ratios for one eval. */

export type ArmSamples = readonly number[];
export type PerTaskSamples = Record<string, readonly [ArmSamples, ArmSamples]>;
export type QualityDesign = "independent_tasks" | "independent_runs";

export interface QualityArmSummary {
  attempts: number;
  mean: number;
  passes?: number;
  pooled_rate?: number;
}

export interface QualityTaskRow {
  task: string;
  experiment: QualityArmSummary;
  control: QualityArmSummary;
  difference: number;
}

export interface QualitySummary {
  kind: "bounded_quality";
  difference: number;
  range95: [number, number];
  method: "hoeffding";
  design: QualityDesign;
  bounds: [number, number];
  task_count: number;
  tasks: QualityTaskRow[];
  experiment: QualityArmSummary;
  control: QualityArmSummary;
}

export interface SummarizeQualityOptions {
  bounds?: readonly [number, number];
  binary?: boolean;
  design?: QualityDesign;
}

export interface ContinuousTaskRow {
  task: string;
  experiment_median: number;
  control_median: number;
  experiment_range: [number, number];
  control_range: [number, number];
  measurable: boolean;
  ratio: number | null;
}

export interface ContinuousSummary {
  ratio: number | null;
  range95: [number, number] | null;
  crosses_one: boolean;
  better_on: string | null;
  tasks: ContinuousTaskRow[];
  undefined: string[];
  inference_ready?: boolean;
}

export interface SummarizeOptions {
  lower_is_better?: boolean;
  seed?: number;
  draws?: number;
}

export interface QualityNoninferiority {
  margin: number;
  range95?: readonly [number, number] | null;
}

export interface DecideParams {
  quality: Record<string, unknown>;
  hard: Record<string, unknown>;
  limiter_named: boolean;
  settings_match: boolean;
  errors_checked: boolean;
  work_confirmed: boolean;
  quality_noninferiority?: QualityNoninferiority | null;
}

export type Verdict =
  | "improved"
  | "regressed"
  | "no-measurable-difference"
  | "inconclusive";

export interface InterleaveEntry {
  arm: string;
  task: string;
  rep: number;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) {
    throw new RangeError("mean requires at least one data point");
  }
  let total = 0;
  for (const v of values) {
    total += v;
  }
  return total / values.length;
}

function sum(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total += v;
  }
  return total;
}

function minVal(values: readonly number[]): number {
  let result = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] < result) result = values[i];
  }
  return result;
}

function maxVal(values: readonly number[]): number {
  let result = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] > result) result = values[i];
  }
  return result;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) {
    throw new RangeError("no median for empty data");
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function spread(values: readonly number[]): number {
  return maxVal(values) - minVal(values);
}

export function geometric_mean(values: readonly number[]): number {
  return Math.exp(mean(values.map((value) => Math.log(value))));
}

/** Deterministic seeded PRNG (mulberry32) for reproducible percentile bootstraps. */
function createRng(seed: number): () => number {
  let state = (seed | 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function choices<T>(items: readonly T[], k: number, rng: () => number): T[] {
  const out: T[] = new Array(k);
  const n = items.length;
  for (let i = 0; i < k; i++) {
    out[i] = items[Math.floor(rng() * n)];
  }
  return out;
}

/**
 * Equal-task mean difference with a conservative 95% Hoeffding bound.
 *
 * independent_tasks: task clusters are independent; repeats within each task
 * may depend arbitrarily. Claims concern the sampled task population.
 * independent_runs: all run scores are independent, conditional on a fixed
 * bank. Claims concern only that bank. Declare this design before collecting
 * data; do not select the narrower interval after seeing the scores.
 * See references/numbers.md for the bound and assumptions.
 */
export function summarize_quality(
  per_task: PerTaskSamples,
  options: SummarizeQualityOptions = {},
): QualitySummary {
  const bounds = options.bounds ?? [0, 1];
  const binary = options.binary ?? true;
  const design = options.design ?? "independent_tasks";

  if (bounds.length !== 2) {
    throw new RangeError("quality bounds must be finite and increasing");
  }
  const [lo, hi] = bounds;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
    throw new RangeError("quality bounds must be finite and increasing");
  }
  if (binary && (lo !== 0 || hi !== 1)) {
    throw new RangeError("binary quality uses bounds (0, 1)");
  }
  const entries = Object.entries(per_task);
  if (
    (design !== "independent_tasks" && design !== "independent_runs") ||
    entries.length === 0
  ) {
    throw new RangeError("quality needs tasks and a declared independence design");
  }

  const rows: QualityTaskRow[] = [];
  for (const [name, [experiment, control]] of entries) {
    if (!experiment || experiment.length === 0 || !control || control.length === 0) {
      throw new RangeError(
        `${name} needs samples on both arms; encode failed attempts, do not drop them`,
      );
    }
    for (const value of [...experiment, ...control]) {
      if (
        !Number.isFinite(value) ||
        value < lo ||
        value > hi ||
        (binary && value !== 0 && value !== 1)
      ) {
        throw new RangeError(`${name} has a score outside its declared scale`);
      }
    }
    const expSummary: QualityArmSummary = {
      attempts: experiment.length,
      mean: mean(experiment),
    };
    const ctrlSummary: QualityArmSummary = {
      attempts: control.length,
      mean: mean(control),
    };
    if (binary) {
      expSummary.passes = sum(experiment);
      ctrlSummary.passes = sum(control);
    }
    rows.push({
      task: name,
      experiment: expSummary,
      control: ctrlSummary,
      difference: expSummary.mean - ctrlSummary.mean,
    });
  }

  const count = rows.length;
  const width = hi - lo;
  const difference = mean(rows.map((row) => row.difference));

  let squaredRanges: number;
  if (design === "independent_tasks") {
    squaredRanges = (4 * width * width) / count;
  } else {
    let invSum = 0;
    for (const row of rows) {
      invSum += 1 / row.experiment.attempts + 1 / row.control.attempts;
    }
    squaredRanges = ((width * width) / (count * count)) * invSum;
  }
  const radius = Math.sqrt((squaredRanges * Math.log(40)) / 2);

  const buildArm = (arm: "experiment" | "control"): QualityArmSummary => {
    const armSummary: QualityArmSummary = {
      attempts: sum(rows.map((row) => row[arm].attempts)),
      mean: mean(rows.map((row) => row[arm].mean)),
    };
    if (binary) {
      const passes = sum(rows.map((row) => row[arm].passes ?? 0));
      armSummary.passes = passes;
      armSummary.pooled_rate = passes / armSummary.attempts;
    }
    return armSummary;
  };

  return {
    kind: "bounded_quality",
    difference,
    range95: [Math.max(-width, difference - radius), Math.min(width, difference + radius)],
    method: "hoeffding",
    design,
    bounds: [lo, hi],
    task_count: count,
    tasks: rows,
    experiment: buildArm("experiment"),
    control: buildArm("control"),
  };
}

/** Continuous metrics only. Bootstrap both tasks and runs within each task. */
export function summarize(
  per_task: PerTaskSamples,
  options: SummarizeOptions = {},
): ContinuousSummary {
  const lowerIsBetter = options.lower_is_better ?? true;
  const seed = options.seed ?? 0;
  const draws = options.draws ?? 2000;

  const entries = Object.entries(per_task);
  if (entries.length === 0 || draws < 20) {
    throw new RangeError("continuous summary needs tasks and at least 20 draws");
  }

  const rows: ContinuousTaskRow[] = [];
  const ratios: number[] = [];

  for (const [name, [experiment, control]] of entries) {
    if (!experiment || experiment.length === 0 || !control || control.length === 0) {
      throw new RangeError(`${name} needs samples on both arms`);
    }
    for (const v of [...experiment, ...control]) {
      if (!Number.isFinite(v) || v < 0) {
        throw new RangeError(`${name} needs finite nonnegative measurements`);
      }
    }
    const experimentMedian = median(experiment);
    const controlMedian = median(control);
    const row: ContinuousTaskRow = {
      task: name,
      experiment_median: experimentMedian,
      control_median: controlMedian,
      experiment_range: [minVal(experiment), maxVal(experiment)],
      control_range: [minVal(control), maxVal(control)],
      measurable:
        Math.abs(experimentMedian - controlMedian) >
        Math.max(spread(experiment), spread(control)),
      ratio: null,
    };
    if (controlMedian !== 0 && experimentMedian !== 0) {
      row.ratio = experimentMedian / controlMedian;
      ratios.push(row.ratio);
    }
    rows.push(row);
  }

  if (ratios.length === 0) {
    return {
      ratio: null,
      range95: null,
      crosses_one: true,
      better_on: `0 / ${rows.length}`,
      tasks: rows,
      undefined: rows.map((row) => row.task),
    };
  }

  const rng = createRng(seed);
  const boots: number[] = [];
  const validNames = rows.filter((row) => row.ratio !== null).map((row) => row.task);

  for (let d = 0; d < draws; d++) {
    const sampledRatios: number[] = [];
    for (const name of choices(validNames, validNames.length, rng)) {
      const [experiment, control] = per_task[name];
      const a = median(choices(experiment, experiment.length, rng));
      const b = median(choices(control, control.length, rng));
      if (a <= 0 || b <= 0) {
        // A zero-containing metric has no finite log-ratio interval.
        return {
          ratio: geometric_mean(ratios),
          range95: null,
          crosses_one: true,
          better_on: null,
          tasks: rows,
          undefined: [name],
          inference_ready: false,
        };
      }
      sampledRatios.push(a / b);
    }
    boots.push(geometric_mean(sampledRatios));
  }

  boots.sort((a, b) => a - b);
  const low = Math.trunc(draws * 0.025);
  const high = Math.trunc(draws * 0.975) - 1;
  const interval: [number, number] = [boots[low], boots[high]];

  const better = lowerIsBetter
    ? ratios.filter((ratio) => ratio < 1).length
    : ratios.filter((ratio) => ratio > 1).length;

  return {
    ratio: geometric_mean(ratios),
    range95: interval,
    crosses_one: interval[0] <= 1 && 1 <= interval[1],
    better_on: `${better} / ${ratios.length}`,
    tasks: rows,
    undefined: rows.filter((row) => row.ratio === null).map((row) => row.task),
    inference_ready:
      ratios.length === rows.length &&
      entries.every(([, [a, b]]) => a.length >= 2 && b.length >= 2),
  };
}

function isSignificant(
  summary: Record<string, unknown>,
  wantBelow: boolean,
): boolean {
  if (
    summary.inference_ready === false ||
    summary.ratio === null ||
    summary.ratio === undefined ||
    summary.crosses_one
  ) {
    return false;
  }
  const ratio = Number(summary.ratio);
  return wantBelow ? ratio < 1 : ratio > 1;
}

/** Use bounded quality evidence; absence of a loss is not noninferiority. */
export function decide(params: DecideParams): Verdict {
  const {
    quality,
    hard,
    limiter_named,
    settings_match,
    errors_checked,
    work_confirmed,
    quality_noninferiority = null,
  } = params;

  if (quality.kind !== "bounded_quality") {
    throw new RangeError("quality must come from summarize_quality, not a median ratio");
  }
  const range95 = quality.range95 as [number, number];
  const [low, high] = range95;
  let qualitySafe = false;

  if (quality_noninferiority !== null && quality_noninferiority !== undefined) {
    const margin = quality_noninferiority.margin;
    if (
      !Number.isFinite(margin) ||
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      margin < 0 ||
      low > high
    ) {
      throw new RangeError(
        "noninferiority needs a nonnegative margin and ordered finite bounds",
      );
    }
    const supplied = quality_noninferiority.range95;
    if (
      supplied !== null &&
      supplied !== undefined &&
      (supplied.length !== 2 || supplied[0] !== low || supplied[1] !== high)
    ) {
      throw new RangeError("noninferiority bounds must be the computed quality bounds");
    }
    qualitySafe = low >= -margin;
  }

  if (!(limiter_named && settings_match && errors_checked && work_confirmed)) {
    return "inconclusive";
  }
  if (hard.inference_ready === false || hard.ratio === null || hard.ratio === undefined) {
    return "inconclusive";
  }

  const qualityDown = high < 0;
  const qualityUp = low > 0;
  const hardDown = isSignificant(hard, true);
  const hardUp = isSignificant(hard, false);

  if (qualityDown) {
    return "regressed";
  }
  if (hardDown && (qualitySafe || qualityUp)) {
    return "improved";
  }
  if (hardDown) {
    return "inconclusive";
  }
  if (qualityUp && !hardUp) {
    return "improved";
  }
  if (hardUp && !qualityUp) {
    return "regressed";
  }
  return "no-measurable-difference";
}

/** Alternate arms inside one run so time-of-day drift hits each arm alike. */
export function interleave(
  arms: readonly string[],
  tasks: readonly string[],
  repeats: number,
): InterleaveEntry[] {
  const order: InterleaveEntry[] = [];
  for (let rep = 0; rep < repeats; rep++) {
    for (const task of tasks) {
      for (const arm of arms) {
        order.push({ arm, task, rep });
      }
    }
  }
  return order;
}
