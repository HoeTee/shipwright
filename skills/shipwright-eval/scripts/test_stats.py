"""Observable aggregation failures and verdict boundaries."""
import unittest

from stats import decide, interleave, summarize, summarize_quality

FLAGS = dict(limiter_named=True, settings_match=True, errors_checked=True, work_confirmed=True)


class StatsTests(unittest.TestCase):
    def test_pass_counts_are_not_medians(self):
        q = summarize_quality({"bug": ([1, 1, 1, 0, 0], [1] * 5)})
        self.assertEqual(q["experiment"]["passes"], 3)
        self.assertEqual(q["experiment"]["pooled_rate"], .6)
        self.assertEqual(q["control"]["pooled_rate"], 1)
        self.assertAlmostEqual(q["difference"], -.4)

    def test_zeros_and_full_marks_preserve_attempts_and_uncertainty(self):
        for a, b in ((0, 1), (0, 0), (1, 1)):
            q = summarize_quality({"bug": ([a] * 5, [b] * 5)})
            self.assertEqual(q["experiment"]["attempts"], 5)
            self.assertEqual(len(q["tasks"]), 1)
            self.assertLess(q["range95"][0], q["range95"][1])

    def test_task_weight_and_repeat_dependence_are_explicit(self):
        q = summarize_quality({"a": ([1] * 100, [0] * 100), "b": ([0], [1])})
        self.assertEqual(q["difference"], 0)
        self.assertEqual(q["experiment"]["mean"], .5)
        self.assertNotEqual(q["experiment"]["pooled_rate"], .5)
        less = summarize_quality({"a": ([1], [0]), "b": ([0], [1])})
        self.assertEqual(q["range95"], less["range95"])

    def test_fixed_bank_independent_runs_have_declared_scope(self):
        q = summarize_quality({"a": ([1] * 100, [1] * 100)}, design="independent_runs")
        self.assertEqual(q["design"], "independent_runs")
        self.assertLess(q["range95"][0], 0)
        self.assertGreater(q["range95"][1], 0)

    def test_invalid_quality_is_rejected(self):
        for values in ({}, {"a": ([], [1])}, {"a": ([2], [1])}, {"a": ([float("nan")], [1])}):
            with self.assertRaises(ValueError):
                summarize_quality(values)

    def test_continuous_judge_scores_use_declared_bounds(self):
        q = summarize_quality({"q": ([.4, .9, .9, .9, .9], [.5, .5, .5, 1, 1])}, binary=False)
        h = summarize({"h": ([5] * 5, [10] * 5)}, draws=40)
        self.assertAlmostEqual(q["difference"], .1)
        self.assertEqual(decide(quality=q, hard=h, **FLAGS), "inconclusive")

    def test_continuous_bootstrap_includes_within_task_noise(self):
        h = summarize({"noisy": ([.4, .9, .9, .9, .9], [.5, .5, .5, 1, 1])}, draws=1000)
        self.assertLess(h["range95"][0], h["range95"][1])
        self.assertTrue(h["crosses_one"])

    def test_zero_cost_is_listed_not_logged_or_claimed_as_win(self):
        for a, b in ((0, 1), (1, 0), (0, 0)):
            h = summarize({"zero": ([a] * 5, [b] * 5)}, draws=40)
            self.assertIsNone(h["ratio"])
            self.assertEqual(h["undefined"], ["zero"])

    def test_cheaper_uncertain_quality_is_inconclusive(self):
        q = summarize_quality({"q": ([1] * 5, [1] * 5)})
        h = summarize({"h": ([5] * 5, [10] * 5)}, draws=40)
        self.assertEqual(decide(quality=q, hard=h, **FLAGS), "inconclusive")
        self.assertEqual(decide(quality=q, hard=h, quality_noninferiority={"margin": .05}, **FLAGS), "inconclusive")

    def test_quality_loss_is_not_overridden_by_cheaper_cost(self):
        q = summarize_quality({str(i): ([0] * 5, [1] * 5) for i in range(40)})
        h = summarize({"h": ([5] * 5, [10] * 5)}, draws=40)
        self.assertEqual(decide(quality=q, hard=h, **FLAGS), "regressed")

    def test_predeclared_margin_uses_computed_evidence(self):
        q = summarize_quality({"q": ([1] * 2000, [1] * 2000)}, design="independent_runs")
        h = summarize({"h": ([5] * 5, [10] * 5)}, draws=40)
        self.assertEqual(decide(quality=q, hard=h, quality_noninferiority={"margin": .05}, **FLAGS), "improved")
        for evidence in ({"margin": -.1}, {"margin": float("nan")}, {"margin": 0, "range95": (0, 0)}):
            with self.assertRaises(ValueError):
                decide(quality=q, hard=h, quality_noninferiority=evidence, **FLAGS)

    def test_missing_proof_and_missing_measurements_are_inconclusive(self):
        q = summarize_quality({str(i): ([1] * 5, [0] * 5) for i in range(40)})
        h = summarize({"h": ([5] * 5, [10] * 5)}, draws=40)
        self.assertEqual(decide(quality=q, hard=h, **dict(FLAGS, settings_match=False)), "inconclusive")
        self.assertEqual(decide(quality=q, hard=summarize({"h": ([0], [1])}, draws=40), **FLAGS), "inconclusive")

    def test_legacy_quality_ratio_cannot_bypass_gate(self):
        with self.assertRaises(ValueError):
            decide(quality={"ratio": 1.8, "crosses_one": False}, hard={"ratio": .5, "crosses_one": False}, **FLAGS)

    def test_interleave_alternates_arms(self):
        order = interleave(["new", "previous", "none"], ["bug-1"], 2)
        self.assertEqual([r["arm"] for r in order], ["new", "previous", "none"] * 2)


if __name__ == "__main__":
    unittest.main()
