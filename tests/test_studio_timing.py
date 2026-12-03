import unittest
from types import SimpleNamespace

from scripts.studio_timing import associate_speech, laughter_intervals, timed_tokens


class StudioTimingTest(unittest.TestCase):
    def test_single_weak_window_is_rejected_but_a_supported_one_is_retained(self):
        windows = [(i, i + 2, score) for i, score in enumerate([
            0.0117, 0.0, 0.0, 0.0117, 0.0117, 0.0,
        ])]
        self.assertEqual(laughter_intervals(windows, 10, 1, 0.011, 0.015), [
            {"start": 3.0, "end": 6.0, "score": 0.0117},
        ])

    def test_padded_events_are_bounded_and_stay_separate(self):
        windows = [(10, 100, 0.1), (150, 200, 0.1)]
        self.assertEqual(laughter_intervals(windows, 215, 100, 0.011, 0.015), [
            {"start": 0.0, "end": 1.25, "score": 0.1},
            {"start": 1.28, "end": 2.15, "score": 0.1},
        ])

    def test_each_laugh_only_contains_tokens_from_its_own_time_range(self):
        prediction = SimpleNamespace(
            tokens=["前", "你", "好", "<|Laughter|>", "，", "再", "见", "后"],
            timestamps=[0.0, 1.0, 1.2, 1.3, 1.5, 3.0, 3.4, 5.0],
        )
        tokens = list(timed_tokens(prediction, 160, 210, 10))
        rows = [{"start": 17.0, "end": 18.0}, {"start": 18.0, "end": 19.0}, {"start": 19.0, "end": 20.0}]
        associate_speech(rows, tokens)
        self.assertEqual([row["text"] for row in rows], ["你好，", "", "再见"])
