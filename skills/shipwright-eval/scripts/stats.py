#!/usr/bin/env python3
"""Bounded quality differences and continuous cost ratios for one eval."""

from __future__ import annotations

import math
import random
import statistics


def median(values: list[float]) -> float:
    return statistics.median(values)


def _spread(values: list[float]) -> float:
    return max(values) - min(values)


def geometric_mean(values: list[float]) -> float:
    return math.exp(statistics.mean(math.log(value) for value in values))


def summarize_quality(per_task: dict, *, bounds: tuple[float, float] = (0, 1),
                      binary: bool = True, design: str = "independent_tasks") -> dict:
    """Equal-task mean difference with a conservative 95% Hoeffding bound.

    independent_tasks: task clusters are independent; repeats within each task
    may depend arbitrarily. Claims concern the sampled task population.
    independent_runs: all run scores are independent, conditional on a fixed
    bank. Claims concern only that bank. Declare this design before collecting
    data; do not select the narrower interval after seeing the scores.
    See references/numbers.md for the bound and assumptions.
    """
    lo, hi = bounds
    if not all(math.isfinite(v) for v in bounds) or lo >= hi:
        raise ValueError("quality bounds must be finite and increasing")
    if binary and bounds != (0, 1):
        raise ValueError("binary quality uses bounds (0, 1)")
    if design not in ("independent_tasks", "independent_runs") or not per_task:
        raise ValueError("quality needs tasks and a declared independence design")
    rows = []
    for name, (experiment, control) in per_task.items():
        if not experiment or not control:
            raise ValueError(f"{name} needs samples on both arms; encode failed attempts, do not drop them")
        for value in [*experiment, *control]:
            if not math.isfinite(value) or not lo <= value <= hi or (binary and value not in (0, 1)):
                raise ValueError(f"{name} has a score outside its declared scale")
        row = {"task": name}
        for arm, samples in (("experiment", experiment), ("control", control)):
            row[arm] = {"attempts": len(samples), "mean": statistics.mean(samples)}
            if binary:
                row[arm]["passes"] = sum(samples)
        row["difference"] = row["experiment"]["mean"] - row["control"]["mean"]
        rows.append(row)
    count, width = len(rows), hi - lo
    difference = statistics.mean(row["difference"] for row in rows)
    if design == "independent_tasks":
        squared_ranges = 4 * width ** 2 / count
    else:
        squared_ranges = width ** 2 / count ** 2 * sum(
            1 / row[arm]["attempts"] for row in rows for arm in ("experiment", "control"))
    radius = math.sqrt(squared_ranges * math.log(40) / 2)
    summary = {"kind": "bounded_quality", "difference": difference,
               "range95": (max(-width, difference - radius), min(width, difference + radius)),
               "method": "hoeffding", "design": design, "bounds": bounds,
               "task_count": count, "tasks": rows}
    for arm in ("experiment", "control"):
        summary[arm] = {"attempts": sum(row[arm]["attempts"] for row in rows),
                        "mean": statistics.mean(row[arm]["mean"] for row in rows)}
        if binary:
            summary[arm]["passes"] = sum(row[arm]["passes"] for row in rows)
            summary[arm]["pooled_rate"] = summary[arm]["passes"] / summary[arm]["attempts"]
    return summary


