/* The Live Demo page. Every tab is one block below. All decisions come from the server (demo_lab.py). */
import { createWorld, STATIONS } from './world.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const urls = $('#demo-script').dataset;
const read = (id) => JSON.parse(document.getElementById(id).textContent);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const KIND = { sim: ['Simulated', ''], real: ['Real code', 'real'], copy: ['Python copy of our Java', 'copy'] };

/** An element with attributes and children. Strings become text, never HTML. */
function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

async function call(action, body) {
  let response;
  try {
    response = await fetch(urls.api.replace('ACTION', action), { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': $('[name=csrfmiddlewaretoken]').value } });
  } catch { throw new Error('The server cannot be reached. Check the connection and try again.'); }
  const data = await response.json().catch(() => ({ error: 'The server gave an answer that the page could not read.' }));
  if (!response.ok) throw new Error(data.error);
  return data;
}

const sign = (level, extra = '') => el('span', { class: `sign ${level || 'none'} ${extra}` }, level || 'No level');
const actions = (list) => el('ul', { class: 'acts' }, ...list.map((text) => el('li', {}, text)));

/* ---- tabs ---- */
const tabs = $$('[role=tab]'); const opened = {};
function open(name, focus) {
  const tab = tabs.find((t) => t.getAttribute('aria-controls') === name) || tabs[0];
  for (const t of tabs) { const on = t === tab; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; document.getElementById(t.getAttribute('aria-controls')).hidden = !on; }
  if (focus) tab.focus(); tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const id = tab.getAttribute('aria-controls'); if (opened[id]) { opened[id](); delete opened[id]; }
}
for (const [i, t] of tabs.entries()) {
  t.addEventListener('click', () => { history.replaceState(null, '', `#${t.getAttribute('aria-controls')}`); open(t.getAttribute('aria-controls')); });
  t.addEventListener('keydown', (e) => { const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (step) open(tabs[(i + step + tabs.length) % tabs.length].getAttribute('aria-controls'), true); });
}

/* ---- pipeline ---- */
const ABOUT = {
  sensor: 'Sensors in the ground send a reading every few seconds. Most readings are normal and go no further.',
  tweet: 'Public posts are fast but noisy, so an AI model must mark one VERIFIED before anything happens.',
  satellite: 'A new pair of photos starts a question: does this place already have alerts?',
  citizen: 'A person describes what happened in a chat. Agents ask for the details that are missing.',
  kafka: 'Messages wait here safely, each kind on its own topic, until something is ready to read them.',
  flink: 'Reads the topics all the time. It finds unusual readings and runs two of the agents.',
  agents: 'Eight small agents, each with one job and only the tools it needs.',
  mcp: 'Starts the photo comparison for an agent. It remembers each pair under a lock, so a repeated request starts nothing.',
  model: 'Compares the photos from before and after, and marks each building by damage.',
  alloc: 'Two Java functions that send the nearest stock first and always report what is missing.',
  bq: 'The big table where alerts, cases and reports are stored.',
  rules: 'Our little language. 13 readable rules turn an event into a level, actions and a reason.',
  web: 'Django pages for the people who respond. The rules run each time a page is loaded.',
};
const wide = () => matchMedia('(min-width: 1101px)').matches;
const world = createWorld($('#world'), { labels: $('#names'), onPick: about,
  inset: () => (wide() ? [386, 20, 16, $('#log').offsetHeight + 34] : [30, 0, 0, 8]) });
if (!world) $('#names').append(el('p', { class: 'hint', style: 'position:absolute;top:60px;right:24px' }, 'This browser cannot draw the 3D map. The steps below still work.'));
let run = { steps: [], at: -1, id: 0, playing: false };

function panel(title, text, kind, file, extra) {
  const badge = kind && el('span', { class: `kind ${KIND[kind][1]}` }, KIND[kind][0]);
  $('#now').replaceChildren(el('h2', {}, title), el('div', { class: 'meta' }, badge), el('p', {}, text), extra || '', el('p', { class: 'file' }, file || ''));
}
function about(name) { run.playing = false; controls(); panel(STATIONS[name].name, ABOUT[name], ['rules', 'web'].includes(name) ? 'real' : name === 'alloc' ? 'copy' : 'sim'); }

function controls() {
  const { steps, at, playing } = run; const last = at >= steps.length - 1; const bad = run.stopped;
  $('#track').replaceChildren(...steps.map((s, i) => el('button', { 'aria-label': `Step ${i + 1}: ${s.title}`, title: s.title, 'aria-current': i === at ? 'step' : null,
    class: i === steps.length - 1 && bad && at >= i ? 'bad' : i < at ? 'done' : '', onclick: () => { run.playing = false; go(i, true); } })),
  steps.length ? el('div', { class: 'ctl' }, last ? null : el('button', { class: 'link', onclick: toggle }, playing ? 'Pause' : 'Continue'), last ? null : el('button', { class: 'link', onclick: () => { run.playing = false; go(at + 1); } }, 'Next step')) : '');
}
function toggle() { run.playing = !run.playing; controls(); if (run.playing) advance(run.id); }

function showStep(step, i) {
  let data = null;
  if (step.data) {
    const pre = el('pre', { hidden: true, tabindex: 0 }, JSON.stringify(step.data, null, 1));
    const button = el('button', { class: 'link', onclick: () => { pre.hidden = !pre.hidden; button.textContent = pre.hidden ? 'Show the data' : 'Hide the data'; run.playing = false; controls(); } }, 'Show the data');
    data = [button, pre];
  }
  panel(`${i + 1}. ${step.title}`, step.text, step.kind, step.file, null);
  if (run.decision && run.decision.actions.length && ['rules', 'web'].includes(step.node)) $('#now').append(actions(run.decision.actions));
  if (data) { $('#now .meta').append(data[0]); $('#now').append(data[1]); }
  const link = i === run.steps.length - 1 && { sensor: ['Open Activity Feed', urls.feed], tweet: ['Open Activity Feed', urls.feed], citizen: ['Open Cases', urls.cases], satellite: ['Open Damage Analysis', urls.damage] }[run.kind];
  if (link && step.node === 'web') $('#now .meta').append(el('a', { class: 'link', href: link[1] }, link[0]));
}
function verdict(decision) {
  $('#verdict').replaceChildren(...[decision ? el('div', { class: 'verdict' }, sign(decision.level)) : []].flat());
}
async function go(i, jump) {
  const id = ++run.id; const { steps } = run; if (i >= steps.length) return;
  const from = run.at >= 0 ? steps[run.at].node : steps[0].node; const step = steps[i]; run.at = i; controls(); showStep(step, i);
  if (world) {
    for (const s of steps.slice(0, i)) world.mark(s.node, 'done');
    if (jump) for (const s of steps.slice(i + 1)) if (s.node !== step.node) world.mark(s.node, 'idle');
    await world.travel(from, step.node, jump ? 0 : 1);
    if (id !== run.id) return;
    world.mark(step.node, run.stopped && i === steps.length - 1 ? 'stopped' : 'active');
  }
  const ruled = steps.findIndex((s) => s.node === 'rules');
  if (ruled >= 0 && i >= ruled) { if (world) world.paint(run.decision.level); if (!$('#verdict').hasChildNodes()) verdict(run.decision); } else verdict(null);
  if (i === steps.length - 1) { run.playing = false; controls(); if (run.finished) run.finished(); } else if (run.playing) advance(id);
}
async function advance(id) {
  const step = run.steps[run.at]; await wait(1500 + step.text.length * 17);
  if (run.playing && id === run.id) go(run.at + 1);
}
async function send(kind, form) {
  $('#send-error').hidden = true;
  const result = await call('signal', { kind, form });
  if (run.finished) { const old = run.finished; run.finished = null; old(); }
  if (world) world.reset(); verdict(null);
  const last = result.steps[result.steps.length - 1];
  run = { steps: result.steps, decision: result.decision, kind, at: -1, id: run.id + 1, playing: true, stopped: last.node !== 'web' };
  if (world) world.start(result.steps[0].node);
  const done = new Promise((finish) => { run.finished = finish; }); go(0); return done;
}
const problem = (error) => { const p = $('#send-error'); p.textContent = error.message; p.hidden = false; };
let story = 0;
for (const form of $$('.send form')) form.addEventListener('submit', (e) => {
  e.preventDefault(); story++; const values = Object.fromEntries(new FormData(form)); send(form.dataset.form, values).catch(problem);
  if (!wide()) $('#stage').scrollIntoView();
});
function choose(kind) { for (const b of $$('[data-kind]')) b.setAttribute('aria-pressed', b.dataset.kind === kind); for (const f of $$('.send form')) f.hidden = f.dataset.form !== kind; }
for (const b of $$('[data-kind]')) b.addEventListener('click', () => choose(b.dataset.kind));
for (const b of $$('[data-fill]')) b.addEventListener('click', () => { b.closest('form').elements[b.dataset.fill].value = b.dataset.value; });
$('#story').addEventListener('click', async () => {
  const mine = ++story; if (!wide()) $('#stage').scrollIntoView();
  try {
    for (const form of $$('.send form')) { choose(form.dataset.form); form.reset(); await send(form.dataset.form, Object.fromEntries(new FormData(form))); if (mine !== story) return; await wait(3200); if (mine !== story) return; }
  } catch (error) { problem(error); }
});
$('#clear').addEventListener('click', async (e) => { try { await call('clear', {}); e.target.textContent = 'Cleared'; await wait(1600); e.target.textContent = 'Clear them'; } catch (error) { problem(error); } });
panel('Send a signal and follow it', 'Each step shows what happens, which file does the work, and whether it is real or simulated. Press a name on the map to learn what it does.');
controls(); if (world) new ResizeObserver(() => world.refit()).observe($('#log'));

/* ---- AI agents: scripted answers, real order of agents ---- */
const says = $('#says'); let script = null;
function working(...names) { for (const w of $$('.who')) { const on = names.includes(w.dataset.agent); if (w.classList.contains('on') && !on) w.classList.add('was'); w.classList.toggle('on', on); } }
function say(agent, text, extra) { says.append(el('div', { class: agent ? 'say1' : 'say1 me' }, agent && el('small', {}, agent), text, extra || '')); says.scrollTop = says.scrollHeight; }
function choices(...list) { $('#choices').replaceChildren(...list.map((text) => el('button', { type: 'button', onclick: () => answer(text) }, text))); says.scrollTop = says.scrollHeight; }
const picture = (name, alt) => el('img', { src: `${urls.images}${name}.svg`, alt });
function* report() {
  const form = { photo: true }; working('manager', 'case', 'info');
  say('info_collector_agent', 'I am sorry this is happening. Where are you?'); choices('Guatemala'); form.place = yield;
  say('info_collector_agent', 'What happened?'); choices('The ceiling fell. One person is unconscious and two are trapped.', 'The street is flooded and cars are stuck.'); form.what = yield;
  say('info_collector_agent', 'How many people are in a critical condition?'); choices('0', '2'); form.critical = yield;
  say('info_collector_agent', 'How many others are injured?'); choices('0', '5'); form.injured = yield;
  say('info_collector_agent', 'Is there a fire?'); choices('Yes', 'No'); form.fire = /^y/i.test(yield) ? 'on' : ''; choices();
  working('manager', 'case', 'summary');
  call('signal', { kind: 'citizen', form }).then((r) => {
    const s = r.steps[1].data.case_summary; say('case_summarizer_agent', `Your case is saved. Summary: ${s}`);
    const missing = Object.entries(r.plan.unmet).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ');
    say('PulseRules, real code', '', el('div', { style: 'display:grid;gap:10px;justify-items:start;padding:6px 0' }, sign(r.decision.level), r.decision.actions.length ? actions(r.decision.actions) : 'No rule asked for help.', missing ? `The plan is still missing ${missing}.` : ''));
    restart();
  }).catch((error) => { say('pulseai_manager_agent', `I could not save that. ${error.message}`); restart(); });
}
function restart() { script = null; choices('Report a disaster', 'Find people in a photo', 'Check building damage'); }
async function answer(text) {
  say(null, text); choices(); await wait(450);
  if (script) { script.next(text); return; }
  if (/photo|people|find/i.test(text) && !/damage|report/i.test(text)) {
    working('manager', 'rescue'); await wait(900); say('rescue_live_detection_agent', 'In the live system I mark the people I can see in your photo. This sample drawing has no people in it, so I report none.', picture('case', 'Sample drawing of a damaged block of flats')); restart();
  } else if (/damage|satellite|building/i.test(text) && !/report/i.test(text)) {
    working('manager', 'satellite', 'damage'); await wait(900); say('damage_detection_agent', 'I compared the two sample photos and marked six buildings.', picture('overlay', 'Six buildings marked by damage level')); await wait(1100);
    working('manager', 'satellite', 'damagesum'); say('damage_summarizer_agent', '2 buildings have no damage, 1 has minor damage, 1 has major damage and 2 are destroyed.'); restart();
  } else if (/report|help|fire|flood|collaps|trapped|disaster/i.test(text)) { script = report(); script.next(); } else { say('pulseai_manager_agent', 'I can register a disaster, find people in a photo, or check building damage. Which one do you need?'); restart(); }
}
$('#say').addEventListener('submit', (e) => { e.preventDefault(); const box = $('input', e.target); if (box.value.trim()) answer(box.value.trim()); box.value = ''; });
opened.agents = () => { working('manager'); say('pulseai_manager_agent', 'Hello. I am the PulseAI assistant. How can I help?'); restart(); };

/* ---- rule lab ---- */
const SENSOR = '{"origin": "SENSOR_ALERT", "reading_value": 548.7, "event_location": "guatemala"}';
const ONE = '# Escalate when the reading is very high\nrule sensor_extreme priority 100:\n    when origin == "SENSOR_ALERT"\n         and reading_value >= 500\n    then escalate("CRITICAL"),\n         notify("responders");\n';
const HIGH = '\nrule sensor_elevated priority 60:\n    when origin == "SENSOR_ALERT"\n         and reading_value >= 200\n         and reading_value < 600\n    then escalate("HIGH"), notify("operators");\n';
const EXAMPLES = {
  one: [ONE, SENSOR], limit: [ONE.replace('500', '600') + HIGH, SENSOR],
  maths: ['# One ambulance for every two casualties\nrule case_mass_casualty priority 90:\n    when injured + trapped >= 5\n    then escalate("CRITICAL"),\n         dispatch("ambulances",\n                  ceil((injured + trapped) / 2));\n', '{"origin": "CITIZEN_CASE", "injured": 7, "trapped": 3}'],
  spelling: [ONE.replace('notify', 'notfy'), SENSOR], grammar: [ONE.replace('>= 500', '>='), SENSOR], all: [read('rules-data'), SENSOR],
};
const source = $('#source');
function numbers(bad) { const n = source.value.split('\n').length; $('#nums').replaceChildren(...Array.from({ length: n }, (_, i) => i + 1).flatMap((i) => [i === bad ? el('b', {}, `${i}`) : `${i}`, '\n'])); $('#nums').scrollTop = source.scrollTop; }
source.addEventListener('input', () => { numbers(); for (const b of $$('[data-example]')) b.setAttribute('aria-pressed', false); }); source.addEventListener('scroll', () => { $('#nums').scrollTop = source.scrollTop; });

/** Draw a condition as a tree. Under each part is what it gives for this event. */
function drawTree(root) {
  const ROW = 84; let next = 0; let depth = 0; const boxes = []; const lines = [];
  const place = (node, d) => {
    depth = Math.max(depth, d); const label = node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label; const leaf = ['Num', 'Str', 'Bool', 'Null'].includes(node.kind);
    const value = leaf ? '' : node.value.length > 20 ? `${node.value.slice(0, 19)}…` : node.value; const w = Math.max(label.length * 9.2, value.length * 8) + 24;
    const kids = node.children.map((c) => place(c, d + 1)); let x;
    if (kids.length) x = (kids[0].x + kids[kids.length - 1].x) / 2; else { x = next + w / 2; next += w + 14; }
    const box = { x, y: d * ROW + 8, w, label, value, yes: value === 'true', leaf }; boxes.push(box); for (const k of kids) lines.push([box, k]); return box;
  };
  place(root, 0); const left = Math.min(...boxes.map((b) => b.x - b.w / 2)) - 6; const right = Math.max(...boxes.map((b) => b.x + b.w / 2)) + 6;
  const NS = 'http://www.w3.org/2000/svg'; const s = (tag, a, text) => { const n = document.createElementNS(NS, tag); for (const k in a) n.setAttribute(k, a[k]); if (text !== undefined) n.textContent = text; return n; };
  const svg = s('svg', { viewBox: `${left} 0 ${right - left} ${depth * ROW + 66}`, width: right - left, role: 'img', 'aria-label': 'Syntax tree with the value of each part' });
  for (const [a, b] of lines) svg.append(s('path', { d: `M${a.x} ${a.y + 48}L${b.x} ${b.y}`, stroke: '#93A39C', 'stroke-width': 2.5 }));
  for (const b of boxes) {
    const fill = b.leaf ? '#FFC72C' : b.yes ? '#006B54' : b.value === 'false' ? '#17231F' : '#E2E8E5'; const ink = b.leaf || fill === '#E2E8E5' ? '#17231F' : '#fff';
    svg.append(s('rect', { x: b.x - b.w / 2, y: b.y, width: b.w, height: 50, rx: 8, fill }), s('text', { x: b.x, y: b.y + (b.value ? 21 : 31), fill: ink }, b.label)); if (b.value) svg.append(s('text', { x: b.x, y: b.y + 40, fill: ink, class: 'v' }, b.value));
  }
  return el('div', { class: 'tree' }, svg);
}
const part = (title, ...content) => el('li', {}, title && el('h3', {}, title), ...content);
function showRules(r) {
  const out = []; const at = { lexer: 0, parser: 1, checker: 2, done: 3 }[r.stage]; numbers(r.at && r.at[0]);
  const problems = () => el('div', { style: 'display:grid;gap:6px' }, ...r.problems.map((p) => el('p', { class: 'error' }, r.at ? `Line ${r.at[0]}, column ${r.at[1]}: ${p}` : p)));
  if (at === 3) out.push(part(null, el('div', { class: 'result' }, sign(r.decision.level || (r.decision.ignored && 'Ignored'), 'big'), el('div', { style: 'display:grid;gap:8px' }, r.decision.actions.length ? actions(r.decision.actions) : 'No actions.', el('p', { class: 'hint' }, r.decision.fired.length ? `Because of ${r.decision.fired.join(', ')}` : 'No rule matched this event.')))));
  else out.push(part(null, el('div', { class: 'result' }, sign(null, 'big'), el('p', {}, 'The rules did not run, because a mistake was found first.'))));
  out.push(part('1. Text becomes words (lexer)', el('div', { class: 'tokens', tabindex: 0 }, ...r.tokens.map((t) => el('span', { class: t.kind }, t.text))), at === 0 ? problems() : ''));
  if (at >= 1) {
    const holder = el('div', {}); const li = part('2. Words become a tree (parser)');
    if (at === 1) li.append(problems()); else if (at === 2) li.append(el('p', {}, 'The grammar is fine, so there is a tree.'));
    else {
      const first = Math.max(0, r.rules.findIndex((x) => x.fired)); const show = (i) => holder.replaceChildren(drawTree(r.rules[i].tree));
      if (r.rules.length > 1) li.append(el('select', { 'aria-label': 'Rule to draw', onchange: (e) => show(e.target.value) }, ...r.rules.map((x, i) => el('option', { value: i, selected: i === first }, `${x.name}, priority ${x.priority}${x.fired ? ', matched' : ''}`))));
      show(first); li.append(holder, el('p', { class: 'hint' }, 'The top line of each box is the code. The line under it is its value for this event.'));
    }
    out.push(li);
  }
  if (at >= 2) {
    out.push(part('3. ANTLR checks our parser', el('p', {}, r.antlr === true ? 'The parser that ANTLR generated built exactly the same tree.' : r.antlr === false ? 'The two parsers disagree. That is a bug worth reporting.' : 'The ANTLR parser is not generated on this server. Run python antlr/generate.py in PulseRules.')));
    out.push(part('4. The checker looks for mistakes', at === 2 ? problems() : el('p', {}, 'No problems, so the rules may run.')));
  }
  $('#stages').replaceChildren(...out);
}
async function runRules() { const b = $('#run-rules'); b.disabled = true; try { showRules(await call('rules', { rules: source.value, event: $('#event').value })); } catch (error) { $('#stages').replaceChildren(part(null, el('p', { class: 'error' }, error.message))); } b.disabled = false; }
function example(name) { [source.value, $('#event').value] = EXAMPLES[name]; source.scrollTop = 0; numbers(); for (const b of $$('[data-example]')) b.setAttribute('aria-pressed', b.dataset.example === name); return runRules(); }
for (const b of $$('[data-example]')) b.addEventListener('click', () => example(b.dataset.example));
$('#run-rules').addEventListener('click', runRules); opened.rules = () => example('one');

/* ---- allocation ---- */
const typeOf = read('resource-data'); const need = { ambulances: 4, fire_trucks: 1, doctors: 4, nurses: 2, beds: 3 };
const stock = read('stock-data').map((row) => ({ ...row })); const nice = (name) => { const s = name.replace('_', ' '); return s[0].toUpperCase() + s.slice(1); };
let asked = 0; let timer = 0;
function replan() { clearTimeout(timer); timer = setTimeout(async () => { const mine = ++asked; try { const p = await call('plan', { need, stock }); if (mine === asked) showPlan(p); } catch (error) { if (mine === asked) $('#plan-sum').replaceChildren(el('p', { class: 'error' }, error.message)); } }, 140); }
function drawLanes() {
  $('#lanes').replaceChildren(...Object.keys(need).map((name) => {
    const input = el('input', { type: 'number', min: 0, max: 99, value: need[name], 'aria-label': `${nice(name)} needed`, oninput: (e) => { need[name] = e.target.value; replan(); } });
    const bump = (by) => () => { need[name] = Math.min(99, Math.max(0, (Number(need[name]) || 0) + by)); input.value = need[name]; replan(); };
    const far = Math.max(6000, ...stock.map((r) => Number(r.distance_m) || 0)) * 1.08;
    return el('div', { class: 'lane', 'data-lane': name }, el('div', { class: 'need' }, el('h3', {}, nice(name)), el('div', { class: 'stepper' }, el('button', { type: 'button', 'aria-label': `Fewer ${nice(name)}`, onclick: bump(-1) }, '−'), input, el('button', { type: 'button', 'aria-label': `More ${nice(name)}`, onclick: bump(1) }, '+'))),
      el('div', { class: 'way' }, ...stock.filter((r) => r.type === typeOf[name]).map((r) => { const n = Math.min(14, Math.max(0, Number(r.available) || 0)); return el('div', { class: 'stop', 'data-place': r.place, style: `left:${(Number(r.distance_m) || 0) / far * 100}%` }, el('div', { class: 'units' }, ...Array.from({ length: n }, () => el('i'))), el('b', {}, r.place), el('span', {}, `${((Number(r.distance_m) || 0) / 1000).toFixed(1)} km`)); })),
      el('p', { class: 'tally' }));
  }));
}
function showPlan(p) {
  for (const lane of $$('[data-lane]')) {
    const name = lane.dataset.lane; const missing = p.unmet[name] || 0; const wanted = p.needed[name];
    for (const stop of $$('.stop', lane)) { const row = p.allocations.find((a) => a.resource === name && a.place === stop.dataset.place); $$('i', stop).forEach((unit, i) => unit.classList.toggle('sent', i < (row ? row.allocated : 0))); }
    $('.tally', lane).replaceChildren(`${wanted - missing} sent`, el('br'), missing ? el('span', { class: 'miss' }, `${missing} missing`) : el('span', { class: 'ok' }, 'none missing'));
  }
  const total = Object.values(p.unmet).reduce((a, b) => a + b, 0);
  $('#plan-sum').replaceChildren(p.decision && p.decision.level ? sign(p.decision.level) : '', el('p', {}, total ? `${total} still missing. The rule allocation_shortfall says: ${p.decision ? p.decision.actions.join(', ').toLowerCase() : 'ask for help'}. That rule is tested, but the live website does not use it yet.` : 'Everything that is needed can be sent.'));
}
opened.allocation = () => {
  drawLanes(); replan();
  const field = (row, key, label) => el('input', { type: 'number', min: 0, value: row[key], 'aria-label': `${label} ${row.place}, ${row.type}`, style: 'max-width:130px', oninput: (e) => { row[key] = e.target.value; drawLanes(); replan(); } });
  $('#stock').replaceChildren(el('thead', {}, el('tr', {}, ...['Place', 'Type', 'Available', 'Distance (m)'].map((t) => el('th', {}, t)))), el('tbody', {}, ...stock.map((r) => el('tr', {}, el('td', {}, r.place), el('td', {}, r.type), el('td', {}, field(r, 'available', 'Available at')), el('td', {}, field(r, 'distance_m', 'Distance to'))))));
};

/* ---- workers ---- */
const COLOR = { CRITICAL: '#D7263D', HIGH: '#EE7B1A', MEDIUM: '#FFC72C', LOW: '#2F6DB5', NONE: '#7D918A', failed: '#fff' }; let drawing = 0;
function mosaic(cells, done) {
  const c = $('#mosaic'); const ratio = Math.min(devicePixelRatio || 1, 2); const w = c.clientWidth; const h = 300; c.style.height = `${h}px`; c.width = w * ratio; c.height = h * ratio;
  const g = c.getContext('2d'); g.scale(ratio, ratio); const size = Math.max(4, Math.floor(Math.sqrt((w - 24) * (h - 24) / cells.length))); let s = size; while (Math.ceil(cells.length / Math.floor((w - 24) / s)) * s > h - 24 && s > 3) s--;
  const across = Math.floor((w - 24) / s); const x0 = (w - across * s) / 2; const mine = ++drawing; const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const paint = (upto) => { g.fillStyle = '#17231F'; g.fillRect(0, 0, w, h); cells.forEach((level, i) => { g.fillStyle = i < upto ? COLOR[level] : '#2C3B36'; g.fillRect(x0 + (i % across) * s, 12 + Math.floor(i / across) * s, s - Math.max(1, s * 0.14), s - Math.max(1, s * 0.14)); }); };
  if (still || !done) { paint(done ? cells.length : 0); if (done) done(); return; }
  const begin = performance.now(); const tick = (now) => { if (mine !== drawing) return; const k = Math.min(1, (now - begin) / 1400); paint(k * cells.length); if (k < 1) requestAnimationFrame(tick); else done(); }; requestAnimationFrame(tick);
}
$('#run-workers').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.target; const b = $('button', f); const box = $('#worker-result'); b.disabled = true;
  try {
    const r = await call('workers', { workers: f.workers.value, events: f.events.value, broken: f.broken.checked }); const cells = Array.from({ length: Number(f.events.value) }, (_, i) => r.pattern[i % r.pattern.length]); for (let i = 0; i < r.failed; i++) cells.push('failed'); box.replaceChildren();
    mosaic(cells, () => box.replaceChildren(el('div', { class: 'totals' }, ...['CRITICAL', 'HIGH', 'MEDIUM', 'NONE'].filter((l) => r.levels[l]).map((l) => el('div', { style: `--c:${COLOR[l]}` }, el('strong', {}, `${r.levels[l]}`), l === 'NONE' ? 'No level' : l)), el('div', { style: '--c:#17231F' }, el('strong', {}, `${r.failed}`), 'Failed safely')),
      el('p', { class: r.same ? 'proof' : 'error' }, r.same ? `${r.workers} ${r.workers === 1 ? 'worker' : 'workers'} and a one by one count give the same totals. It took ${r.milliseconds} ms.` : 'The totals differ. An update was lost.'),
      el('p', { class: 'hint' }, 'The totals are from the real threads. The squares are drawn afterwards, in the order the events entered the queue.')));
  } catch (error) { box.replaceChildren(el('p', { class: 'error' }, error.message)); }
  b.disabled = false;
});
opened.workers = () => mosaic(Array(1000).fill('NONE'));

