"""The work behind the Live Demo page: each function takes plain input and returns plain data for the browser.

Three kinds of step appear on the page, and every result says which kind it is:

* "real"  our own project code runs (PulseRules, its workers, triage)
* "copy"  a Python copy of our Java allocation, because the web server has no Java
* "sim"   stands in for a cloud service (Kafka, Flink, Gemini, BigQuery, Cloud Run)

Nothing here depends on Django, so it is tested without a server.
"""

from __future__ import annotations

import json
import time
from collections import Counter
from math import ceil
from typing import Any, Mapping, Optional, Sequence

from .triage import action_text, find_rules_dir, get_engine

MAX_RULES_TEXT = 8_000
MAX_EVENT_TEXT = 2_000
MAX_WORKERS = 16
MAX_EVENTS = 5_000

NORMAL_READING = 124.0
ANOMALY_DISTANCE = 60.0  # stands in for Flink's ML_DETECT_ANOMALIES

TYPE_FOR_RESOURCE = {
    "ambulances": "Ambulance", "fire_trucks": "Fire truck", "doctors": "Doctor", "nurses": "Nurse", "beds": "Bed",
}
STOCK: tuple[dict[str, Any], ...] = (
    {"place": "Station A", "type": "Ambulance", "available": 2, "distance_m": 1200},
    {"place": "Station B", "type": "Ambulance", "available": 3, "distance_m": 4000},
    {"place": "Fire House 1", "type": "Fire truck", "available": 1, "distance_m": 900},
    {"place": "Fire House 2", "type": "Fire truck", "available": 2, "distance_m": 5200},
    {"place": "Clinic C", "type": "Doctor", "available": 1, "distance_m": 2100},
    {"place": "City Hospital", "type": "Doctor", "available": 2, "distance_m": 3500},
    {"place": "City Hospital", "type": "Nurse", "available": 4, "distance_m": 3500},
    {"place": "City Hospital", "type": "Bed", "available": 5, "distance_m": 3500},
)


class BadInput(ValueError):
    """The visitor's input cannot be used. The message is shown on the page."""


# ---- the rule lab ------------------------------------------------------------------------------------------------


def _decision(decision: Any) -> dict[str, Any]:
    return {
        "level": decision.level,
        "ignored": decision.ignored,
        "fired": list(decision.fired),
        "actions": [text for action in decision.actions
                    if action.name != "tag" and (text := action_text(str(action)))],
        "errors": [f"{rule}: {message}" for rule, message in decision.errors],
    }


def _label(expr: Any) -> str:
    """The text on one node of the drawn tree."""
    name = type(expr).__name__
    if name in ("Binary", "Unary"):
        return str(expr.op)
    if name in ("Field", "Call"):
        return expr.name + ("()" if name == "Call" else "")
    if name == "ListLit":
        return "[ ]"
    if name == "Null":
        return "null"
    return json.dumps(expr.value, ensure_ascii=False)


def _tree(expr: Any, event: Mapping[str, Any]) -> dict[str, Any]:
    """The expression as nested dicts. `value` is what evaluating that part alone gives for the event."""
    from pulserules import EvalError, evaluate
    from pulserules.nodes import children

    try:
        value = json.dumps(evaluate(expr, event), ensure_ascii=False)
    except EvalError:
        value = "error"
    return {"label": _label(expr), "kind": type(expr).__name__, "value": value,
            "children": [_tree(child, event) for child in children(expr)]}


def _antlr_agrees(source: str, program: Any) -> Optional[bool]:
    """True if the ANTLR parser builds the same tree; None if that parser has not been generated here."""
    try:
        from antlr.ast_builder import parse_with_antlr
    except ImportError:
        return None
    return bool(parse_with_antlr(source) == program)


