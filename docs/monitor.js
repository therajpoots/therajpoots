// A bedside patient monitor in three.js.
// A raw signal comes in on the left, the monitor reads it, and a clean signal leaves on the right.
// Everything repeats every LOOP seconds, so a recording of one loop plays without a seam.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

const params = new URLSearchParams(location.search);
const RECORDING = params.has('record');
if (RECORDING) document.body.classList.add('recording');

// ------------------------------------------------------------------------------------ the rhythm

const LOOP = 4.0; // one sweep of the screen, five heartbeats, one breath
const RR = [0.79, 0.81, 0.8, 0.78, 0.82]; // seconds between beats; they add up to LOOP
const HEART_RATE = Math.round((60 * RR.length) / LOOP); // 75
const RESP_RATE = Math.round(60 / LOOP); // 15
const R_AT = 0.38; // where the R wave sits within its beat

const beats = [];
{
  let start = 0;
  for (const rr of RR) {
    beats.push({ start, rr, r: start + R_AT * rr });
    start += rr;
  }
}

const wrap = (t) => ((t % LOOP) + LOOP) % LOOP;
const smooth = (a, b, x) => {
  const k = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return k * k * (3 - 2 * k);
};

// Lead II as a sum of Gaussian waves (after McSharry et al., 2003): amplitude in mV, centre and width in beats.
const WAVES = [
  [0.13, 0.2, 0.03], // P
  [-0.11, 0.352, 0.01], // Q
  [1.0, 0.38, 0.012], // R
  [-0.25, 0.408, 0.012], // S
  [0.31, 0.64, 0.05], // T
];

function ecg(t) {
  t = wrap(t);
  let value = 0;
  for (const shift of [-LOOP, 0, LOOP]) {
    for (const beat of beats) {
      const phase = (t - beat.start - shift) / beat.rr;
      if (phase < -0.3 || phase > 1.3) continue;
      for (const [a, c, w] of WAVES) value += a * Math.exp(-((phase - c) ** 2) / (2 * w * w));
    }
  }
  return value;
}

// The pulse reaches the finger about 0.22 s after the R wave: a systolic peak, then the dicrotic wave.
function pleth(t) {
  t = wrap(t);
  let value = 0;
  for (const shift of [-LOOP, 0, LOOP]) {
    for (const beat of beats) {
      const dt = t - beat.r - 0.22 - shift;
      if (dt < -0.3 || dt > 1.0) continue;
      value += Math.exp(-(((dt - 0.13) / 0.085) ** 2)) + 0.34 * Math.exp(-(((dt - 0.38) / 0.1) ** 2));
    }
  }
  return value;
}

// One breath per loop: in quicker than out.
function resp(t) {
  const phase = wrap(t) / LOOP;
  return phase < 0.4
    ? 0.5 - 0.5 * Math.cos((Math.PI * phase) / 0.4)
    : 0.5 + 0.5 * Math.cos((Math.PI * (phase - 0.4)) / 0.6);
}

// What a bare electrode picks up besides the heart: drift, mains hum and muscle. Periodic in LOOP too.
const MUSCLE = [
  [23, 0.035, 0.4],
  [37, 0.03, 1.9],
  [61, 0.028, 0.7],
  [89, 0.025, 2.6],
  [131, 0.022, 4.1],
  [173, 0.02, 1.2],
];
function noise(t) {
  const x = (2 * Math.PI * t) / LOOP;
  let value = 0.16 * Math.sin(x + 0.6) + 0.07 * Math.sin(2 * x + 2.1); // baseline drift
  value += 0.045 * Math.sin(200 * x); // 50 Hz mains
  for (const [k, a, p] of MUSCLE) value += a * Math.sin(k * x + p);
  return value;
}

function sinceR(t) {
  t = wrap(t);
  let best = Infinity;
  for (const shift of [0, LOOP]) {
    for (const beat of beats) {
      const dt = t + shift - beat.r;
      if (dt >= 0 && dt < best) best = dt;
    }
  }
  return best;
}