def summarize(per_task: dict, *, lower_is_better: bool = True, seed: int = 0, draws: int = 2000) -> dict:
    """Continuous metrics only. Bootstrap both tasks and runs within each task."""
    if not per_task or draws < 20:
        raise ValueError("continuous summary needs tasks and at least 20 draws")
    rows = []
    ratios = []
    for name, pair in per_task.items():
        experiment, control = pair
        if not experiment or not control:
            raise ValueError(f"{name} needs samples on both arms")
        if any(not math.isfinite(v) or v < 0 for v in [*experiment, *control]):
            raise ValueError(f"{name} needs finite nonnegative measurements")
        experiment_median = median(experiment)
        control_median = median(control)
        row = {
            "task": name,
            "experiment_median": experiment_median,
            "control_median": control_median,
            "experiment_range": (min(experiment), max(experiment)),
            "control_range": (min(control), max(control)),
            "measurable": abs(experiment_median - control_median) > max(_spread(experiment), _spread(control)),
        }
        if control_median == 0 or experiment_median == 0:
            row["ratio"] = None
        else:
            row["ratio"] = experiment_median / control_median
            ratios.append(row["ratio"])
        rows.append(row)
    if not ratios:
        return {
            "ratio": None,
            "range95": None,
            "crosses_one": True,
            "better_on": f"0 / {len(rows)}",
            "tasks": rows,
            "undefined": [row["task"] for row in rows],
        }
    generator = random.Random(seed)
    boots = []
    valid_names = [row["task"] for row in rows if row["ratio"] is not None]
    for _ in range(draws):
        sampled_ratios = []
        for name in generator.choices(valid_names, k=len(valid_names)):
            experiment, control = per_task[name]
            a = median(generator.choices(experiment, k=len(experiment)))
            b = median(generator.choices(control, k=len(control)))
            if a <= 0 or b <= 0:
                # A zero-containing metric has no finite log-ratio interval.
                return {"ratio": geometric_mean(ratios), "range95": None,
                        "crosses_one": True, "better_on": None, "tasks": rows,
                        "undefined": [name], "inference_ready": False}
            sampled_ratios.append(a / b)
        boots.append(geometric_mean(sampled_ratios))
    boots.sort()
    low = int(draws * 0.025)
    high = int(draws * 0.975) - 1
    interval = (boots[low], boots[high])
    if lower_is_better:
        better = sum(ratio < 1 for ratio in ratios)
    else:
        better = sum(ratio > 1 for ratio in ratios)
    return {
        "ratio": geometric_mean(ratios),
        "range95": interval,
        "crosses_one": interval[0] <= 1 <= interval[1],
        "better_on": f"{better} / {len(ratios)}",
        "tasks": rows,
        "undefined": [row["task"] for row in rows if row["ratio"] is None],
        "inference_ready": len(ratios) == len(rows) and all(
            len(a) >= 2 and len(b) >= 2 for a, b in per_task.values()),
    }


def _significant(summary: dict, *, want_below: bool) -> bool:
    if summary.get("inference_ready") is False or summary["ratio"] is None or summary["crosses_one"]:
        return False
    return summary["ratio"] < 1 if want_below else summary["ratio"] > 1


def decide(
    *,
    quality: dict,
    hard: dict,
    limiter_named: bool,
    settings_match: bool,
    errors_checked: bool,
    work_confirmed: bool,
    quality_noninferiority: dict | None = None,
) -> str:
    """Use bounded quality evidence; absence of a loss is not noninferiority."""
    if quality.get("kind") != "bounded_quality":
        raise ValueError("quality must come from summarize_quality, not a median ratio")
    low, high = quality["range95"]
    quality_safe = False
    if quality_noninferiority is not None:
        margin = quality_noninferiority["margin"]
        if not all(math.isfinite(v) for v in (margin, low, high)) or margin < 0 or low > high:
            raise ValueError("noninferiority needs a nonnegative margin and ordered finite bounds")
        supplied = quality_noninferiority.get("range95")
        if supplied is not None and tuple(supplied) != tuple(quality["range95"]):
            raise ValueError("noninferiority bounds must be the computed quality bounds")
        quality_safe = low >= -margin
    if not all((limiter_named, settings_match, errors_checked, work_confirmed)):
        return "inconclusive"
    if hard.get("inference_ready") is False or hard.get("ratio") is None:
        return "inconclusive"
    quality_down = high < 0
    quality_up = low > 0
    hard_down = _significant(hard, want_below=True)
    hard_up = _significant(hard, want_below=False)
    if quality_down:
        return "regressed"
    if hard_down and (quality_safe or quality_up):
        return "improved"
    if hard_down:
        return "inconclusive"
    if quality_up and not hard_up:
        return "improved"
    if hard_up and not quality_up:
        return "regressed"
    return "no-measurable-difference"


def interleave(arms: list[str], tasks: list[str], repeats: int) -> list[dict]:
    """Alternate arms inside one run so time-of-day drift hits each arm alike."""
    order = []
    for rep in range(repeats):
        for task in tasks:
            for arm in arms:
                order.append({"arm": arm, "task": task, "rep": rep})
    return order