def run_rules(source: str, event_text: str) -> dict[str, Any]:
    """Take rule text through every stage of PulseRules, stopping at the first stage that finds a mistake.

    Requires: nothing; any text is allowed.
    Effects: returns `stage`, the last stage reached: "lexer", "parser", "checker" or "done". Before "done",
    `problems` lists the mistakes and `at` is the [line, column] of a lexer or parser mistake.
    Raises: BadInput if the texts are too long or the event is not a JSON object.
    """
    if len(source) > MAX_RULES_TEXT or len(event_text) > MAX_EVENT_TEXT:
        raise BadInput("That text is too long for the demo.")
    try:
        event = json.loads(event_text)
    except (ValueError, RecursionError) as exc:
        raise BadInput(f"The event is not valid JSON: {exc}") from exc
    if not isinstance(event, dict):
        raise BadInput("The event must be a JSON object, like {\"origin\": \"SENSOR_ALERT\"}.")
    if get_engine() is None:  # also puts PulseRules on the import path
        raise BadInput("PulseRules was not found on this server.")

    from pulserules import LexError, ParseError, RuleEngine, check, parse
    from pulserules.lexer import KEYWORDS, tokenize

    out: dict[str, Any] = {"stage": "lexer", "tokens": [], "problems": [], "at": None}
    try:
        for token in tokenize(source):
            if token.kind != "EOF":
                kind = "keyword" if token.kind in KEYWORDS else token.kind.lower() if token.kind.isalpha() else "symbol"
                out["tokens"].append({"text": token.text, "kind": kind, "line": token.line})
        out["stage"] = "parser"
        program = parse(source)
    except (LexError, ParseError) as exc:
        return {**out, "problems": [exc.message], "at": [exc.line, exc.col]}
    except RecursionError:
        return {**out, "problems": ["The brackets are nested too deeply."]}
    if not program.rules:
        return {**out, "problems": ["There are no rules yet."]}

    out["stage"] = "checker"
    out["antlr"] = _antlr_agrees(source, program)
    problems = check(program)
    if problems:
        return {**out, "problems": problems}

    engine = RuleEngine(program)
    decision = engine.decide(event)
    order = {name: place for place, name in enumerate(engine.rule_names)}
    rules = sorted(program.rules, key=lambda rule: order[rule.name])
    return {
        **out,
        "stage": "done",
        "decision": _decision(decision),
        "rules": [{"name": rule.name, "priority": rule.priority, "fired": rule.name in decision.fired,
                   "actions": [action.name for action in rule.actions], "tree": _tree(rule.condition, event)}
                  for rule in rules],
    }


# ---- allocation --------------------------------------------------------------------------------------------------


def _whole(value: Any, name: str, most: int) -> int:
    try:
        number = int(str(value))
    except ValueError as exc:
        raise BadInput(f"{name} must be a whole number.") from exc
    if not 0 <= number <= most:
        raise BadInput(f"{name} must be from 0 to {most}.")
    return number


def allocate(need: Mapping[str, Any], stock: Sequence[Mapping[str, Any]] = STOCK) -> dict[str, Any]:
    """Nearest-first allocation: the same steps as Allocator.java.

    Requires: need maps resources of TYPE_FOR_RESOURCE to numbers; stock rows look like STOCK.
    Effects: for every resource, sent + unmet == needed, and nearer stock is used before farther stock.
    Raises: BadInput if a number is missing, negative or too large.
    """
    wanted = {name: _whole(need.get(name, 0), name.replace("_", " "), 99) for name in TYPE_FOR_RESOURCE}
    rows = [{**row, "available": _whole(row.get("available"), f"Stock at {row.get('place')}", 99),
             "distance_m": _whole(row.get("distance_m"), f"Distance to {row.get('place')}", 99_999)} for row in stock]
    rows.sort(key=lambda row: row["distance_m"])
    sent: list[dict[str, Any]] = []
    unmet: dict[str, int] = {}
    for resource, needed in wanted.items():
        remaining = needed
        for row in rows:
            take = min(row["available"], remaining) if row["type"] == TYPE_FOR_RESOURCE[resource] else 0
            if take > 0:
                sent.append({"resource": resource, "place": row["place"], "allocated": take,
                             "distance_m": row["distance_m"]})
                remaining -= take
        if remaining > 0:
            unmet[resource] = remaining
    for resource, needed in wanted.items():  # the rep invariant of AllocationPlan.java
        total = sum(row["allocated"] for row in sent if row["resource"] == resource) + unmet.get(resource, 0)
        assert total == needed, f"amounts do not add up for {resource}"
    return {"needed": wanted, "allocations": sent, "unmet": unmet}


