"""Demo mode: sample rows in place of BigQuery. Everything after the query is the real code.

The rows have the shape the Flink jobs and agents write, so views.py, triage.py and PulseRules run
unchanged. The triage levels on the pages are computed by the rules, not stored here. The analysis
and damage reports are sample text: in the live system AI agents write them.
"""

from __future__ import annotations

import json
import time
from contextvars import ContextVar
from typing import Any

from django.conf import settings
from django.contrib import messages
from django.http import Http404, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.views.decorators.http import require_POST

from . import demo_lab

_HOUR_MS = 3_600_000
_IMAGES = "/static/pulseaiapp/demo/"
_SAMPLE = "> Sample report for the demo. In the live system an AI agent writes this.\n\n"

# (hours ago, origin, payload), newest first
_ALERTS: list[tuple[int, str, dict[str, Any]]] = [
    (1, "SENSOR_ALERT", {"reading_value": 548.7, "event_location": "guatemala"}),
    (2, "TWEET_INC_ALERT", {
        "ai_analysis": "VERIFIED apartment facade collapsed, people trapped inside the lobby",
        "tweet_content": "Part of the Westview Apartment facade has collapsed onto the sidewalk and people are "
                         "trapped in the lobby. Need a rescue crew now."}),
    (5, "TWEET_INC_ALERT", {
        "ai_analysis": "VERIFIED fire at central market, several people injured",
        "tweet_content": "Smoke everywhere at the central market, the fire is spreading and people are injured."}),
    (9, "SENSOR_ALERT", {"reading_value": 260.2, "event_location": None}),
    (26, "TWEET_INC_ALERT", {
        "ai_analysis": "VERIFIED river flooding residential streets",
        "tweet_content": "Streets near the river are submerged and the water level is still rising."}),
    (30, "SENSOR_ALERT", {"reading_value": 310.0, "event_location": "antigua"}),
]

_CASES: list[dict[str, Any]] = [
    {"case_id": "case-demo-001", "case_image_uri": _IMAGES + "case.svg",
     "case_summary": "Guatemala City: ceiling fell in an apartment. One person is unconscious and two are trapped. "
                     "No fire."},
    {"case_id": "case-demo-002", "case_image_uri": _IMAGES + "flood.svg",
     "case_summary": "Antigua: street is flooded and cars are stuck. Nobody is hurt."},
    {"case_id": "case-demo-003", "case_image_uri": None,
     "case_summary": "Mixco: power cut in the whole street since the morning."},
]

_ANALYSES = {
    "case-demo-001": _SAMPLE + """## Situation
Building collapse in Guatemala City. 1 person unconscious, 2 trapped, no fire.

## Ground Intelligence
- Tweet alert: "VERIFIED apartment facade collapsed, people trapped inside the lobby"
- Sensor reading (Disaster Severity Index): 548.7

## Allocation (nearest first)
| Resource | Needed | Sent | From | Distance | Still missing |
|---|---|---|---|---|---|
| Ambulances | 3 | 2 | Station A | 1.2 km | |
| | | 1 | Station B | 4.0 km | 0 |
| Doctors | 2 | 1 | Clinic C | 2.1 km | 1 |
""",
}

_DAMAGE: list[dict[str, Any]] = [
    {"pre_image_uri": _IMAGES + "before.svg", "post_image_uri": _IMAGES + "after.svg",
     "overlay_image_uri": _IMAGES + "overlay.svg",
     "summary": _SAMPLE + """## Damage summary
| Level | Buildings | Colour |
|---|---|---|
| No damage | 2 | Green |
| Minor damage | 1 | Blue |
| Major damage | 1 | Orange |
| Destroyed | 2 | Red |
"""},
]


MAX_SIGNALS = 6  # signals are kept in a cookie on the public site, which holds about 4 KB
_signals: ContextVar[tuple[dict[str, Any], ...]] = ContextVar("demo_signals", default=())  # of the current request


def _sent_alerts() -> list[dict[str, Any]]:
    """The alerts this visitor sent from the Live Demo page, newest first."""
    return [{"alert_origin": s["kind"], "alert_info_json": json.dumps(s["info"]), "summed_ts": s["at"]}
            for s in reversed(_signals.get()) if s["kind"] != "CASE"]


def _sent_cases() -> list[dict[str, Any]]:
    """The cases this visitor sent, newest first. They have no written report: that needs the cloud agents."""
    sent = [s for s in _signals.get() if s["kind"] == "CASE"]
    return [{"case_id": f"your-case-{number}", "case_summary": s["info"]["case_summary"],
             "case_image_uri": _IMAGES + "case.svg" if s["info"]["photo"] else None}
            for number, s in reversed(list(enumerate(sent, 1)))]


class _Job:
    """Stands in for a BigQuery query job."""

    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = rows

    def result(self) -> list[dict[str, Any]]:
        return self._rows


