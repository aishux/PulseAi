/* The 3D model of PulseAI: thirteen stations joined by roads, on ground drawn as map contours.
   createWorld() returns the few actions the pages need; the pages never touch three.js themselves. */
import * as T from './vendor/three.module.min.js';

const C = { green: 0x006b54, mint: 0x1f9e7e, yellow: 0xffc72c, red: 0xd7263d, orange: 0xee7b1a, blue: 0x2f6db5,
  ink: 0x17231f, grey: 0xb4bfba, pale: 0xdde4e1, white: 0xffffff };
const THEMES = {
  light: { ground: 0xeaf0ec, line: 0x9fb8ad, road: 0xffffff, dash: 0xb4bfba, pad: 0xd3dcd8, ours: C.green, ink: C.ink, shadow: 0.2 },
  green: { ground: 0x006b54, line: 0x2c8a72, road: 0x1d7d66, dash: 0xbfe0d6, pad: 0x0a5a48, ours: 0x0b3d33, ink: 0x0f2621, shadow: 0.32 },
};

/* where each station stands, and what it is called on the map */
export const STATIONS = {
  sensor: { at: [-18, -8], name: 'Sensor', sub: 'ground readings' },
  tweet: { at: [-18, -3], name: 'Tweet', sub: 'public posts' },
  satellite: { at: [-18, 2.4], name: 'Satellite', sub: 'photo pairs' },
  citizen: { at: [-18, 8], name: 'Citizen', sub: 'calls for help' },
  kafka: { at: [-10.5, 0], name: 'Kafka', sub: 'keeps messages in line' },
  flink: { at: [-3, 0], name: 'Flink', sub: 'watches the stream' },
  agents: { at: [-3, 8], name: 'AI agents', sub: 'Gemini and ADK' },
  mcp: { at: [-3, -8], name: 'Trigger server', sub: 'starts each job once', ours: true },
  model: { at: [4.5, -8], name: 'Image model', sub: 'compares photos' },
  alloc: { at: [4.5, 8], name: 'Allocation', sub: 'nearest help first', ours: true },
  bq: { at: [4.5, 0], name: 'BigQuery', sub: 'the database' },
  rules: { at: [11.5, 6], name: 'PulseRules', sub: '13 rules decide', ours: true },
  web: { at: [16.5, 0], name: 'Website', sub: 'what responders see', ours: true },
};
const ROADS = [['sensor', 'kafka'], ['tweet', 'kafka'], ['satellite', 'kafka'], ['citizen', 'agents'], ['kafka', 'agents'],
  ['kafka', 'flink'], ['flink', 'agents'], ['flink', 'mcp'], ['mcp', 'model'], ['model', 'bq'], ['agents', 'alloc'],
  ['alloc', 'bq'], ['flink', 'bq'], ['bq', 'rules'], ['rules', 'web'], ['bq', 'web']];

const V = (x, y, z) => new T.Vector3(x, y, z);
const ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);

/* where a name sits, so that it does not cover the building behind or in front of it */
const SIDE = { sensor: 'left', tweet: 'left', satellite: 'left', citizen: 'left', mcp: 'above', model: 'above', web: 'above' };

/** The shortest list of stations from a to b along the roads. */
export function route(a, b) {
  const seen = new Set([a]);
  const queue = [[a]];
  while (queue.length) {
    const path = queue.shift();
    const last = path[path.length - 1];
    if (last === b) return path;
    for (const road of ROADS) {
      const next = road[0] === last ? road[1] : road[1] === last ? road[0] : null;
      if (next && !seen.has(next)) { seen.add(next); queue.push([...path, next]); }
    }
  }
  return [a, b];
}