def plan(need: Mapping[str, Any], stock: Sequence[Mapping[str, Any]] = STOCK) -> dict[str, Any]:
    """An allocation, plus what the real rules say about its result."""
    result = allocate(need, stock)
    engine = get_engine()
    if engine is not None:
        from pulserules import event_from_allocation
        result["decision"] = _decision(engine.decide(event_from_allocation(result)))
    return result


# ---- workers -----------------------------------------------------------------------------------------------------


def run_workers(workers: Any, events: Any, broken: bool = False) -> dict[str, Any]:
    """Run the real threaded workers on sample events, then count the same events one by one and compare.

    Raises: BadInput if the numbers are out of range or the sample events are missing.
    """
    threads = _whole(workers, "Workers", MAX_WORKERS)
    total = _whole(events, "Events", MAX_EVENTS)
    root = find_rules_dir()
    engine = get_engine()
    if threads < 1 or total < 1:
        raise BadInput("Use at least one worker and one event.")
    if engine is None or root is None:
        raise BadInput("PulseRules was not found on this server.")
    from pulserules.worker import run_stream

    sample = json.loads((root / "examples" / "events.json").read_text(encoding="utf-8"))
    stream: list[Any] = [sample[i % len(sample)] for i in range(total)]
    if broken:
        stream += ["not an event"] * 5
    start = time.perf_counter()
    board = run_stream(engine, stream, threads).snapshot()
    elapsed = time.perf_counter() - start
    pattern = [engine.decide(event).level or "NONE" for event in sample]
    one_by_one = Counter(pattern[i % len(pattern)] for i in range(total))
    return {**board, "workers": threads, "milliseconds": round(elapsed * 1000), "pattern": pattern,
            "one_by_one": dict(one_by_one), "same": board["levels"] == dict(one_by_one)}


# ---- signals through the pipeline --------------------------------------------------------------------------------


def _step(node: str, kind: str, title: str, text: str, file: str = "", data: Any = None) -> dict[str, Any]:
    return {"node": node, "kind": kind, "title": title, "text": text, "file": file, "data": data}


def _text(form: Mapping[str, Any], name: str, most: int) -> str:
    return " ".join(str(form.get(name) or "").split())[:most]