/* ---- course map ---- */
const COURSE = [['UML and specifications', 'Diagrams of each flow, and a contract for each main function', '', 'docs/uml/README.md'], ['Test-first and partitions', 'One test for each kind of input, and for the edges', '', 'docs/rubrics/03-testing-partitions.md'],
  ['Debugging', 'Each bug was first repeated by a failing test, then fixed', '', 'docs/debugging/R06-four-bugs.md'], ['Immutability', 'Rules and decisions never change after they are made', 'rules', 'PulseRules/pulserules/nodes.py'], ['Recursion', 'The parser and evaluator follow the tree, one branch at a time', 'rules', 'PulseRules/pulserules/evaluator.py'],
  ['Abstract data types', 'A plan checks itself: sent + missing = needed', 'allocation', 'CitizenCaseAnalysis/UDF_Utility/pulseaiudf/AllocationPlan.java'], ['Grammar and ANTLR', 'A grammar file that a tool turns into a second parser', 'rules', 'PulseRules/antlr/PulseRules.g4'], ['Syntax tree and visitor', 'A visitor turns the ANTLR parse tree into our tree', 'rules', 'PulseRules/antlr/ast_builder.py'],
  ['Little language', 'The response policy is readable rules, not Python', 'rules', 'PulseRules/rules/pulse.rules'], ['Concurrency', 'One queue, one locked scoreboard, many threads', 'workers', 'PulseRules/pulserules/worker.py'], ['Agents', 'A manager agent passes work to specialised agents', 'agents', 'ADK_Agent/pulseai_agent/agent.py']];
const NAMES = { rules: 'Rule lab', allocation: 'Allocation', workers: 'Workers', agents: 'AI agents' };
$('#course-table').append(el('thead', {}, el('tr', {}, ...['Concept', 'What we did', 'See it here', 'Code'].map((t) => el('th', {}, t)))), el('tbody', {}, ...COURSE.map(([name, what, tab, file]) => el('tr', {}, el('td', {}, name), el('td', {}, what), el('td', {}, tab ? el('button', { class: 'link', onclick: () => { open(tab, true); scrollTo(0, 0); } }, NAMES[tab]) : 'In the code'), el('td', {}, el('a', { href: `https://github.com/mrcarnot/PulseAi/blob/master/${file}`, target: '_blank', rel: 'noopener' }, file.split('/').pop()))))));

addEventListener('hashchange', () => open(location.hash.slice(1))); if (location.hash) open(location.hash.slice(1));
window.pulseDemo = { send, go, get run() { return run; } };