// ------------------------------------------------------------------------------------ the screen

const COLOURS = {
  ink: '#060304',
  ivory: '#f8e9e0',
  ecg: '#5dfc8d',
  pleth: '#5ad7ff',
  resp: '#ffd166',
  nibp: '#ff5964',
};

const SCREEN_PX = { w: 1600, h: 1000 };
const screenCanvas = document.createElement('canvas');
screenCanvas.width = SCREEN_PX.w;
screenCanvas.height = SCREEN_PX.h;
const ctx = screenCanvas.getContext('2d');

const TRACE = { left: 36, right: 1084, gap: 34 };
const ROWS = [
  { name: 'II', unit: 'ECG  x1', fn: ecg, colour: COLOURS.ecg, top: 104, bottom: 470, base: 372, gain: 200 },
  { name: 'Pleth', unit: 'SpO2', fn: pleth, colour: COLOURS.pleth, top: 470, bottom: 706, base: 680, gain: 140 },
  { name: 'Resp', unit: 'Imp', fn: resp, colour: COLOURS.resp, top: 706, bottom: 914, base: 892, gain: 132 },
];

const HEART = new Path2D(
  'M8 14C8 14 0 9.2 0 4.3C0 1.9 1.9 0 4.2 0C5.8 0 7.2 0.9 8 2.2C8.8 0.9 10.2 0 11.8 0C14.1 0 16 1.9 16 4.3C16 9.2 8 14 8 14Z',
);

function heart(x, y, size, colour, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 16, size / 16);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  ctx.fill(HEART);
  ctx.restore();
}

