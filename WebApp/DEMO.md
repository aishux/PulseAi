# Local demo

Runs the website on your own computer with sample data. No Google account or cloud service is needed.

**Windows:** double-click `WebApp/start-demo.bat`. The first run installs the libraries, so it needs internet.

**Other systems**, from `WebApp/PulseAI/`:

```
pip install -r requirements.txt
python run_demo.py
```

The browser opens the Live demo page. Press **Play the whole story**, or send your own signal.

| Tab | What runs |
|---|---|
| Pipeline | A signal moves through a 3D map of the system. Its level comes from the real rules |
| AI agents | A scripted chat that uses the real order of the agents |
| Rule lab | The real lexer, parser, checker and evaluator, compared with the ANTLR parser |
| Allocation | A Python copy of `Allocator.java` |
| Workers | The real threads of `pulserules/worker.py` |
| Course map | Where each course concept is in the code |

For the ANTLR comparison, run `pip install -r PulseRules/antlr/requirements.txt` and
`python PulseRules/antlr/generate.py` once. Without it the page says that the parser is not generated.

What you send also appears in Activity Feed and Cases, only in your own browser session.
Before a presentation, run `python run_demo.py --check`: it loads every page once and reports.

| Real | Sample |
|---|---|
| The Django site, `triage.py`, PulseRules and `pulse.rules` | The alerts and cases |
| Every triage level and action, computed on each page load | The analysis and damage reports, and the drawings |

- To show that rules are data: in `PulseRules/rules/pulse.rules`, change both `500`s (in `sensor_extreme` and
  `sensor_elevated`) to `600` and restart the demo. The first alert goes from CRITICAL to HIGH. Change them back after.
- The AI chat is switched off, because it needs the cloud agents.
- The pages load nothing from the internet, so the demo also works without a connection.
- The browser needs WebGL for the 3D map. Without it the steps still work as text.

## Public copy: https://pulseai-demo.vercel.app

Run `python PulseRules/antlr/generate.py` first, so the copy can compare both parsers. Then
`python WebApp/build_demo_site.py` (inside `.venv`) collects only the files the demo needs in `WebApp/tmp/demo-site`.
Run `vercel deploy --prod` from there. `settings_hosted.py` makes it safe for the internet: no debug pages, no sign up,
no admin pages, and a secret key that comes from the host (`DJANGO_SECRET_KEY`).