class DemoClient:
    """Stands in for bigquery.Client. Answers only the queries that views.py makes."""

    def query(self, sql: str, job_config: Any = None) -> _Job:
        """Effects: returns fresh rows for the table named in `sql`. Raises ValueError for any other table."""
        if "emergency_triggers" in sql:
            now = int(time.time() * 1000)
            return _Job(_sent_alerts() + [
                {"alert_origin": origin, "alert_info_json": json.dumps(info), "summed_ts": now - hours * _HOUR_MS}
                for hours, origin, info in _ALERTS
            ])
        if "citizen_raised_cases" in sql:
            return _Job(_sent_cases() + [dict(case) for case in _CASES])
        if "final_case_analysis_data" in sql:
            analysis = _ANALYSES.get(job_config.query_parameters[0].value)
            return _Job([{"case_analysis": analysis}] if analysis else [])
        if "damage_anlaysis" in sql:  # spelled like the real table
            return _Job([dict(row) for row in _DAMAGE])
        raise ValueError(f"the demo has no data for this query: {sql.strip()}")


# A public demo must not collect visitors' names, emails or passwords.
_CLOSED_WHEN_PUBLIC = ("/signup", "/admin")


class DemoMiddleware:
    """Adds the visitor's own signals to the sample data, and closes the chat, which needs the cloud agents."""

    def __init__(self, get_response: Any) -> None:
        self.get_response = get_response

    def __call__(self, request: Any) -> Any:
        if request.path == reverse("chat") and request.user.is_authenticated:
            messages.warning(request, "The AI chat needs the cloud agents, so it is switched off in this demo.")
            return HttpResponseRedirect(reverse("mainpage"))
        if getattr(settings, "DEMO_HOSTED", False) and request.path.startswith(_CLOSED_WHEN_PUBLIC):
            messages.warning(request, "This is a public demo: use the demo account shown below.")
            return HttpResponseRedirect(reverse("login"))
        token = _signals.set(tuple(request.session.get("signals", ())))
        try:
            return self.get_response(request)
        finally:
            _signals.reset(token)


def template_context(request: Any) -> dict[str, bool]:
    """Lets base.html label every page as a demo. Added only by settings_demo.py."""
    return {"demo_mode": True}


# ---- the Live Demo page ------------------------------------------------------------------------------------------


def _need_demo_mode() -> None:
    if not getattr(settings, "DEMO_MODE", False):
        raise Http404("The live demo runs only in demo mode.")


def live_demo(request: Any) -> Any:
    _need_demo_mode()
    return render(request, "demo.html", {
        "stock": demo_lab.STOCK, "resources": demo_lab.TYPE_FOR_RESOURCE,
        "rules_text": _rules_text(), "sent": len(request.session.get("signals", ()))})


def _rules_text() -> str:
    root = demo_lab.find_rules_dir()
    return (root / "rules" / "pulse.rules").read_text(encoding="utf-8") if root else ""


def _signal(request: Any, body: dict[str, Any]) -> dict[str, Any]:
    places = {str(info.get("event_location") or "").lower() for _, origin, info in _ALERTS if origin == "SENSOR_ALERT"}
    places |= {str(s["info"].get("event_location") or "").lower() for s in _signals.get()}
    result = demo_lab.send_signal(str(body.get("kind")), body.get("form") or {}, frozenset(places - {""}))
    signal = result.pop("signal")
    if signal:
        kept = [*request.session.get("signals", ()), {**signal, "at": int(time.time() * 1000)}]
        request.session["signals"] = kept[-MAX_SIGNALS:]
    return result


def _clear(request: Any, body: dict[str, Any]) -> dict[str, Any]:
    request.session["signals"] = []
    return {}


_ACTIONS = {
    "signal": _signal,
    "clear": _clear,
    "rules": lambda request, body: demo_lab.run_rules(str(body.get("rules", "")), str(body.get("event", ""))),
    "plan": lambda request, body: demo_lab.plan(body.get("need") or {}, body.get("stock") or demo_lab.STOCK),
    "workers": lambda request, body: demo_lab.run_workers(
        body.get("workers"), body.get("events"), bool(body.get("broken"))),
}


@require_POST
def demo_api(request: Any, action: str) -> JsonResponse:
    """One JSON endpoint per button of the Live Demo page. Unusable input gives 400 and a readable message."""
    _need_demo_mode()
    if action not in _ACTIONS:
        raise Http404(action)
    try:
        body = json.loads(request.body)
        if not isinstance(body, dict):
            raise demo_lab.BadInput("The request must be a JSON object.")
        return JsonResponse(_ACTIONS[action](request, body))
    except (ValueError, AttributeError, TypeError, RecursionError) as exc:  # BadInput is a ValueError
        message = str(exc) if isinstance(exc, demo_lab.BadInput) else "The demo could not read that input."
        return JsonResponse({"error": message}, status=400)