function write(text, x, y, size, colour, options = {}) {
  const { weight = 600, align = 'left', alpha = 1, family = 'Mona Sans', spacing = 0 } = options;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.font = `${weight} ${size}px '${family}'`;
  ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function line(x1, y1, x2, y2, alpha = 0.14) {
  ctx.save();
  ctx.strokeStyle = `rgba(248, 233, 224, ${alpha})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

// The sweep: what is left of the pen was drawn in this pass, what is right of the gap in the last one.
function sweep(row, t) {
  const width = TRACE.right - TRACE.left;
  const pen = TRACE.left + (wrap(t) / LOOP) * width;
  const y = (x) => row.base - row.fn(((x - TRACE.left) / width) * LOOP) * row.gain;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = row.colour;
  ctx.lineWidth = 3.4;
  for (const [a, b] of [
    [TRACE.left, pen],
    [pen + TRACE.gap, TRACE.right],
  ]) {
    if (b - a < 2) continue;
    ctx.beginPath();
    ctx.moveTo(a, y(a));
    for (let x = a + 1; x <= b; x += 1) ctx.lineTo(x, y(x));
    ctx.stroke();
  }
  // The newest stretch of trace burns brighter.
  const tail = Math.max(TRACE.left, pen - 90);
  if (pen - tail > 2) {
    const gradient = ctx.createLinearGradient(tail, 0, pen, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(1, 'rgba(255,255,255,0.85)');
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(tail, y(tail));
    for (let x = tail + 1; x <= pen; x += 1) ctx.lineTo(x, y(x));
    ctx.stroke();
  }
  const glow = ctx.createRadialGradient(pen, y(pen), 0, pen, y(pen), 16);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.4, row.colour);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(pen, y(pen), 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawScreen(t) {
  const { w, h } = SCREEN_PX;
  ctx.fillStyle = '#020504';
  ctx.fillRect(0, 0, w, h);

  // A faint grid behind the waveforms.
  ctx.save();
  ctx.strokeStyle = 'rgba(93, 252, 141, 0.05)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = TRACE.left; x <= TRACE.right; x += 40) {
    ctx.moveTo(x + 0.5, 104);
    ctx.lineTo(x + 0.5, 914);
  }
  for (let y = 104; y <= 914; y += 40) {
    ctx.moveTo(TRACE.left, y + 0.5);
    ctx.lineTo(TRACE.right, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();

  const beat = Math.exp(-sinceR(t) / 0.13);

  // Patient bar
  heart(34, 38, 34, COLOURS.ecg, 0.35 + 0.65 * beat);
  write('RANA TALHA KHALID', 86, 70, 54, COLOURS.ivory, { family: 'Anybody', weight: 400, alpha: 0.9 });
  write('BIOMEDICAL ENGINEER  ·  LAHORE', 1570, 66, 24, COLOURS.ivory, { align: 'right', alpha: 0.6, spacing: 2.6 });
  line(0, 102, w, 102);
  line(1110, 102, 1110, 914);
  line(0, 470, 1110, 470, 0.1);
  line(0, 706, 1110, 706, 0.1);
  line(1110, 470, w, 470, 0.1);
  line(1110, 706, w, 706, 0.1);
  line(1355, 706, 1355, 914, 0.1);
  line(0, 914, w, 914);

  // Waveforms
  for (const row of ROWS) {
    write(row.name, TRACE.left + 6, row.top + 42, 30, row.colour);
    write(row.unit, TRACE.left + 16 + ctx.measureText(row.name).width + 60, row.top + 42, 19, COLOURS.ivory, {
      alpha: 0.45,
      weight: 400,
      spacing: 1.5,
    });
    sweep(row, t);
  }
  // 1 mV calibration pulse at the start of lead II
  ctx.save();
  ctx.strokeStyle = 'rgba(248, 233, 224, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(TRACE.left + 4, ROWS[0].base);
  ctx.lineTo(TRACE.left + 4, ROWS[0].base - ROWS[0].gain);
  ctx.lineTo(TRACE.left + 24, ROWS[0].base - ROWS[0].gain);
  ctx.lineTo(TRACE.left + 24, ROWS[0].base);
  ctx.stroke();
  ctx.restore();

  // Parameters
  write('HR', 1140, 156, 32, COLOURS.ecg);
  write('bpm', 1196, 156, 21, COLOURS.ecg, { alpha: 0.6, weight: 400 });
  write('120', 1140, 204, 20, COLOURS.ecg, { alpha: 0.45, weight: 400 });
  write('50', 1140, 232, 20, COLOURS.ecg, { alpha: 0.45, weight: 400 });
  heart(1528, 126, 34, COLOURS.ecg, 0.3 + 0.7 * beat);
  write(String(HEART_RATE), 1574, 414, 236, COLOURS.ecg, { family: 'Anybody', weight: 400, align: 'right' });

  write('SpO2', 1140, 520, 30, COLOURS.pleth);
  write('%', 1222, 520, 21, COLOURS.pleth, { alpha: 0.6, weight: 400 });
  write(`PR ${HEART_RATE}`, 1140, 566, 22, COLOURS.pleth, { alpha: 0.55, weight: 400 });
  write('98', 1574, 676, 160, COLOURS.pleth, { family: 'Anybody', weight: 400, align: 'right' });

  write('RESP', 1140, 752, 26, COLOURS.resp);
  write('rpm', 1140, 784, 19, COLOURS.resp, { alpha: 0.55, weight: 400 });
  write(String(RESP_RATE), 1338, 892, 104, COLOURS.resp, { family: 'Anybody', weight: 400, align: 'right' });

  write('NIBP', 1376, 752, 26, COLOURS.nibp);
  write('mmHg  (90)', 1376, 784, 19, COLOURS.nibp, { alpha: 0.55, weight: 400 });
  write('118/76', 1574, 886, 50, COLOURS.nibp, { family: 'Anybody', weight: 400, align: 'right' });

  // Soft keys and sweep speed
  let x = 36;
  for (const key of ['ALARMS', 'TRENDS', '12-LEAD', 'REVIEW', 'SETUP']) {
    ctx.save();
    ctx.font = "600 19px 'Mona Sans'";
    ctx.letterSpacing = '1.6px';
    const width = ctx.measureText(key).width + 44;
    ctx.strokeStyle = 'rgba(248, 233, 224, 0.2)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, 934, width, 46, 10);
    ctx.stroke();
    ctx.restore();
    write(key, x + 22, 964, 19, COLOURS.ivory, { alpha: 0.72, spacing: 1.6 });
    x += width + 14;
  }
  write('25 mm/s  ·  10 mm/mV', 1570, 964, 20, COLOURS.ivory, { align: 'right', alpha: 0.5, spacing: 1.2 });
}

// ------------------------------------------------------------------------------- other textures

function canvasTexture(width, height, paint, colorSpace = THREE.SRGBColorSpace) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colorSpace;
  return texture;
}

const glareTexture = canvasTexture(512, 320, (g, w, h) => {
  const band = g.createLinearGradient(0, 0, w, h);
  band.addColorStop(0.0, 'rgba(255,255,255,0)');
  band.addColorStop(0.3, 'rgba(255,255,255,0)');
  band.addColorStop(0.36, 'rgba(255,255,255,0.9)');
  band.addColorStop(0.46, 'rgba(255,255,255,0.15)');
  band.addColorStop(0.5, 'rgba(255,255,255,0)');
  band.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = band;
  g.fillRect(0, 0, w, h);
  const top = g.createLinearGradient(0, 0, 0, h);
  top.addColorStop(0, 'rgba(255,255,255,0.35)');
  top.addColorStop(0.18, 'rgba(255,255,255,0)');
  g.fillStyle = top;
  g.fillRect(0, 0, w, h);
});

const wallTexture = canvasTexture(2048, 1024, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  for (const [step, alpha] of [
    [16, 0.025],
    [80, 0.06],
  ]) {
    g.strokeStyle = `rgba(255, 89, 100, ${alpha})`;
    g.lineWidth = step === 80 ? 2 : 1;
    g.beginPath();
    for (let x = 0; x <= w; x += step) {
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += step) {
      g.moveTo(0, y + 0.5);
      g.lineTo(w, y + 0.5);
    }
    g.stroke();
  }
  // Fade the paper out towards its edges.
  g.globalCompositeOperation = 'destination-in';
  const fade = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(0.55, 'rgba(0,0,0,0.5)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, w, h);
});

const pool = canvasTexture(512, 512, (g, w, h) => {
  const light = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  light.addColorStop(0, 'rgba(93, 252, 141, 0.55)');
  light.addColorStop(0.35, 'rgba(93, 252, 141, 0.16)');
  light.addColorStop(1, 'rgba(93, 252, 141, 0)');
  g.fillStyle = light;
  g.fillRect(0, 0, w, h);
});

const paintBadge = (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(248, 233, 224, 0.75)';
  g.font = "400 84px 'Anybody'";
  g.textBaseline = 'middle';
  g.fillText('RTK', 24, h / 2 + 4);
  g.fillStyle = 'rgba(248, 233, 224, 0.42)';
  g.font = "600 40px 'Mona Sans'";
  g.letterSpacing = '8px';
  g.fillText('PATIENT MONITOR', 260, h / 2 + 2);
};
const badgeTexture = canvasTexture(2048, 160, () => {});

// ------------------------------------------------------------------------------------- the scene

let width = RECORDING ? Number(params.get('w')) || 1280 : innerWidth;
let height = RECORDING ? Number(params.get('h')) || 600 : innerHeight;

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: RECORDING, powerPreference: 'high-performance' });
renderer.setPixelRatio(RECORDING ? 1 : Math.min(devicePixelRatio, 2));
renderer.setSize(width, height, RECORDING);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(COLOURS.ink);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;

const camera = new THREE.PerspectiveCamera(24, width / height, 0.1, 100);
const target = new THREE.Vector3(0, 0.12, 0);

const key = new THREE.DirectionalLight('#fff1e8', 1.4);
key.position.set(4, 6, 7);
const rimWarm = new THREE.DirectionalLight(COLOURS.nibp, 3.0);
rimWarm.position.set(-7, 3, -6);
const rimCool = new THREE.DirectionalLight(COLOURS.pleth, 1.6);
rimCool.position.set(7, 2.5, -6);
scene.add(key, rimWarm, rimCool);

const BODY = { w: 4.3, h: 3.0, d: 0.62 };
const SCREEN = { w: 3.84, h: 2.4, y: 0.14 };
const FRONT = BODY.d / 2;

const monitor = new THREE.Group();
monitor.rotation.y = Number(params.get('yaw') ?? -0.16);
scene.add(monitor);

const graphite = new THREE.MeshPhysicalMaterial({
  color: '#2a2527',
  roughness: 0.36,
  metalness: 0.05,
  clearcoat: 0.8,
  clearcoatRoughness: 0.25,
});
const glossBlack = new THREE.MeshPhysicalMaterial({ color: '#050405', roughness: 0.12, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.06 });
const steel = new THREE.MeshStandardMaterial({ color: '#9a9496', roughness: 0.28, metalness: 0.95 });

monitor.add(new THREE.Mesh(new RoundedBoxGeometry(BODY.w, BODY.h, BODY.d, 8, 0.17), graphite));

const glassPanel = new THREE.Mesh(new RoundedBoxGeometry(BODY.w - 0.12, BODY.h - 0.12, 0.04, 4, 0.12), glossBlack);
glassPanel.position.z = FRONT - 0.01;
monitor.add(glassPanel);

const screenTexture = new THREE.CanvasTexture(screenCanvas);
screenTexture.colorSpace = THREE.SRGBColorSpace;
screenTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
const screenMaterial = new THREE.MeshBasicMaterial({ map: screenTexture, color: new THREE.Color(1.06, 1.06, 1.06) });
const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h), screenMaterial);
screen.position.set(0, SCREEN.y, FRONT + 0.0125);
monitor.add(screen);

const glare = new THREE.Mesh(
  new THREE.PlaneGeometry(SCREEN.w, SCREEN.h),
  new THREE.MeshBasicMaterial({ map: glareTexture, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false }),
);
glare.position.set(0, SCREEN.y, FRONT + 0.016);
monitor.add(glare);

const badge = new THREE.Mesh(
  new THREE.PlaneGeometry(2.3, 0.18),
  new THREE.MeshBasicMaterial({ map: badgeTexture, transparent: true, depthWrite: false }),
);
badge.position.set(-0.78, -1.29, FRONT + 0.0125);
monitor.add(badge);

function led(x, colour) {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.028, 24),
    new THREE.MeshStandardMaterial({ color: '#000000', emissive: colour, emissiveIntensity: 1.2 }),
  );
  mesh.position.set(x, -1.29, FRONT + 0.0125);
  monitor.add(mesh);
  return mesh;
}
const qrsLed = led(1.3, COLOURS.ecg);
led(1.42, '#ffb347');
led(1.54, COLOURS.pleth);

const knob = new THREE.Group();
const knobRing = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 48), steel);
const knobCap = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.125, 0.09, 48), graphite);
knobRing.rotation.x = knobCap.rotation.x = Math.PI / 2;
knobCap.position.z = 0.03;
knob.add(knobRing, knobCap);
knob.position.set(1.86, -1.29, FRONT + 0.02);
monitor.add(knob);

// The alarm light along the top: calm, so it glows softly.
const alarm = new THREE.Mesh(
  new RoundedBoxGeometry(1.5, 0.07, 0.3, 4, 0.03),
  new THREE.MeshStandardMaterial({ color: '#0b1a1f', emissive: COLOURS.pleth, emissiveIntensity: 1.1, roughness: 0.4 }),
);
alarm.position.set(0, BODY.h / 2 + 0.02, 0.06);
monitor.add(alarm);

// Carry handle
for (const side of [-1, 1]) {
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.32, 24), graphite);
  post.position.set(side * 1.45, BODY.h / 2 + 0.13, -0.14);
  monitor.add(post);
}
const handle = new THREE.Mesh(new RoundedBoxGeometry(3.08, 0.1, 0.14, 4, 0.045), graphite);
handle.position.set(0, BODY.h / 2 + 0.3, -0.14);
monitor.add(handle);

// Mount on a pole
const mount = new THREE.Mesh(new RoundedBoxGeometry(0.9, 0.7, 0.3, 4, 0.08), graphite);
mount.position.set(0, -0.2, -BODY.d / 2 - 0.12);
monitor.add(mount);
const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 12, 32), steel);
pole.position.set(0, -4.5, -BODY.d / 2 - 0.34);
monitor.add(pole);

// ECG paper on the wall behind, and the light the screen throws on the floor
const wall = new THREE.Mesh(
  new THREE.PlaneGeometry(36, 18),
  new THREE.MeshBasicMaterial({ map: wallTexture, transparent: true, opacity: 0.2, depthWrite: false }),
);
wall.position.set(0, 0.5, -9);
scene.add(wall);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(10, 6),
  new THREE.MeshBasicMaterial({ map: pool, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.set(0, -BODY.h / 2 - 0.75, 0.8);
scene.add(floor);

// Dust in the air, still
{
  const count = 420;
  const positions = new Float32Array(count * 3);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (random() - 0.5) * 22;
    positions[i * 3 + 1] = (random() - 0.5) * 10 + 0.5;
    positions[i * 3 + 2] = -8 + random() * 6.5;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const dust = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({ color: '#f8e9e0', size: 0.035, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  scene.add(dust);
}

// --------------------------------------------------------------------------- the signals outside

const TRACE_Y = SCREEN.y + SCREEN.h / 2 - (ROWS[0].base / SCREEN_PX.h) * SCREEN.h;
const SPEED = 1.9; // units per second along the lead
const REACH = 5.6; // how far each lead runs from the monitor
const POINTS = 700;

function lead(colour, pixels, side) {
  const geometry = new LineGeometry();
  const positions = new Float32Array(POINTS * 3);
  const colours = new Float32Array(POINTS * 3);
  geometry.setPositions(positions);
  geometry.setColors(colours);
  const material = new LineMaterial({
    color: 0xffffff,
    linewidth: pixels,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  material.resolution.set(width, height);
  const mesh = new Line2(geometry, material);
  mesh.frustumCulled = false;
  monitor.add(mesh);
  return { geometry, material, positions, colours, side, colour: new THREE.Color(colour), pixels };
}

const incoming = lead(COLOURS.nibp, 2.6, -1);
const outgoing = lead(COLOURS.ecg, 3.4, 1);

function updateLead(trace, t) {
  const { positions, colours, side, colour } = trace;
  for (let i = 0; i < POINTS; i++) {
    const s = (i / (POINTS - 1)) * REACH;
    const time = side > 0 ? t - s / SPEED : t + s / SPEED;
    let value = ecg(time);
    if (side < 0) value += noise(time);
    const rise = smooth(0.0, 0.6, s);
    positions[i * 3] = side * (BODY.w / 2 + 0.02 + s);
    positions[i * 3 + 1] = TRACE_Y + 0.52 * value * rise;
    positions[i * 3 + 2] = -0.05 - 0.42 * s;
    const fade = smooth(0.0, 0.12, s) * (1 - smooth(2.4, REACH, s));
    const boost = side > 0 ? 1.0 : 0.85;
    colours[i * 3] = colour.r * fade * boost;
    colours[i * 3 + 1] = colour.g * fade * boost;
    colours[i * 3 + 2] = colour.b * fade * boost;
  }
  trace.geometry.setPositions(positions);
  trace.geometry.setColors(colours);
}

// -------------------------------------------------------------------------------- post-processing

const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, strength: { value: 0.6 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float strength; varying vec2 vUv;
    void main() {
      vec4 colour = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5; d.x *= 1.5;
      colour.rgb *= mix(1.0 - strength, 1.0, smoothstep(0.85, 0.25, length(d)));
      gl_FragColor = colour;
    }`,
};

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.6, 0.38, 0.7);
composer.addPass(bloom);
composer.addPass(new ShaderPass(VignetteShader));
composer.addPass(new OutputPass());