/* ground: contour lines of a smooth height field, bent by a wave that runs out from a station */
const GROUND = {
  vertex: 'varying vec2 p; void main(){ p = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragment: `varying vec2 p; uniform vec3 ground, ink; uniform vec2 origin; uniform float wave, seed;
    float h(vec2 i){ return fract(sin(dot(i, vec2(127.1, 311.7)) + seed) * 43758.5453); }
    float noise(vec2 q){ vec2 i = floor(q), f = fract(q); f = f*f*f*(f*(f*6.0-15.0)+10.0);
      return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
    void main(){
      float d = distance(p, origin), ring = exp(-pow((d - wave) * 0.34, 2.0)) * smoothstep(70.0, 6.0, wave);
      float height = noise(p * 0.045) * 9.0 + noise(p * 0.11 + 7.0) * 2.4 + ring * 1.7 * sin((d - wave) * 1.5);
      float w = fwidth(height), minor = abs(fract(height * 1.5) - 0.5) / max(w * 1.5, 1e-4);
      float major = abs(fract(height * 0.3) - 0.5) / max(w * 0.3, 1e-4);
      float line = max((1.0 - smoothstep(0.5, 1.5, minor)) * 0.5, 1.0 - smoothstep(0.8, 1.9, major));
      line *= smoothstep(1.0, 0.25, w) * smoothstep(95.0, 32.0, length(p));
      gl_FragColor = vec4(mix(ground, ink, line * 0.75 + ring * line * 0.25), 1.0);
      #include <colorspace_fragment>
    }`,
};

const shapes = new Map();
function slabShape(w, h, d, r) {
  const key = [w, h, d, r].join();
  if (shapes.has(key)) return shapes.get(key);
  const s = new T.Shape(); const x = w / 2; const z = d / 2; const q = Math.min(r, x - 0.01, z - 0.01);
  s.moveTo(-x + q, -z); s.lineTo(x - q, -z); s.quadraticCurveTo(x, -z, x, -z + q); s.lineTo(x, z - q);
  s.quadraticCurveTo(x, z, x - q, z); s.lineTo(-x + q, z); s.quadraticCurveTo(-x, z, -x, z - q);
  s.lineTo(-x, -z + q); s.quadraticCurveTo(-x, -z, -x + q, -z);
  const g = new T.ExtrudeGeometry(s, { depth: h - 0.08, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); g.translate(0, 0.04, 0); shapes.set(key, g);
  return g;
}

/**
 * Requires: canvas is in the page and has a size set by CSS.
 * Options: theme "light" or "green"; view = camera direction; labels = element for the station names;
 * inset() = [left, top, right, bottom] pixels covered by panels; onPick(station) when a name is pressed;
 * model false draws only the ground.
 * Returns null if the browser cannot draw 3D, so the page must also work without it.
 */
export function createWorld(canvas, options = {}) {
  const { theme = 'light', view = [-9, 20, 25], labels = null, inset = () => [0, 0, 0, 0], onPick = null, model = true, traffic = 6 } = options;
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas, antialias: true }); } catch { return null; }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const look = THEMES[theme];
  const scene = new T.Scene(); scene.background = new T.Color(look.ground);
  const camera = new T.PerspectiveCamera(25, 1, 1, 600);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  scene.add(new T.HemisphereLight(0xffffff, 0xc9d6d0, 2));
  const sun = new T.DirectionalLight(0xffffff, 2.3); sun.position.set(-15, 32, 16); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 27, bottom: -27, near: 1, far: 90 }); scene.add(sun);

  const uniforms = { ground: { value: new T.Color(look.ground) }, ink: { value: new T.Color(look.line) },
    origin: { value: new T.Vector2(0, 0) }, wave: { value: 200 }, seed: { value: 2.3 } };
  const ground = new T.Mesh(new T.PlaneGeometry(400, 400), new T.ShaderMaterial({ uniforms, vertexShader: GROUND.vertex, fragmentShader: GROUND.fragment }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03; scene.add(ground);
  const shade = new T.Mesh(new T.PlaneGeometry(400, 400), new T.ShadowMaterial({ opacity: look.shadow }));
  shade.rotation.x = -Math.PI / 2; shade.receiveShadow = true; scene.add(shade);

  const mat = (color) => new T.MeshStandardMaterial({ color, roughness: 0.62 });
  const M = { grey: mat(C.grey), ours: mat(look.ours), ink: mat(look.ink), yellow: mat(C.yellow), white: mat(C.white),
    blue: mat(C.blue), orange: mat(C.orange), mint: mat(C.mint), road: mat(look.road), dash: mat(look.dash) };
  const mesh = (g, m, cast = true) => { const o = new T.Mesh(g, m); o.castShadow = cast; o.receiveShadow = true; return o; };
  const slab = (w, h, d, m, r = 0.25) => mesh(slabShape(w, h, d, r), m);
  const stations = {}; let spinner = null;

  function build() {
    for (const [a, b] of ROADS) {
      const [ax, az] = STATIONS[a].at; const [bx, bz] = STATIONS[b].at;
      const dx = bx - ax; const dz = bz - az; const long = Math.hypot(dx, dz);
      const g = new T.Group(); g.position.set((ax + bx) / 2, 0, (az + bz) / 2); g.rotation.y = -Math.atan2(dz, dx);
      const s = mesh(new T.BoxGeometry(long, 0.06, 1.25), M.road, false); s.position.y = 0.03; g.add(s);
      for (let i = 0.5; i < long / 1.1; i++) { const q = mesh(new T.BoxGeometry(0.5, 0.02, 0.08), M.dash, false); q.position.set(-long / 2 + i * 1.1, 0.075, 0); g.add(q); }
      scene.add(g);
    }
    for (const [name, info] of Object.entries(STATIONS)) {
      const g = new T.Group(); g.position.set(info.at[0], 0, info.at[1]); scene.add(g);
      const pad = slab(4.5, 0.3, 4.1, mat(look.pad), 0.7); g.add(pad);
      const put = (o, x, y, z) => { o.position.set(x, y + 0.3, z); g.add(o); return o; };
      const body = info.ours ? M.ours : M.grey;
      if (name === 'sensor') { put(mesh(new T.CylinderGeometry(0.13, 0.13, 2.2, 10), M.ink), 0, 1.1, 0); put(mesh(new T.SphereGeometry(0.72, 24, 16), M.blue), 0, 2.4, 0); }
      if (name === 'tweet') { const p = slab(2.3, 0.4, 1.6, M.mint, 0.5); p.rotation.x = Math.PI / 2; put(p, 0, 1.7, 0); put(slab(1, 0.6, 0.6, M.ink, 0.1), 0, 0, -0.1); }
      if (name === 'citizen') { put(mesh(new T.CapsuleGeometry(0.62, 0.9, 6, 16), M.yellow), 0, 1.1, 0); put(mesh(new T.SphereGeometry(0.52, 24, 16), M.yellow), 0, 2.55, 0); }
      if (name === 'satellite') {
        put(mesh(new T.CylinderGeometry(0.07, 0.07, 1.6, 8), M.ink), 0, 0.8, 0); put(slab(0.95, 0.95, 0.95, M.ink, 0.15), 0, 1.6, 0);
        for (const s of [-1, 1]) put(slab(1.3, 0.1, 0.9, M.orange, 0.08), s * 1.25, 2, 0);
      }
      if (name === 'kafka') for (let i = 0; i < 4; i++) put(slab(3.1, 0.46, 2.9, body, 0.9), 0, i * 0.56, 0);
      if (name === 'flink') { put(slab(3.4, 1.5, 3.1, body, 0.5), 0, 0, 0); spinner = put(slab(2.3, 0.4, 0.6, M.ink, 0.2), 0, 1.5, 0); }
      if (name === 'bq') for (let i = 0; i < 3; i++) put(mesh(new T.CylinderGeometry(1.6, 1.6, 0.74, 32), body), 0, 0.37 + i * 0.84, 0);
      if (name === 'agents') for (let i = 0; i < 8; i++) put(slab(0.8, i ? 0.9 : 1.8, 0.8, body, 0.28), (i % 4 - 1.5) * 0.98, 0, i < 4 ? -0.6 : 0.6);
      if (name === 'mcp') { put(slab(2.9, 0.75, 2.6, body), 0, 0, 0); put(slab(1.1, 1.3, 1.1, M.yellow, 0.2), 0, 0.78, 0); }
      if (name === 'model') { put(slab(3, 0.4, 2.7, body), 0, 0, 0); for (const s of [-1, 1]) { const p = slab(1.25, 0.14, 1.7, s < 0 ? M.white : M.orange, 0.08); p.rotation.x = 0.9; put(p, s * 0.75, 1.2, 0); } }
      if (name === 'alloc') for (let i = 0; i < 5; i++) put(slab(0.68, 0.6 + i * 0.42, 2.3, body, 0.16), (i - 2) * 0.76, 0, 0);
      if (name === 'rules') for (let i = 0; i < 13; i++) put(slab(0.23, 2.1 - (i % 3) * 0.32, 2.4, i ? body : M.yellow, 0.08), (i - 6) * 0.29, 0, 0);
      if (name === 'web') { put(slab(3.3, 0.3, 2.8, body), 0, 0, 0.1); put(slab(3.2, 2.2, 0.26, M.ink, 0.1), 0, 0.3, -0.6); put(mesh(new T.BoxGeometry(2.8, 1.75, 0.05), M.white, false), 0, 1.42, -0.42); }
      stations[name] = { group: g, pad, color: new T.Color(look.pad), jump: 0 };
    }
  }
  if (model) build();

  const parcel = slab(1.15, 1.15, 1.15, mat(C.yellow), 0.2); parcel.visible = false; scene.add(parcel);
  const dots = new T.InstancedMesh(slabShape(1, 1, 1, 0.18), mat(0xffffff), Math.max(1, traffic)); dots.castShadow = true; dots.frustumCulled = false;
  const dotColors = [C.red, C.orange, C.yellow, C.mint]; for (let i = 0; i < Math.max(1, traffic); i++) dots.setColorAt(i, new T.Color(dotColors[i % 4]));
  dots.visible = model && traffic > 0; scene.add(dots);
  const TRIPS = [['sensor', 'web'], ['citizen', 'bq'], ['tweet', 'rules'], ['satellite', 'model']].map(([a, b]) => route(a, b));

  /* station names are real buttons laid over the canvas */
  const tags = [];
  if (labels && model) for (const [name, info] of Object.entries(STATIONS)) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'station' + (info.ours ? ' ours' : ''); b.dataset.station = name;
    const strong = document.createElement('b'); strong.textContent = info.name; const small = document.createElement('span'); small.textContent = info.sub;
    b.append(strong, small); b.addEventListener('click', () => onPick && onPick(name)); labels.append(b); tags.push({ name, b });
  }

  let width = 0; let height = 0; const home = { position: V(0, 0, 0), target: V(0, 0, 0) };
  function fit() {
    const box = canvas.parentElement.getBoundingClientRect(); width = Math.max(1, box.width); height = Math.max(1, box.height);
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); renderer.setSize(width, height, false);
    const [l, t, r, b] = inset(); const areaW = Math.max(120, width - l - r); const areaH = Math.max(120, height - t - b);
    camera.aspect = areaW / areaH; camera.clearViewOffset();
    const direction = V(...view); const target = V(-0.7, 0.6, 0); const probe = camera.clone();
    const corners = []; for (const x of [labels ? -23.5 : -20.5, 18.8]) for (const z of [-10.3, labels ? 11.6 : 10.3]) for (const y of [0, 3.4]) corners.push(V(x, y, z));
    const seen = (scale) => {
      probe.position.copy(target).addScaledVector(direction, scale); probe.lookAt(target); probe.updateMatrixWorld(); probe.updateProjectionMatrix();
      return corners.every((c) => { const q = c.clone().project(probe); return Math.abs(q.x) <= 0.99 && Math.abs(q.y) <= 0.93 && q.z < 1; });
    };
    let near = 0.3; let far = 12; for (let i = 0; i < 24; i++) { const m = (near + far) / 2; if (seen(m)) far = m; else near = m; }
    home.position.copy(target).addScaledVector(direction, model ? far : 1.6); home.target.copy(target);
    camera.setViewOffset(areaW, areaH, -l, -t, width, height); camera.updateProjectionMatrix();
    draw(0);
  }

  let trip = null; let clock = 0;
  function along(path, u) {
    const lengths = path.slice(1).map((name, i) => Math.hypot(STATIONS[name].at[0] - STATIONS[path[i]].at[0], STATIONS[name].at[1] - STATIONS[path[i]].at[1]));
    let left = u * lengths.reduce((a, b) => a + b, 0);
    for (let i = 0; i < lengths.length; i++) {
      if (left <= lengths[i] || i === lengths.length - 1) {
        const f = lengths[i] ? Math.min(1, left / lengths[i]) : 1; const a = STATIONS[path[i]].at; const b = STATIONS[path[i + 1]].at;
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, 1 - Math.min(1, Math.min(f, 1 - f) * lengths[i] / 2.6)];
      }
      left -= lengths[i];
    }
    return [...STATIONS[path[0]].at, 1];
  }
  const dummy = new T.Object3D();
  function draw(dt) {
    clock += dt; if (uniforms.wave.value < 90) uniforms.wave.value += dt * 17;
    if (spinner) spinner.rotation.y = clock * 1.2;
    camera.position.copy(home.position); if (!still) camera.position.sub(home.target).applyAxisAngle(V(0, 1, 0), Math.sin(clock * 0.16) * 0.035).add(home.target);
    camera.lookAt(home.target); camera.updateMatrixWorld();
    for (const s of Object.values(stations)) {
      s.pad.material.color.lerp(s.color, still ? 1 : 1 - Math.exp(-dt * 7)); s.jump = Math.max(0, s.jump - dt * 1.7);
      s.group.scale.y = 1 + 0.16 * Math.sin(s.jump * Math.PI * 2) * s.jump;
    }
    if (dots.visible) {
      for (let i = 0; i < traffic; i++) { const [x, z, up] = along(TRIPS[i % 4], (clock * 0.045 + i / traffic + i * 0.13) % 1); dummy.position.set(x, 0.12 + up * 3.1, z); dummy.scale.setScalar(0.5); dummy.rotation.y = i; dummy.updateMatrix(); dots.setMatrixAt(i, dummy.matrix); }
      dots.instanceMatrix.needsUpdate = true;
    }
    if (trip) {
      trip.t = Math.min(1, trip.t + dt / trip.seconds); const [x, z, up] = along(trip.path, ease(trip.t));
      parcel.position.set(x, 0.14 + up * 3.3, z); parcel.rotation.y = clock * 1.4; if (trip.t >= 1) { const done = trip.done; trip = null; done(); }
    } else if (parcel.visible) { parcel.rotation.y = clock * 1.4; }
    renderer.render(scene, camera);
    for (const { name, b } of tags) {
      const [x, z] = STATIONS[name].at; const side = SIDE[name];
      const p = (side === 'left' ? V(x - 2.6, 0, z) : side === 'above' ? V(x, 3.1, z - 0.6) : V(x, 0, z + 2.4)).project(camera);
      b.style.transform = `translate(${side === 'left' ? '-100%, -50%' : side === 'above' ? '-50%, -100%' : '-50%, 0'}) translate(${((p.x + 1) / 2 * width).toFixed(1)}px, ${((1 - p.y) / 2 * height).toFixed(1)}px)`;
    }
  }

  let visible = true; let last = 0;
  function loop(now) { requestAnimationFrame(loop); if (!visible || document.hidden) { last = now; return; } const dt = Math.min(0.05, (now - last) / 1000); last = now; if (!still) draw(dt); }
  new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; }).observe(canvas);
  new ResizeObserver(fit).observe(canvas.parentElement); fit(); requestAnimationFrame(loop);

  const colors = { idle: look.pad, active: C.yellow, done: C.mint, stopped: C.red };
  const world = {
    /** Colour a station's base: "idle", "active", "done" or "stopped". */
    mark(name, state) {
      const s = stations[name]; if (!s) return; s.color.set(colors[state]); if (state === 'active') s.jump = 1;
      for (const t of tags) if (t.name === name) t.b.dataset.state = state;
      if (still) draw(0);
    },
    /** Put the parcel on a station and send a wave out over the ground. */
    start(name) {
      const [x, z] = STATIONS[name].at; parcel.visible = true; parcel.position.set(x, 3.4, z); dots.visible = false;
      uniforms.origin.value.set(x, -z); uniforms.wave.value = still ? 200 : 0; if (still) draw(0);
    },
    /** Move the parcel along the roads. The promise ends when it arrives, or at once if motion is off. */
    travel(from, to, seconds = 1.1) {
      if (trip) { const done = trip.done; trip = null; done(); }
      const path = route(from, to); const [x, z] = STATIONS[to].at;
      if (still || seconds <= 0 || from === to) { parcel.position.set(x, 3.4, z); draw(0); return Promise.resolve(); }
      return new Promise((done) => { trip = { path, seconds: seconds * Math.sqrt(path.length - 1), t: 0, done }; });
    },
    paint(level) { parcel.material.color.set({ CRITICAL: C.red, HIGH: C.orange, MEDIUM: C.yellow }[level] || C.yellow); },
    reset() { if (trip) { const done = trip.done; trip = null; done(); } parcel.visible = false; parcel.material.color.set(C.yellow); dots.visible = model && traffic > 0; for (const name in stations) world.mark(name, 'idle'); },
    ripple(x = 0, z = 0) { uniforms.origin.value.set(x, -z); uniforms.wave.value = still ? 200 : 0; },
    refit: fit,
  };
  return world;
}
