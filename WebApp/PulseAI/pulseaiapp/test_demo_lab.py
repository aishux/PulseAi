"""The Live Demo page: each tab shows what the real code does, and bad input gives a message, not an error page."""

import json
import unittest

from pulseaiapp import demo_lab
from pulseaiapp.demo_lab import BadInput
from pulseaiapp.triage import action_text, get_engine

SENSOR = '{"origin": "SENSOR_ALERT", "reading_value": 548.7}'
RULE = 'rule r priority 1: when reading_value >= 500 then escalate("CRITICAL");'


class RuleLabTests(unittest.TestCase):
    def test_a_good_rule_reaches_a_decision(self):
        result = demo_lab.run_rules(RULE, SENSOR)
        self.assertEqual((result["stage"], result["decision"]["level"]), ("done", "CRITICAL"))
        self.assertTrue(result["rules"][0]["fired"])
        self.assertIn(result["antlr"], (True, None))  # None until antlr/generate.py has run

    def test_every_part_of_the_tree_has_its_own_value(self):
        tree = demo_lab.run_rules(RULE, SENSOR)["rules"][0]["tree"]
        self.assertEqual((tree["label"], tree["value"]), (">=", "true"))
        self.assertEqual([(c["label"], c["value"]) for c in tree["children"]],
                         [("reading_value", "548.7"), ("500", "500")])

    def test_each_kind_of_mistake_stops_at_its_own_stage(self):
        cases = [('rule r priority 1: when "x', "lexer"), (RULE.replace("500", ""), "parser"),
                 (RULE.replace("escalate", "escalte"), "checker"), ("", "parser")]
        for source, stage in cases:
            with self.subTest(stage=stage, source=source):
                result = demo_lab.run_rules(source, SENSOR)
                self.assertEqual(result["stage"], stage)
                self.assertTrue(result["problems"])

    def test_the_real_rules_file_agrees_with_the_website(self):
        root = demo_lab.find_rules_dir()
        result = demo_lab.run_rules((root / "rules" / "pulse.rules").read_text(encoding="utf-8"), SENSOR)
        self.assertEqual(result["decision"]["fired"], list(get_engine().decide(json.loads(SENSOR)).fired))

    def test_unusable_text_is_refused(self):
        for source, event in [("x" * (demo_lab.MAX_RULES_TEXT + 1), "{}"), (RULE, "[1]"), (RULE, "{")]:
            with self.subTest(event=event), self.assertRaises(BadInput):
                demo_lab.run_rules(source, event)


class AllocationTests(unittest.TestCase):
    def test_partitions_of_the_need(self):  # stock is 2 + 3 ambulances
        for need, sent, missing in [(0, 0, 0), (1, 1, 0), (2, 2, 0), (3, 3, 0), (5, 5, 0), (6, 5, 1)]:
            with self.subTest(need=need):
                plan = demo_lab.allocate({"ambulances": need})
                self.assertEqual(sum(row["allocated"] for row in plan["allocations"]), sent)
                self.assertEqual(plan["unmet"].get("ambulances", 0), missing)

    def test_the_nearest_place_is_used_first(self):
        places = [row["place"] for row in demo_lab.allocate({"ambulances": 3})["allocations"]]
        self.assertEqual(places, ["Station A", "Station B"])

    def test_a_shortage_is_high_by_the_real_rules(self):
        self.assertEqual(demo_lab.plan({"doctors": 4})["decision"]["level"], "HIGH")
        self.assertIsNone(demo_lab.plan({"doctors": 3})["decision"]["level"])

    def test_bad_numbers_are_refused(self):
        for need in (-1, "three", 1.5, None, 100):
            with self.subTest(need=need), self.assertRaises(BadInput):
                demo_lab.allocate({"ambulances": need})


class WorkerTests(unittest.TestCase):
    def test_threads_and_a_one_by_one_count_agree(self):
        for workers in (1, 4, demo_lab.MAX_WORKERS):
            with self.subTest(workers=workers):
                result = demo_lab.run_workers(workers, 803)
                self.assertTrue(result["same"])
                self.assertEqual((result["processed"], result["failed"]), (803, 0))

    def test_broken_events_are_counted_and_do_not_stop_the_workers(self):
        result = demo_lab.run_workers(4, 100, broken=True)
        self.assertEqual((result["processed"], result["failed"], result["same"]), (100, 5, True))

    def test_limits(self):
        for workers, events in [(0, 10), (17, 10), (4, 0), (4, 5001), ("x", 10)]:
            with self.subTest(workers=workers, events=events), self.assertRaises(BadInput):
                demo_lab.run_workers(workers, events)


class SignalTests(unittest.TestCase):
    def send(self, kind, places=frozenset({"guatemala"}), **form):
        result = demo_lab.send_signal(kind, form, places)
        return result, [step["node"] for step in result["steps"]]

    def test_an_anomaly_reaches_the_website_and_a_normal_reading_does_not(self):
        result, nodes = self.send("sensor", place="Guatemala", reading=548.7)
        self.assertEqual((nodes[-1], result["decision"]["level"]), ("web", "CRITICAL"))
        result, nodes = self.send("sensor", place="Guatemala", reading=124)
        self.assertEqual((nodes[-1], result["signal"]), ("flink", None))

    def test_a_harmless_tweet_is_dropped(self):
        self.assertIsNone(self.send("tweet", tweet="Lovely weather today")[0]["signal"])
        self.assertEqual(self.send("tweet", tweet="A building collapsed")[0]["decision"]["level"], "HIGH")

    def test_a_citizen_report_gets_a_plan_and_a_level(self):
        result, nodes = self.send("citizen", place="Mixco", what="One person is unconscious", critical=2, injured=5)
        self.assertIn("alloc", nodes)
        self.assertEqual(result["decision"]["level"], "CRITICAL")
        self.assertEqual(result["plan"]["unmet"], {"beds": 2})

    def test_photos_are_checked_only_where_there_are_alerts(self):
        self.assertEqual(self.send("satellite", place="Guatemala")[1][-1], "web")
        self.assertEqual(self.send("satellite", place="Paris")[1][-1], "agents")

    def test_unusable_forms_are_refused(self):
        for kind, form in [("sensor", {"reading": "x"}), ("sensor", {"reading": "nan"}), ("tweet", {}), ("citizen", {}),
                           ("pigeon", {})]:
            with self.subTest(kind=kind, form=form), self.assertRaises(BadInput):
                self.send(kind, **form)


class ActionTextTests(unittest.TestCase):
    def test_actions_in_plain_words(self):
        cases = {"dispatch('ambulances', 2)": "Send 2 ambulances", "dispatch('doctors', 1)": "Send 1 doctor",
                 "notify('fire_department')": "Tell fire department",
                 "request('damage_analysis')": "Start damage analysis",
                 "escalate('HIGH')": "", "ignore()": "No response needed", "something else": "something else"}
        for action, text in cases.items():
            with self.subTest(action=action):
                self.assertEqual(action_text(action), text)


if __name__ == "__main__":
    unittest.main()