// ----------------------------------------------------------------------------------- framing

const CAMERA_HOME = new THREE.Vector3(0, 0.62, 0);

function frameScene() {
  camera.aspect = width / height;
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const needHeight = 3.62; // the monitor and its handle
  const needWidth = RECORDING ? 0 : 5.4; // on a narrow screen, keep the whole monitor in view
  const distance = Math.max(needHeight / (2 * tan), needWidth / (2 * tan * camera.aspect));
  CAMERA_HOME.z = distance;
  camera.position.copy(CAMERA_HOME);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

function resize() {
  width = document.documentElement.clientWidth || innerWidth;
  height = document.documentElement.clientHeight || innerHeight;
  renderer.setSize(width, height, false);
  composer.setSize(width, height);
  for (const trace of [incoming, outgoing]) trace.material.resolution.set(width, height);
  frameScene();
}

// ------------------------------------------------------------------------------------- render

function render(t) {
  drawScreen(t);
  screenTexture.needsUpdate = true;
  updateLead(incoming, t);
  updateLead(outgoing, t);
  qrsLed.material.emissiveIntensity = 0.5 + 2.5 * Math.exp(-sinceR(t) / 0.12);
  composer.render();
}

async function loadFonts() {
  const faces = [
    new FontFace('Anybody', 'url(./fonts/Anybody-Title.ttf)'),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-Regular.ttf)', { weight: '400' }),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-SemiBold.ttf)', { weight: '600' }),
  ];
  for (const face of faces) document.fonts.add(await face.load());
  const canvas = badgeTexture.image;
  paintBadge(canvas.getContext('2d'), canvas.width, canvas.height);
  badgeTexture.needsUpdate = true;
}