def _alert_end(origin: str, info: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The last steps of every alert: stored, triaged by the real rules, shown."""
    engine = get_engine()
    if engine is None:
        raise BadInput("PulseRules was not found on this server.")
    decision = _decision(engine.decide({**info, "origin": origin}))
    return [
        _step("bq", "sim", "BigQuery stores the alert", "It is now a row that the website can read.",
              "SensorsAnomalyDetection/Flink_Queries.sql", {"alert_origin": origin, "alert_info_json": info}),
        _step("rules", "real", "PulseRules decides", _verdict(decision), "PulseRules/rules/pulse.rules", decision),
        _step("web", "real", "The website shows it", "Open Activity Feed to see it at the top of the list.",
              "WebApp/PulseAI/pulseaiapp/triage.py"),
    ], decision


def _verdict(decision: Mapping[str, Any]) -> str:
    if not decision["fired"]:
        return "No rule matched, so there is no level."
    names = " and ".join(decision["fired"]) if len(decision["fired"]) < 3 else f"{len(decision['fired'])} rules"
    return f"{decision['level'] or 'No level'}, because {names} matched."


def _sensor(form: Mapping[str, Any]) -> dict[str, Any]:
    place = _text(form, "place", 60)
    try:
        reading = float(form.get("reading", ""))
    except (TypeError, ValueError) as exc:
        raise BadInput("The reading must be a number.") from exc
    if not 0 <= reading <= 100_000:
        raise BadInput("The reading must be from 0 to 100000.")
    info = {"reading_value": reading, "event_location": place.lower() or None}
    steps = [
        _step("sensor", "sim", "A sensor sends a reading",
              f"{place or 'A sensor with no location'} reports {reading:g}.",
              "SensorsAnomalyDetection/publish_sensor_data.py", {**info, "sensor_id": "sensor_46"}),
        _step("kafka", "sim", "Kafka keeps it in line", "The reading waits on the topic iot-sensors.",
              "SensorsAnomalyDetection/publish_sensor_data.py"),
    ]
    query = "SensorsAnomalyDetection/Flink_Queries.sql"
    if abs(reading - NORMAL_READING) <= ANOMALY_DISTANCE:
        steps.append(_step("flink", "sim", "Flink sees nothing unusual",
                           f"Normal is about {NORMAL_READING:g}. The reading stops here.", query))
        return {"steps": steps, "decision": None, "signal": None}
    steps.append(_step("flink", "sim", "Flink finds an anomaly",
                       f"Normal is about {NORMAL_READING:g}. {reading:g} is far outside that.", query))
    end, decision = _alert_end("SENSOR_ALERT", info)
    return {"steps": steps + end, "decision": decision, "signal": {"kind": "SENSOR_ALERT", "info": info}}


_TWEET_WORDS = (
    ("collaps", "building collapse, people may be trapped"), ("trapped", "people trapped"),
    ("fire", "fire reported"), ("smoke", "smoke reported"), ("flood", "flooding reported"),
    ("submerged", "flooding reported"), ("injur", "people injured"), ("earthquake", "earthquake damage reported"),
)


def _tweet(form: Mapping[str, Any]) -> dict[str, Any]:
    tweet = _text(form, "tweet", 280)
    if not tweet:
        raise BadInput("Write a tweet first.")
    found = next((meaning for word, meaning in _TWEET_WORDS if word in tweet.lower()), None)
    answer = f"VERIFIED {found}" if found else "IGNORE"
    source = "TweetsClassification/Flink_Queries.sql"
    steps = [
        _step("tweet", "sim", "Someone posts a tweet", tweet, "TweetsClassification/publish_tweets.py"),
        _step("kafka", "sim", "Kafka keeps it in line", "The tweet waits on the topic raw-tweets.",
              "TweetsClassification/publish_tweets.py"),
        _step("flink", "sim", "Gemini reads it inside Flink",
              f"The model answers: {answer}. Here a word list stands in for the model.", source,
              {"ai_analysis": answer}),
    ]
    if not found:
        steps.append(_step("flink", "sim", "The tweet is dropped", "Only tweets marked VERIFIED become alerts.",
                           source))
        return {"steps": steps, "decision": None, "signal": None}
    info = {"ai_analysis": answer, "tweet_content": tweet}
    end, decision = _alert_end("TWEET_INC_ALERT", info)
    return {"steps": steps + end, "decision": decision, "signal": {"kind": "TWEET_INC_ALERT", "info": info}}


def forecast(critical: int, injured: int, fire: bool) -> dict[str, int]:
    """Stands in for the agent's forecast from past disasters."""
    people = critical + injured
    return {"ambulances": ceil(people / 2), "fire_trucks": int(fire), "doctors": ceil(people / 3),
            "nurses": ceil(people / 2), "beds": people}


def _citizen(form: Mapping[str, Any]) -> dict[str, Any]:
    place, what = _text(form, "place", 60) or "Unknown place", _text(form, "what", 300)
    if not what:
        raise BadInput("Say what happened first.")
    critical, injured = _whole(form.get("critical", 0), "Critical people", 99), _whole(
        form.get("injured", 0), "Injured people", 99)
    fire = bool(form.get("fire"))
    need = forecast(critical, injured, fire)
    result = allocate(need)
    short = ", ".join(f"{count} {name.replace('_', ' ')}" for name, count in result["unmet"].items())
    summary = (f"{place}: {what.rstrip('.')}. {critical} critical, {injured} injured. "
               f"{'There is a fire.' if fire else 'No fire.'}")
    row = {"case_summary": summary, "photo": bool(form.get("photo"))}
    engine = get_engine()
    if engine is None:
        raise BadInput("PulseRules was not found on this server.")
    from pulserules import event_from_case_row
    decision = _decision(engine.decide(event_from_case_row(
        {"case_summary": summary, "case_image_uri": "photo" if row["photo"] else None})))
    analyser = "CitizenCaseAnalysis/Agent_Creation.sql"
    steps = [
        _step("citizen", "sim", "A citizen asks for help", what),
        _step("agents", "sim", "Agents interview the citizen",
              "The info collector asks questions, then the case summariser writes one summary.",
              "ADK_Agent/pulseai_agent/agent.py", {"case_summary": summary}),
        _step("kafka", "sim", "Kafka keeps the case in line", "The case waits on the topic citizen_raised_cases.",
              "ADK_Agent/pulseai_agent/kafka_producer.py"),
        _step("flink", "sim", "A Flink agent plans the case", "It looks for nearby alerts and forecasts the need.",
              analyser, need),
        _step("alloc", "copy", "The nearest help is allocated",
              f"Still missing: {short}." if short else "Everything that is needed can be sent.",
              "CitizenCaseAnalysis/UDF_Utility/pulseaiudf/Allocator.java", result),
        _step("bq", "sim", "BigQuery stores the case and its report", "The website can read both now.", analyser),
        _step("rules", "real", "PulseRules decides", _verdict(decision), "PulseRules/rules/pulse.rules", decision),
        _step("web", "real", "The website shows it", "Open Cases to see it at the top of the list.",
              "WebApp/PulseAI/pulseaiapp/triage.py"),
    ]
    return {"steps": steps, "decision": decision, "signal": {"kind": "CASE", "info": row}, "plan": result}


def _satellite(form: Mapping[str, Any], places_with_alerts: frozenset[str]) -> dict[str, Any]:
    place = _text(form, "place", 60) or "Unknown place"
    query = "DamageDetectionAnalysis/Agent_Creation.sql"
    steps = [
        _step("satellite", "sim", "A satellite photo arrives", f"A before and after pair of {place}."),
        _step("kafka", "sim", "Kafka keeps it in line", "The file event waits on the topic satellite-file-events.",
              "DamageDetectionAnalysis/Flink_Queries.sql"),
        _step("flink", "sim", "Flink wakes an agent", "The agent looks for recent alerts about the same place.", query),
    ]
    if place.lower() not in places_with_alerts:
        steps.append(_step("agents", "sim", "The agent stops",
                           f"There are no alerts for {place}, so an expensive photo check is not started.", query))
        return {"steps": steps, "decision": None, "signal": None}
    steps += [
        _step("agents", "sim", "The agent asks for a check",
              f"There are alerts for {place}, so it calls our tool.", query),
        _step("mcp", "sim", "The trigger server starts one job",
              "It remembers each photo pair, so asking twice still starts the job once.",
              "MCPCloudRunJob/mcp_server.py"),
        _step("model", "sim", "The image model compares the photos", "It marks each building by how badly it is hurt.",
              "DamageDetectionAnalysis/Damage_Detection_ML",
              {"no damage": 2, "minor": 1, "major": 1, "destroyed": 2}),
        _step("bq", "sim", "BigQuery stores the report", "Damage reports have no level: PulseRules does not read them.",
              query),
        _step("web", "real", "The website shows it", "Open Damage Analysis to compare the two photos.",
              "WebApp/PulseAI/pulseaiapp/views.py"),
    ]
    return {"steps": steps, "decision": None, "signal": None}


def send_signal(kind: str, form: Mapping[str, Any], places_with_alerts: frozenset[str]) -> dict[str, Any]:
    """Follow one signal through the pipeline.

    Effects: returns the `steps` in order, the `decision` of the real rules (None if the signal is filtered out
    or has no level) and `signal`, a small record from which the website can show the new row.
    Raises: BadInput for an unknown kind or unusable form values.
    """
    if kind == "sensor":
        return _sensor(form)
    if kind == "tweet":
        return _tweet(form)
    if kind == "citizen":
        return _citizen(form)
    if kind == "satellite":
        return _satellite(form, places_with_alerts)
    raise BadInput(f"unknown kind of signal: {kind}")