async function report(path, body) {
  try {
    await fetch(path, { method: 'POST', body });
  } catch {
    // only the recorder listens
  }
}

async function record() {
  const frames = Number(params.get('frames')) || 100;
  const fps = Number(params.get('fps')) || 25;
  const start = Number(params.get('start')) || 0;
  for (let i = 0; i < frames; i++) {
    render(start + i / fps);
    const blob = await new Promise((resolve) => renderer.domElement.toBlob(resolve, 'image/png'));
    await fetch(`/frame?i=${i}`, { method: 'POST', body: blob });
  }
  await fetch('/done', { method: 'POST' });
}

function live() {
  const clock = new THREE.Clock();
  const pointer = new THREE.Vector2();
  addEventListener('pointermove', (event) => {
    pointer.set(event.clientX / innerWidth - 0.5, event.clientY / innerHeight - 0.5);
  });
  addEventListener('resize', resize);
  resize();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    const drift = reduceMotion ? 0 : 1;
    const goal = new THREE.Vector3(
      CAMERA_HOME.x + drift * (pointer.x * 2.2 + 0.25 * Math.sin(t * 0.21)),
      CAMERA_HOME.y + drift * (-pointer.y * 1.2 + 0.12 * Math.sin(t * 0.17)),
      CAMERA_HOME.z,
    );
    camera.position.lerp(goal, 0.04);
    camera.lookAt(target);
    render(t);
  });
}

addEventListener('error', (event) => report('/log', String(event.error?.stack || event.message)));

try {
  await loadFonts();
  frameScene();
  if (RECORDING) await record();
  else live();
} catch (error) {
  await report('/log', String(error?.stack || error));
  throw error;
}
