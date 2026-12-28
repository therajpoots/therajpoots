// Rana Talha Khalid at his bench, in three.js: building a wearable ECG patch and the code that runs it.
// Every motion repeats every LOOP seconds, so one recorded loop plays without a seam.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const params = new URLSearchParams(location.search);
const RECORDING = params.has('record');
if (RECORDING) document.body.classList.add('recording');

// ------------------------------------------------------------------------------------- time

const LOOP = 6; // seconds; every motion repeats on this
const BEATS = 7; // heartbeats per loop: 70 a minute
const RR = LOOP / BEATS;
const TAU = Math.PI * 2;

const wrap = (t, period = LOOP) => ((t % period) + period) % period;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const smooth = (a, b, x) => {
  const k = clamp((x - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const span = (t, start, end, ramp) => smooth(start, start + ramp, t) * (1 - smooth(end - ramp, end, t));

// Lead II as a sum of Gaussian waves (after McSharry et al., 2003).
const WAVES = [
  [0.13, 0.2, 0.03],
  [-0.11, 0.352, 0.01],
  [1.0, 0.38, 0.012],
  [-0.25, 0.408, 0.012],
  [0.31, 0.64, 0.05],
];
function ecg(t) {
  const phase = wrap(t, RR) / RR;
  let value = 0;
  for (const shift of [-1, 0, 1]) {
    for (const [a, c, w] of WAVES) value += a * Math.exp(-((phase - c - shift) ** 2) / (2 * w * w));
  }
  return value;
}
const heartbeat = (t) => Math.exp(-wrap(t - 0.38 * RR, RR) / 0.12);

// He looks up at the hologram once a loop and stops typing while he does.
const glanceAt = (t) => span(wrap(t), 2.5, 4.0, 0.45);

// Typing time: how far the code has got. It stands still while he looks up.
const TYPING = (() => {
  const steps = 1200;
  const table = new Float32Array(steps + 1);
  for (let i = 1; i <= steps; i++) {
    const t = ((i - 0.5) / steps) * LOOP;
    table[i] = table[i - 1] + (1 - glanceAt(t)) * (LOOP / steps);
  }
  return { table, steps, total: table[steps] };
})();
function typedAt(t) {
  const x = (wrap(t) / LOOP) * TYPING.steps;
  const i = Math.floor(x);
  const f = x - i;
  return TYPING.table[i] + (TYPING.table[Math.min(i + 1, TYPING.steps)] - TYPING.table[i]) * f;
}

// ----------------------------------------------------------------------------------- colours

const C = {
  ink: '#060304',
  wall: '#3a3e46',
  floor: '#4b3628',
  wood: '#b88957',
  woodDark: '#7a5434',
  steel: '#a7adb4',
  graphite: '#24272c',
  black: '#121316',
  coat: '#f2f0eb',
  shirt: '#141518',
  trousers: '#24262c',
  skin: '#a8704b',
  hair: '#0c0a09',
  beard: '#1a120e',
  ivory: '#f8e9e0',
  coral: '#ff5964',
  cyan: '#5ad7ff',
  green: '#5dfc8d',
  amber: '#ffd166',
  violet: '#9b7bff',
  pink: '#ff5fc8',
};

// ------------------------------------------------------------------------------------- canvases

function canvasTexture(width, height, paint, colorSpace = THREE.SRGBColorSpace) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colorSpace;
  texture.anisotropy = 8;
  texture.userData.paint = () => {
    paint(context, width, height);
    texture.needsUpdate = true;
  };
  texture.userData.context = context;
  return texture;
}

// A little deterministic noise, for hand-drawn lines and grain.
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function wobblyLine(g, points, width, colour) {
  g.save();
  g.strokeStyle = colour;
  g.lineWidth = width;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  points.forEach(([x, y], index) => {
    const jx = (random() - 0.5) * 1.6;
    const jy = (random() - 0.5) * 1.6;
    if (index === 0) g.moveTo(x + jx, y + jy);
    else g.lineTo(x + jx, y + jy);
  });
  g.stroke();
  g.restore();
}

const floorTexture = canvasTexture(1024, 1024, (g, w, h) => {
  g.fillStyle = C.floor;
  g.fillRect(0, 0, w, h);
  const plank = 128;
  for (let row = 0; row < h / plank; row++) {
    const offset = (row % 2) * 300;
    for (let x = -offset; x < w; x += 520) {
      const shade = 0.88 + random() * 0.22;
      g.fillStyle = `rgba(${Math.round(75 * shade)}, ${Math.round(54 * shade)}, ${Math.round(40 * shade)}, 1)`;
      g.fillRect(x + 2, row * plank + 2, 516, plank - 4);
      g.strokeStyle = 'rgba(0,0,0,0.05)';
      for (let k = 0; k < 6; k++) {
        const y = row * plank + 12 + random() * (plank - 24);
        g.beginPath();
        g.moveTo(x + 4, y);
        g.bezierCurveTo(x + 170, y + random() * 8 - 4, x + 340, y + random() * 8 - 4, x + 516, y);
        g.stroke();
      }
    }
  }
});
floorTexture.wrapS = floorTexture.wrapT = THREE.RepeatWrapping;
floorTexture.repeat.set(2.2, 1.2);

const pegboardTexture = canvasTexture(512, 384, (g, w, h) => {
  g.fillStyle = '#c9b48f';
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(40, 30, 20, 0.55)';
  for (let x = 16; x < w; x += 24) {
    for (let y = 16; y < h; y += 24) {
      g.beginPath();
      g.arc(x, y, 3.2, 0, TAU);
      g.fill();
    }
  }
});

const whiteboardTexture = canvasTexture(1024, 640, (g, w, h) => {
  g.fillStyle = '#f4f3ef';
  g.fillRect(0, 0, w, h);
  const blue = '#1f4fd1';
  const red = '#e0313d';
  const black = '#22252b';
  g.fillStyle = blue;
  g.font = "600 46px 'Mona Sans'";
  g.fillText('ECG patch  ·  rev C', 48, 74);
  wobblyLine(g, [[48, 92], [430, 92]], 3, blue);
  // Instrumentation amplifier: two triangles and a third.
  const amp = (x, y, s) => wobblyLine(g, [[x, y - s], [x, y + s], [x + s * 1.6, y], [x, y - s]], 4, black);
  amp(90, 200, 42);
  amp(90, 340, 42);
  amp(300, 270, 52);
  wobblyLine(g, [[158, 200], [230, 200], [230, 248], [300, 248]], 4, black);
  wobblyLine(g, [[158, 340], [230, 340], [230, 292], [300, 292]], 4, black);
  wobblyLine(g, [[50, 190], [90, 190]], 4, black);
  wobblyLine(g, [[50, 350], [90, 350]], 4, black);
  // gain resistor
  const zig = [];
  for (let k = 0; k <= 8; k++) zig.push([60 + (k % 2 ? 14 : -14), 228 + k * 10.5]);
  wobblyLine(g, [[60, 210], ...zig, [60, 330]], 3, black);
  g.fillStyle = black;
  g.font = "600 26px 'Mona Sans'";
  g.fillText('Rg', 86, 284);
  wobblyLine(g, [[383, 270], [440, 270]], 4, black);
  g.fillStyle = blue;
  g.font = "600 30px 'Mona Sans'";
  g.fillText('G = 1 + 49.4k / Rg', 48, 440);
  g.fillText('0.5 – 40 Hz', 48, 486);
  // A sketched heartbeat
  const trace = [];
  for (let x = 0; x <= 420; x += 3) trace.push([520 + x, 250 - ecg((x / 420) * 2.2 * RR) * 120]);
  wobblyLine(g, trace, 4, red);
  g.fillStyle = red;
  g.font = "600 28px 'Mona Sans'";
  g.fillText('clean!', 840, 140);
  wobblyLine(g, [[835, 150], [790, 196]], 3, red);
  // To-do list
  g.font = "500 30px 'Mona Sans'";
  const items = [
    ['analogue front end', true],
    ['firmware', true],
    ['enclosure', false],
    ['test on myself', false],
  ];
  items.forEach(([label, done], index) => {
    const y = 380 + index * 52;
    wobblyLine(g, [[540, y - 22], [566, y - 22], [566, y + 4], [540, y + 4], [540, y - 22]], 3, black);
    if (done) wobblyLine(g, [[544, y - 10], [552, y], [572, y - 30]], 4, '#159a54');
    g.fillStyle = black;
    g.fillText(label, 584, y);
  });
});

const neonTexture = canvasTexture(2048, 560, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  const tube = (text, font, x, y, colour, core) => {
    g.save();
    g.font = font;
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.shadowColor = colour;
    g.shadowBlur = 38;
    g.strokeStyle = colour;
    g.lineWidth = 12;
    g.strokeText(text, x, y);
    g.shadowBlur = 12;
    g.lineWidth = 6;
    g.strokeText(text, x, y);
    g.shadowBlur = 0;
    g.strokeStyle = core;
    g.lineWidth = 2.6;
    g.strokeText(text, x, y);
    g.restore();
  };
  tube('Rana Talha Khalid', "400 168px 'Anybody'", w / 2, 230, C.coral, '#ffe3e6');
  tube('build something new', "600 92px 'Mona Sans'", w / 2, 430, C.cyan, '#e6f9ff');
});

const stickerTexture = canvasTexture(1024, 680, (g, w, h) => {
  const metal = g.createLinearGradient(0, 0, w, h);
  metal.addColorStop(0, '#3a3e46');
  metal.addColorStop(1, '#2a2d33');
  g.fillStyle = metal;
  g.fillRect(0, 0, w, h);
  const sticker = (x, y, r, fill, draw) => {
    g.save();
    g.translate(x, y);
    g.fillStyle = fill;
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.fill();
    draw();
    g.restore();
  };
  sticker(250, 230, 120, '#ff5964', () => {
    g.strokeStyle = '#fff';
    g.lineWidth = 12;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(-90, 10);
    g.lineTo(-40, 10);
    g.lineTo(-20, -60);
    g.lineTo(5, 70);
    g.lineTo(25, -10);
    g.lineTo(40, 10);
    g.lineTo(90, 10);
    g.stroke();
  });
  sticker(560, 170, 92, '#f8e9e0', () => {
    g.fillStyle = '#060304';
    g.font = "400 84px 'Anybody'";
    g.textAlign = 'center';
    g.fillText('RTK', 0, 30);
  });
  sticker(790, 300, 104, '#2f6df6', () => {
    g.fillStyle = '#fff';
    g.font = "600 56px 'Mona Sans'";
    g.textAlign = 'center';
    g.fillText('KiCad', 0, 20);
  });
  sticker(480, 470, 96, '#ffd166', () => {
    g.fillStyle = '#1b2a4a';
    g.font = "600 64px 'Mona Sans'";
    g.textAlign = 'center';
    g.fillText('.py', 0, 22);
  });
  sticker(760, 540, 76, '#9fdf2f', () => {
    g.fillStyle = '#0b2210';
    g.font = "600 40px 'Mona Sans'";
    g.textAlign = 'center';
    g.fillText('rust', 0, 14);
  });
});

const pcbTexture = canvasTexture(1024, 680, (g, w, h) => {
  g.fillStyle = '#16181c';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(214, 170, 80, 0.85)';
  g.lineWidth = 5;
  for (let k = 0; k < 34; k++) {
    let x = 40 + random() * (w - 80);
    let y = 40 + random() * (h - 80);
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 3; s++) {
      if (random() < 0.5) x = clamp(x + (random() - 0.5) * 360, 30, w - 30);
      else y = clamp(y + (random() - 0.5) * 300, 30, h - 30);
      g.lineTo(x, y);
    }
    g.stroke();
    g.fillStyle = 'rgba(232, 190, 96, 0.95)';
    g.beginPath();
    g.arc(x, y, 9, 0, TAU);
    g.fill();
  }
  g.fillStyle = 'rgba(248, 233, 224, 0.75)';
  g.font = "600 40px 'Mona Sans'";
  g.fillText('RTK · ECG PATCH REV C', 40, h - 36);
});

const hologramBoardTexture = canvasTexture(512, 512, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.translate(w / 2, h / 2);
  g.strokeStyle = 'rgba(90, 215, 255, 0.95)';
  g.fillStyle = 'rgba(90, 215, 255, 0.9)';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(0, 0, 236, 0, TAU);
  g.stroke();
  for (let quarter = 0; quarter < 4; quarter++) {
    g.save();
    g.rotate((quarter * Math.PI) / 2);
    g.strokeRect(-46, -46, 92, 92);
    g.beginPath();
    g.moveTo(46, -20);
    g.lineTo(120, -20);
    g.lineTo(150, -60);
    g.lineTo(196, -60);
    g.moveTo(46, 20);
    g.lineTo(150, 20);
    g.lineTo(196, 70);
    g.stroke();
    g.fillRect(186, -76, 26, 30);
    g.beginPath();
    g.arc(200, 76, 12, 0, TAU);
    g.fill();
    g.restore();
  }
});

// The holographic code panel: one twelve-line cycle of code per loop.
const CODE = [
  'import numpy as np',
  'from patch import Patch, bandpass',
  '',
  'patch = Patch(port="COM7", rate=500)',
  'raw = patch.stream(seconds=10)',
  'clean = bandpass(raw, 0.5, 40)',
  'peaks = find_r_peaks(clean)',
  'hr = 60 * patch.rate / np.diff(peaks).mean()',
  'patch.show(f"HR {hr:.0f} bpm")',
  'model = train(clean, epochs=40)',
  'patch.flash(model.quantize())',
  'print("built something new")',
];
const KEYWORDS = new Set(['import', 'from', 'as', 'print', 'def', 'return', 'for', 'in']);

function highlight(line) {
  const tokens = [];
  const pattern = /(f?"[^"]*"?)|(\d+(?:\.\d+)?)|([A-Za-z_]\w*)|(\s+)|(.)/g;
  let match;
  while ((match = pattern.exec(line))) {
    const [token, string, digits, word] = match;
    let colour = 'rgba(248, 233, 224, 0.92)';
    if (string) colour = '#9fdf2f';
    else if (digits) colour = '#ffd166';
    else if (word && KEYWORDS.has(word)) colour = '#c3a6ff';
    else if (word && line[pattern.lastIndex] === '(') colour = '#5ad7ff';
    tokens.push([token, colour]);
  }
  return tokens;
}

const codeTexture = canvasTexture(1024, 640, (g, w, h) => {});
function paintCode(t) {
  const g = codeTexture.userData.context;
  const w = 1024;
  const h = 640;
  g.clearRect(0, 0, w, h);
  const panel = g.createLinearGradient(0, 0, 0, h);
  panel.addColorStop(0, 'rgba(20, 70, 96, 0.55)');
  panel.addColorStop(1, 'rgba(8, 30, 44, 0.4)');
  g.fillStyle = panel;
  g.beginPath();
  g.roundRect(6, 6, w - 12, h - 12, 26);
  g.fill();
  g.strokeStyle = 'rgba(90, 215, 255, 0.9)';
  g.lineWidth = 4;
  g.stroke();
  // title bar
  for (const [index, colour] of [C.coral, C.amber, C.green].entries()) {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(46 + index * 34, 46, 10, 0, TAU);
    g.fill();
  }
  g.fillStyle = 'rgba(248, 233, 224, 0.7)';
  g.font = "600 26px 'Mona Sans'";
  g.fillText('patch.py  —  building', 160, 55);
  g.strokeStyle = 'rgba(90, 215, 255, 0.35)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(24, 84);
  g.lineTo(w - 24, 84);
  g.stroke();

  const perLine = TYPING.total / CODE.length;
  const typed = typedAt(t);
  const current = Math.floor(typed / perLine) % CODE.length;
  const progress = (typed % perLine) / perLine;
  const lineHeight = 56;
  const visible = 9;
  const scroll = (1 - smooth(0, 0.14, progress)) * lineHeight;
  g.save();
  g.beginPath();
  g.rect(10, 92, w - 20, h - 104);
  g.clip();
  g.font = "500 29px Consolas, 'Cascadia Code', 'Courier New', monospace";
  for (let row = 0; row <= visible; row++) {
    const offset = visible - row; // 0 is the line being typed
    const index = (((current - offset) % CODE.length) + CODE.length) % CODE.length;
    const y = 132 + row * lineHeight - lineHeight + scroll;
    if (y < 96 || y > h + 40) continue;
    const number = ((index + 1) % 100).toString().padStart(2, ' ');
    g.fillStyle = 'rgba(90, 215, 255, 0.45)';
    g.fillText(number, 34, y);
    let text = CODE[index];
    if (offset === 0) text = text.slice(0, Math.round(text.length * Math.min(1, progress * 1.25)));
    let x = 96;
    for (const [token, colour] of highlight(text)) {
      g.fillStyle = colour;
      g.fillText(token, x, y);
      x += g.measureText(token).width;
    }
    if (offset === 0 && wrap(t, 0.5) < 0.32) {
      g.fillStyle = 'rgba(90, 215, 255, 0.95)';
      g.fillRect(x + 4, y - 26, 15, 32);
    }
  }
  g.restore();
  codeTexture.needsUpdate = true;
}

const scopeTexture = canvasTexture(512, 360, () => {});
function paintScope(t) {
  const g = scopeTexture.userData.context;
  const w = 512;
  const h = 360;
  g.fillStyle = '#04150e';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(93, 252, 141, 0.12)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= w; x += 51.2) {
    g.moveTo(x + 0.5, 0);
    g.lineTo(x + 0.5, h);
  }
  for (let y = 0; y <= h; y += 45) {
    g.moveTo(0, y + 0.5);
    g.lineTo(w, y + 0.5);
  }
  g.stroke();
  const sweep = 2; // seconds per screen; three sweeps a loop
  const pen = (wrap(t, sweep) / sweep) * w;
  const y = (x) => 220 - ecg(t - (pen - x) / w * sweep * (x <= pen ? 1 : 1) - (x > pen ? sweep : 0)) * 130;
  g.strokeStyle = '#5dfc8d';
  g.lineWidth = 3.2;
  g.lineJoin = 'round';
  for (const [a, b] of [
    [0, pen],
    [pen + 22, w],
  ]) {
    if (b - a < 2) continue;
    g.beginPath();
    g.moveTo(a, y(a));
    for (let x = a + 2; x <= b; x += 2) g.lineTo(x, y(x));
    g.stroke();
  }
  g.fillStyle = 'rgba(93, 252, 141, 0.8)';
  g.font = "500 22px Consolas, monospace";
  g.fillText('CH1  500 mV', 14, 30);
  g.fillText('70 bpm', w - 96, 30);
  scopeTexture.needsUpdate = true;
}

function softSpot(colour) {
  return canvasTexture(128, 128, (g, w, h) => {
    const light = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    light.addColorStop(0, colour);
    light.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = light;
    g.fillRect(0, 0, w, h);
  });
}
const steamTexture = softSpot('rgba(255,255,255,0.9)');

// ------------------------------------------------------------------------------------- scene

let width = RECORDING ? Number(params.get('w')) || 1280 : innerWidth;
let height = RECORDING ? Number(params.get('h')) || 600 : innerHeight;

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: RECORDING, powerPreference: 'high-performance' });
renderer.setPixelRatio(RECORDING ? 1 : Math.min(devicePixelRatio, 2));
renderer.setSize(width, height, RECORDING);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.localClippingEnabled = true;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(C.ink);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.32;

const camera = new THREE.PerspectiveCamera(27, width / height, 0.1, 100);
const LOOK = new THREE.Vector3(0.35, 2.1, -1.05);
const CAMERA_HOME = new THREE.Vector3(1.55, 3.75, 6.35);
const DEBUG_CAMERA = params.get('cam')?.split(',').map(Number);

function standard(colour, roughness = 0.6, metalness = 0, extra = {}) {
  return new THREE.MeshStandardMaterial({ color: colour, roughness, metalness, ...extra });
}
function glow(colour, intensity = 2) {
  return new THREE.MeshStandardMaterial({ color: '#000000', emissive: colour, emissiveIntensity: intensity, roughness: 0.4 });
}

const M = {
  wall: standard(C.wall, 0.95),
  floor: standard('#ffffff', 0.75, 0, { map: floorTexture }),
  slab: standard('#2a1e17', 0.8),
  wood: standard(C.wood, 0.55),
  woodDark: standard(C.woodDark, 0.6),
  steel: standard(C.steel, 0.3, 0.9),
  graphite: standard(C.graphite, 0.45, 0.2),
  black: standard(C.black, 0.5, 0.1),
  mat: standard('#3d5566', 0.85),
  coat: standard('#dddad3', 0.8),
  shirt: standard(C.shirt, 0.8),
  trousers: standard(C.trousers, 0.8),
  shoe: standard('#1c1512', 0.5),
  skin: standard(C.skin, 0.62),
  skinDark: standard('#93603f', 0.65),
  hair: standard('#120e0c', 0.48),
  beard: standard('#3a281e', 1.0),
  frame: standard('#2a2a2e', 0.3, 0.8),
  white: standard('#e9e7e2', 0.6),
  plant: standard('#3f8f4e', 0.7),
  plantDark: standard('#2c6b3a', 0.75),
  pot: standard('#c8714f', 0.8),
  red: standard('#d93a48', 0.45),
};

function add(parent, geometry, material, x = 0, y = 0, z = 0, options = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  if (options.rx) mesh.rotation.x = options.rx;
  if (options.ry) mesh.rotation.y = options.ry;
  if (options.rz) mesh.rotation.z = options.rz;
  if (options.scale) mesh.scale.set(...options.scale);
  mesh.castShadow = options.cast ?? true;
  mesh.receiveShadow = options.receive ?? true;
  parent.add(mesh);
  return mesh;
}
const box = (w, h, d, r = 0.02) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const cylinder = (top, bottom, h, segments = 24) => new THREE.CylinderGeometry(top, bottom, h, segments);
const ball = (r, segments = 24) => new THREE.SphereGeometry(r, segments, Math.round(segments * 0.75));

const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
function placeBetween(mesh, a, b) {
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(UP, tmp.copy(b).sub(a).normalize());
}
function limb(radius, a, b, material, parent = scene) {
  const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(radius, a.distanceTo(b), 6, 16), material);
  mesh.castShadow = mesh.receiveShadow = true;
  placeBetween(mesh, a, b);
  parent.add(mesh);
  return mesh;
}
function cable(points, radius, colour) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return add(scene, new THREE.TubeGeometry(curve, 64, radius, 8), standard(colour, 0.55));
}

// ----------------------------------------------------------------------------------- the room

const ROOM = { left: -5.2, right: 5.2, back: -3.0, front: 2.1, height: 4.7 };
add(scene, box(ROOM.right - ROOM.left + 0.3, 0.32, ROOM.front - ROOM.back + 0.3, 0.06), M.slab, 0, -0.17, (ROOM.front + ROOM.back) / 2);
const floor = add(scene, new THREE.PlaneGeometry(ROOM.right - ROOM.left, ROOM.front - ROOM.back), M.floor, 0, 0.002, (ROOM.front + ROOM.back) / 2, { rx: -Math.PI / 2, cast: false });
floor.receiveShadow = true;
add(scene, box(ROOM.right - ROOM.left + 0.3, ROOM.height, 0.25, 0.03), M.wall, 0, ROOM.height / 2, ROOM.back - 0.12);
add(scene, box(0.25, ROOM.height, ROOM.front - ROOM.back + 0.3, 0.03), M.wall, ROOM.left - 0.12, ROOM.height / 2, (ROOM.front + ROOM.back) / 2);

// A round rug under the stool
add(scene, cylinder(1.25, 1.25, 0.02, 64), standard('#25414a', 0.95), -0.3, 0.012, -1.45, { cast: false });

// RGB strip along the top of the walls, as in the real lab
const strip = add(scene, box(ROOM.right - ROOM.left, 0.05, 0.05, 0.02), glow(C.violet, 2.4), 0, ROOM.height - 0.12, ROOM.back + 0.05, { cast: false });
add(scene, box(0.05, 0.05, ROOM.front - ROOM.back, 0.02), glow(C.pink, 2.4), ROOM.left + 0.05, ROOM.height - 0.12, (ROOM.front + ROOM.back) / 2, { cast: false });
const violetWash = new THREE.PointLight(C.violet, 6, 7, 2);
violetWash.position.set(1.5, ROOM.height - 0.4, ROOM.back + 0.6);
const pinkWash = new THREE.PointLight(C.pink, 5, 6, 2);
pinkWash.position.set(ROOM.left + 0.6, ROOM.height - 0.5, -0.8);
scene.add(violetWash, pinkWash);

// Neon sign
const neonBoard = add(scene, box(3.4, 0.97, 0.04, 0.02), standard('#0d0e11', 0.95), 0.05, 3.16, ROOM.back + 0.04);
neonBoard.receiveShadow = false;
add(scene, new THREE.PlaneGeometry(3.3, 0.9), new THREE.MeshBasicMaterial({ map: neonTexture, color: new THREE.Color(1.8, 1.8, 1.8), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), 0.05, 3.16, ROOM.back + 0.07, { cast: false, receive: false });
const neonLight = new THREE.PointLight(C.coral, 5, 4, 2);
neonLight.position.set(0.05, 2.9, ROOM.back + 0.9);
scene.add(neonLight);

// Whiteboard
add(scene, box(1.8, 1.13, 0.05, 0.02), M.frame, -3.95, 2.45, ROOM.back + 0.03);
add(scene, new THREE.PlaneGeometry(1.71, 1.04), standard('#ffffff', 0.4, 0, { map: whiteboardTexture }), -3.95, 2.45, ROOM.back + 0.06, { cast: false });
add(scene, box(1.45, 0.04, 0.08, 0.01), M.frame, -3.95, 1.86, ROOM.back + 0.08);
for (const [x, colour] of [[-4.35, '#1f4fd1'], [-4.15, '#e0313d'], [-3.95, '#22252b']]) {
  add(scene, cylinder(0.022, 0.022, 0.16, 12), standard(colour, 0.5), x, 1.905, ROOM.back + 0.09, { rz: Math.PI / 2 });
}

// Pegboard with tools on the left wall
const peg = new THREE.Group();
peg.position.set(ROOM.left + 0.03, 2.35, -1.25);
peg.rotation.y = Math.PI / 2;
scene.add(peg);
add(peg, box(2.3, 1.5, 0.04, 0.01), standard('#ffffff', 0.85, 0, { map: pegboardTexture }), 0, 0, 0);
for (const [x, colour] of [[-0.85, '#e0313d'], [-0.65, '#1f4fd1'], [-0.45, '#ffd166']]) {
  add(peg, cylinder(0.035, 0.035, 0.22, 16), standard(colour, 0.5), x, 0.25, 0.06);
  add(peg, cylinder(0.008, 0.008, 0.28, 8), M.steel, x, -0.0, 0.06);
}
for (const [x, colour] of [[0.1, '#d93a48'], [0.38, '#202226'], [0.66, '#2b7de9']]) {
  add(peg, cylinder(0.12, 0.12, 0.09, 32), standard(colour, 0.6), x, 0.38, 0.09, { rx: Math.PI / 2 });
  add(peg, cylinder(0.045, 0.045, 0.1, 16), M.white, x, 0.38, 0.1, { rx: Math.PI / 2 });
}
add(peg, new THREE.TorusGeometry(0.13, 0.035, 12, 32), standard('#c9ced6', 0.35, 0.8), 0.2, -0.3, 0.07);
add(peg, box(0.55, 0.38, 0.02, 0.01), standard('#1d6b44', 0.5), 0.72, -0.3, 0.05);
const pliers = (x, y) => {
  add(peg, box(0.04, 0.34, 0.02, 0.01), standard('#e0313d', 0.5), x - 0.03, y, 0.06, { rz: 0.12 });
  add(peg, box(0.04, 0.34, 0.02, 0.01), standard('#e0313d', 0.5), x + 0.03, y, 0.06, { rz: -0.12 });
  add(peg, box(0.05, 0.14, 0.025, 0.01), M.steel, x, y + 0.22, 0.065);
};
pliers(-0.6, -0.35);
pliers(-0.35, -0.35);

// Shelf on the back wall, right
const shelfY = 2.78;
add(scene, box(2.6, 0.06, 0.42, 0.015), M.woodDark, 2.95, shelfY, ROOM.back + 0.21);
for (const x of [1.65, 3.85]) add(scene, box(0.04, 0.2, 0.3, 0.01), M.steel, x, shelfY - 0.12, ROOM.back + 0.16);
[
  [1.7, 0.42, '#ff5964'],
  [1.82, 0.36, '#2b3a55'],
  [1.93, 0.46, '#f8e9e0'],
  [2.04, 0.38, '#3f8f9e'],
  [2.15, 0.4, '#ffd166'],
].forEach(([x, h, colour]) => add(scene, box(0.1, h, 0.3, 0.01), standard(colour, 0.7), x, shelfY + 0.03 + h / 2, ROOM.back + 0.21));
// Drawer cabinet for components
add(scene, box(0.7, 0.5, 0.32, 0.02), standard('#cfd3d8', 0.5), 2.75, shelfY + 0.28, ROOM.back + 0.21);
for (let row = 0; row < 3; row++) {
  for (let col = 0; col < 3; col++) {
    add(scene, box(0.19, 0.12, 0.02, 0.01), standard(['#5ad7ff', '#ff5964', '#ffd166'][(row + col) % 3], 0.4, 0, { transparent: true, opacity: 0.8 }), 2.54 + col * 0.21, shelfY + 0.12 + row * 0.15, ROOM.back + 0.38);
  }
}
// A model heart on the shelf
const modelHeart = new THREE.Group();
modelHeart.position.set(3.55, shelfY + 0.22, ROOM.back + 0.22);
scene.add(modelHeart);
add(modelHeart, ball(0.15), M.red, 0, 0, 0, { scale: [1, 1.12, 0.9] });
add(modelHeart, ball(0.09), M.red, -0.08, 0.12, 0);
add(modelHeart, cylinder(0.035, 0.04, 0.16, 12), standard('#b52f3c', 0.5), 0.03, 0.2, 0, { rz: -0.3 });
add(modelHeart, cylinder(0.03, 0.035, 0.14, 12), standard('#3d64c9', 0.5), 0.1, 0.17, -0.02, { rz: -0.7 });
// Small plant on the shelf
add(scene, cylinder(0.09, 0.07, 0.16, 20), M.pot, 3.25, shelfY + 0.11, ROOM.back + 0.2);
for (let leaf = 0; leaf < 7; leaf++) {
  const angle = (leaf / 7) * TAU;
  add(scene, ball(0.07, 12), leaf % 2 ? M.plant : M.plantDark, 3.25 + Math.cos(angle) * 0.07, shelfY + 0.26 + (leaf % 3) * 0.03, ROOM.back + 0.2 + Math.sin(angle) * 0.06, { scale: [0.6, 1.4, 0.35], rz: Math.cos(angle) * 0.5, rx: Math.sin(angle) * 0.4 });
}

// Big plant in the corner
{
  const x = -4.45;
  const z = 1.25;
  add(scene, cylinder(0.32, 0.26, 0.55, 28), M.pot, x, 0.275, z);
  add(scene, cylinder(0.3, 0.3, 0.02, 28), standard('#3b2a1e', 1), x, 0.54, z, { cast: false });
  for (let leaf = 0; leaf < 14; leaf++) {
    const angle = (leaf / 14) * TAU * 1.618;
    const lift = 0.75 + (leaf % 5) * 0.16;
    const reach = 0.18 + (leaf % 4) * 0.08;
    add(scene, ball(0.16, 14), leaf % 2 ? M.plant : M.plantDark, x + Math.cos(angle) * reach, lift, z + Math.sin(angle) * reach, {
      scale: [0.55, 1.5, 0.28],
      rz: Math.cos(angle) * 0.7,
      rx: Math.sin(angle) * 0.7,
    });
  }
}

// ---------------------------------------------------------------------------------- the bench

const DESK = { x: 0, z: -0.75, y: 1.02, w: 4.6, d: 1.35 };
add(scene, box(DESK.w, 0.08, DESK.d, 0.02), M.wood, DESK.x, DESK.y - 0.04, DESK.z);
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    add(scene, box(0.07, DESK.y - 0.08, 0.07, 0.01), M.steel, DESK.x + sx * (DESK.w / 2 - 0.12), (DESK.y - 0.08) / 2, DESK.z + sz * (DESK.d / 2 - 0.1));
  }
}
add(scene, box(DESK.w - 0.24, 0.05, 0.06, 0.01), M.steel, DESK.x, 0.35, DESK.z - DESK.d / 2 + 0.1);
// ESD mat on the right
add(scene, box(1.75, 0.012, 1.05, 0.004), M.mat, 1.25, DESK.y + 0.006, DESK.z + 0.05, { cast: false });

const top = DESK.y + 0.012;

// Laptop: the keyboard faces him, the lid with its stickers faces us.
const laptop = new THREE.Group();
laptop.position.set(-0.3, DESK.y, -1.0);
scene.add(laptop);
add(laptop, box(0.98, 0.035, 0.66, 0.02), standard('#3a3e46', 0.35, 0.6), 0, 0.0175, 0);
add(laptop, new THREE.PlaneGeometry(0.86, 0.36), standard('#15161a', 0.6), 0, 0.036, -0.06, { rx: -Math.PI / 2, cast: false });
const lid = new THREE.Group();
lid.position.set(0, 0.035, 0.32);
lid.rotation.x = 0.26; // leans back towards him
laptop.add(lid);
add(lid, box(0.98, 0.64, 0.022, 0.02), standard('#3a3e46', 0.35, 0.6), 0, 0.32, 0);
add(lid, new THREE.PlaneGeometry(0.96, 0.62), standard('#ffffff', 0.45, 0.3, { map: stickerTexture }), 0, 0.32, 0.0115, { cast: false });
add(lid, new THREE.PlaneGeometry(0.9, 0.56), new THREE.MeshBasicMaterial({ color: '#9fd9ff', toneMapped: false }), 0, 0.33, -0.0115, { ry: Math.PI, cast: false });
const screenGlow = new THREE.SpotLight('#cde9ff', 2.2, 2.2, 0.36, 0.9, 2);
screenGlow.position.set(-0.3, DESK.y + 0.62, -0.95);
screenGlow.target.position.set(-0.3, DESK.y + 1.25, -1.6);
scene.add(screenGlow, screenGlow.target);

// The device on the mat, wired to three electrodes and to the laptop.
const device = new THREE.Group();
device.position.set(1.05, top, -0.5);
device.rotation.y = -0.25;
scene.add(device);
add(device, box(0.8, 0.035, 0.52, 0.01), standard('#ffffff', 0.6, 0.1, { map: pcbTexture }), 0, 0.02, 0);
add(device, box(0.24, 0.035, 0.18, 0.005), standard('#b8bcc4', 0.25, 0.9), -0.18, 0.055, -0.08); // radio module
add(device, box(0.13, 0.025, 0.13, 0.005), M.black, 0.12, 0.05, -0.1); // front-end chip
add(device, box(0.09, 0.02, 0.06, 0.004), M.black, 0.26, 0.048, 0.1);
add(device, cylinder(0.045, 0.045, 0.12, 20), standard('#2b5bd8', 0.4), 0.3, 0.1, -0.16);
add(device, box(0.2, 0.07, 0.07, 0.01), M.white, 0.27, 0.07, 0.2); // electrode header
add(device, box(0.1, 0.05, 0.12, 0.01), standard('#9aa0a8', 0.3, 0.8), -0.38, 0.06, 0.12); // USB-C
const heartLed = add(device, ball(0.02, 12), glow(C.coral, 0.4), 0.02, 0.05, 0.18, { cast: false });
const powerLed = add(device, ball(0.02, 12), glow(C.green, 1.6), -0.06, 0.05, 0.18, { cast: false });
const dataLed = add(device, ball(0.02, 12), glow(C.cyan, 0.4), 0.1, 0.05, 0.18, { cast: false });
device.updateMatrixWorld();
const header = new THREE.Vector3(0.27, 0.07, 0.24).applyMatrix4(device.matrixWorld);
const usb = new THREE.Vector3(-0.44, 0.06, 0.12).applyMatrix4(device.matrixWorld);
const pads = [
  [0.55, -0.02, C.coral],
  [1.0, 0.05, C.amber],
  [1.55, -0.12, C.green],
];
for (const [x, z, colour] of pads) {
  add(scene, cylinder(0.11, 0.11, 0.012, 32), standard('#bdb8b0', 0.8), x, top + 0.006, z, { cast: false });
  add(scene, cylinder(0.03, 0.03, 0.03, 16), M.steel, x, top + 0.02, z);
  cable(
    [
      [header.x, header.y, header.z],
      [(header.x + x) / 2, top + 0.12, (header.z + z) / 2 + 0.05],
      [x, top + 0.035, z],
    ],
    0.012,
    colour,
  );
}
cable(
  [
    [usb.x, usb.y, usb.z],
    [usb.x - 0.25, top + 0.03, usb.z + 0.1],
    [0.3, top + 0.02, -0.7],
    [0.2, top + 0.03, -0.95],
  ],
  0.014,
  '#2a2c31',
);

// Oscilloscope on the left, turned towards us
const scope = new THREE.Group();
scope.position.set(-1.65, top, -0.95);
scope.rotation.y = 0.3;
scene.add(scope);
add(scope, box(0.9, 0.6, 0.55, 0.05), standard('#c9ccd1', 0.45, 0.2), 0, 0.3, 0);
add(scope, box(0.86, 0.56, 0.02, 0.02), M.graphite, 0, 0.3, 0.27);
add(scope, new THREE.PlaneGeometry(0.5, 0.35), new THREE.MeshBasicMaterial({ map: scopeTexture, toneMapped: false }), -0.13, 0.33, 0.285, { cast: false });
for (let k = 0; k < 4; k++) {
  add(scope, cylinder(0.035, 0.035, 0.03, 20), M.black, 0.25 + (k % 2) * 0.12, 0.44 - Math.floor(k / 2) * 0.13, 0.29, { rx: Math.PI / 2 });
}
for (let k = 0; k < 5; k++) add(scope, box(0.06, 0.035, 0.02, 0.008), standard(k === 1 ? '#ffd166' : '#3a3e46', 0.5), -0.33 + k * 0.1, 0.1, 0.285);
add(scope, cylinder(0.022, 0.022, 0.04, 12), standard('#ffd166', 0.4), 0.37, 0.1, 0.29, { rx: Math.PI / 2 });

// Multimeter
const meter = new THREE.Group();
meter.position.set(-1.25, top, -0.25);
meter.rotation.set(0, -0.35, 0);
scene.add(meter);
add(meter, box(0.26, 0.06, 0.44, 0.03), standard('#ffc533', 0.5), 0, 0.03, 0);
add(meter, box(0.19, 0.012, 0.12, 0.005), standard('#a9b89b', 0.3), 0, 0.066, -0.11);
add(meter, cylinder(0.06, 0.06, 0.02, 24), M.black, 0, 0.07, 0.06);
cable([[-0.05 - 1.25, top + 0.07, -0.05], [-1.0, top + 0.02, 0.05], [-0.75, top + 0.02, -0.1]], 0.008, '#d93a48');

// Soldering station with a curl of smoke
const solder = new THREE.Group();
solder.position.set(2.05, top, -1.12);
solder.rotation.y = -0.4;
scene.add(solder);
add(solder, box(0.34, 0.18, 0.3, 0.03), standard('#2b2e34', 0.5), 0, 0.09, 0);
add(solder, new THREE.PlaneGeometry(0.16, 0.07), new THREE.MeshBasicMaterial({ color: '#ff8a4c', toneMapped: false }), 0, 0.12, 0.152, { cast: false });
add(solder, cylinder(0.05, 0.07, 0.14, 16), M.steel, 0.32, 0.07, 0.05);
const iron = add(solder, cylinder(0.022, 0.022, 0.42, 12), standard('#1d1f24', 0.5), 0.32, 0.26, 0.05, { rz: -0.55 });
add(solder, cylinder(0.004, 0.012, 0.09, 8), M.steel, 0.44, 0.08 + 0.36, 0.05, { rz: -0.55 });
iron.castShadow = true;

// Coffee mug
add(scene, cylinder(0.075, 0.07, 0.17, 24), standard('#f8e9e0', 0.5), 0.62, top + 0.085, -1.32);
add(scene, new THREE.TorusGeometry(0.045, 0.012, 10, 20), standard('#f8e9e0', 0.5), 0.70, top + 0.09, -1.32, { ry: Math.PI / 2 });
add(scene, cylinder(0.066, 0.066, 0.005, 24), standard('#3b2417', 0.3), 0.62, top + 0.165, -1.32, { cast: false });

// The warm light of a desk lamp just out of view
const lampHead = new THREE.Vector3(1.6, top + 1.25, -0.35);
const lamp = new THREE.SpotLight('#ffd7a3', 12, 4.5, 0.62, 0.65, 2);
lamp.position.set(lampHead.x, lampHead.y - 0.1, lampHead.z);
lamp.target.position.set(1.0, top, -0.45);
lamp.castShadow = true;
lamp.shadow.mapSize.set(1024, 1024);
lamp.shadow.bias = -0.0004;
lamp.shadow.radius = 4;
scene.add(lamp, lamp.target);

// 3D printer on a side table, printing a heart
const printer = new THREE.Group();
printer.position.set(3.3, 0, -1.85);
printer.rotation.y = -0.42;
scene.add(printer);
add(printer, box(1.1, 0.06, 0.9, 0.02), M.wood, 0, 0.9, 0);
for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(printer, box(0.06, 0.87, 0.06, 0.01), M.steel, sx * 0.48, 0.435, sz * 0.38);
add(printer, box(0.85, 0.1, 0.7, 0.02), M.graphite, 0, 0.98, 0);
add(printer, box(0.6, 0.025, 0.55, 0.01), standard('#191b1f', 0.4), 0, 1.045, 0);
for (const sx of [-1, 1]) add(printer, box(0.05, 0.95, 0.05, 0.01), M.black, sx * 0.4, 1.5, -0.25);
add(printer, box(0.85, 0.06, 0.06, 0.01), M.black, 0, 1.98, -0.25);
const gantry = add(printer, box(0.8, 0.045, 0.045, 0.01), M.black, 0, 1.45, -0.25);
const carriage = new THREE.Group();
printer.add(carriage);
add(carriage, box(0.12, 0.12, 0.1, 0.02), standard('#ff8a4c', 0.5), 0, 0, 0);
add(carriage, new THREE.ConeGeometry(0.025, 0.05, 12), M.steel, 0, -0.085, 0, { rx: Math.PI });
const nozzle = add(carriage, ball(0.012, 8), glow('#ff7a2e', 3), 0, -0.112, 0, { cast: false });
add(printer, new THREE.TorusGeometry(0.16, 0.07, 14, 32), standard(C.coral, 0.55), 0, 2.13, -0.25);
// the heart being printed, cut at the layer the nozzle has reached
const heartShape = new THREE.Shape();
heartShape.moveTo(25, 25);
heartShape.bezierCurveTo(25, 25, 20, 0, 0, 0);
heartShape.bezierCurveTo(-30, 0, -30, 35, -30, 35);
heartShape.bezierCurveTo(-30, 55, -10, 77, 25, 95);
heartShape.bezierCurveTo(60, 77, 80, 55, 80, 35);
heartShape.bezierCurveTo(80, 35, 80, 0, 50, 0);
heartShape.bezierCurveTo(35, 0, 25, 25, 25, 25);
const heartGeometry = new THREE.ExtrudeGeometry(heartShape, { depth: 18, bevelEnabled: true, bevelThickness: 6, bevelSize: 5, bevelSegments: 4, curveSegments: 24 });
heartGeometry.center();
const printClip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
const printedHeart = add(printer, heartGeometry, standard(C.coral, 0.5, 0, { clippingPlanes: [printClip], clipShadows: true }), 0, 1.06 + 0.16, 0, { rz: Math.PI, scale: [0.0034, 0.0034, 0.0034] });
printer.updateMatrixWorld();
const printTop = new THREE.Vector3(0, 1.06 + 0.24, 0).applyMatrix4(printer.matrixWorld).y;
printClip.constant = printTop;
const nozzleLight = new THREE.PointLight('#ff8a4c', 0.5, 0.8, 2);
scene.add(nozzleLight);

// --------------------------------------------------------------------------------- the engineer

const ME = { x: -0.3, z: -1.62 };
// Stool
add(scene, cylinder(0.3, 0.3, 0.07, 32), standard('#2b2e34', 0.6), ME.x, 0.72, ME.z - 0.02);
add(scene, cylinder(0.04, 0.04, 0.68, 12), M.steel, ME.x, 0.36, ME.z - 0.02);
add(scene, cylinder(0.28, 0.3, 0.04, 5), M.graphite, ME.x, 0.03, ME.z - 0.02);

const V = (x, y, z) => new THREE.Vector3(ME.x + x, y, ME.z + z);

// Legs, sitting
for (const side of [-1, 1]) {
  const hip = V(side * 0.15, 0.86, 0.02);
  const knee = V(side * 0.18, 0.84, 0.5);
  const ankle = V(side * 0.19, 0.13, 0.56);
  limb(0.1, hip, knee, M.trousers);
  limb(0.085, knee, ankle, M.trousers);
  add(scene, box(0.15, 0.09, 0.28, 0.04), M.shoe, ankle.x, 0.05, ankle.z + 0.06);
}

// Torso: dark shirt inside an open lab coat
const torso = new THREE.Group();
torso.position.set(ME.x, 0.86, ME.z);
torso.rotation.x = 0.12;
scene.add(torso);
add(torso, new THREE.CapsuleGeometry(0.25, 0.42, 6, 20), M.shirt, 0, 0.42, 0, { scale: [1, 1, 0.82] });
const coatShell = new THREE.CylinderGeometry(0.27, 0.36, 0.86, 40, 1, true, 0.34, TAU - 0.68);
add(torso, coatShell, standard('#dddad3', 0.8, 0, { side: THREE.DoubleSide }), 0, 0.36, 0, { scale: [1, 1, 0.86] });
add(torso, ball(0.28, 28), M.coat, 0, 0.74, 0, { scale: [1.05, 0.4, 0.84] });
// lapels
for (const side of [-1, 1]) add(torso, box(0.075, 0.3, 0.015, 0.006), standard('#cfccc4', 0.8), side * 0.095, 0.6, 0.212, { rz: side * -0.38, ry: side * 0.42 });
for (let k = 0; k < 3; k++) add(torso, ball(0.012, 8), standard('#2c2e33', 0.4), 0, 0.5 - k * 0.11, 0.215, { cast: false });
// chest pocket with pens
add(torso, box(0.12, 0.13, 0.02, 0.01), M.coat, -0.15, 0.55, 0.225, { ry: -0.25 });
add(torso, cylinder(0.012, 0.012, 0.12, 8), standard('#1f4fd1', 0.4), -0.17, 0.62, 0.228);
add(torso, cylinder(0.012, 0.012, 0.11, 8), standard(C.coral, 0.4), -0.13, 0.615, 0.23);
add(torso, cylinder(0.11, 0.12, 0.08, 20), M.coat, 0, 0.82, -0.01); // collar
torso.updateMatrixWorld();

// Head on a neck, turned with a pivot so he can look down at the screen and up at the hologram
const neckBase = new THREE.Vector3(0, 0.86, 0).applyMatrix4(torso.matrixWorld);
add(scene, cylinder(0.075, 0.085, 0.16, 16), M.skin, neckBase.x, neckBase.y + 0.05, neckBase.z);
const head = new THREE.Group();
head.position.set(neckBase.x, neckBase.y + 0.1, neckBase.z + 0.01);
head.rotation.order = 'YXZ';
scene.add(head);
const skull = add(head, ball(0.27, 40), M.skin, 0, 0.25, 0.02, { scale: [1, 1.1, 1.02] });
add(head, ball(0.07, 16), M.skin, -0.27, 0.23, 0.0, { scale: [0.45, 1, 0.7] });
add(head, ball(0.07, 16), M.skin, 0.27, 0.23, 0.0, { scale: [0.45, 1, 0.7] });
add(head, ball(0.045, 16), M.skinDark, 0, 0.2, 0.29, { scale: [0.9, 1, 1.1] }); // nose
// short beard and moustache
add(head, new THREE.SphereGeometry(0.276, 40, 24, Math.PI / 2 - 1.15, 2.3, 2.16, 0.82), M.beard, 0, 0.25, 0.02, { scale: [1, 1.1, 1.03] });
add(head, new THREE.CapsuleGeometry(0.016, 0.09, 4, 8), M.beard, 0, 0.142, 0.268, { rz: Math.PI / 2 });
// eyes, brows and glasses
const eyes = [];
for (const side of [-1, 1]) {
  eyes.push(add(head, ball(0.028, 12), standard('#0a0807', 0.3), side * 0.095, 0.27, 0.262, { scale: [1, 0.75, 0.6], cast: false }));
  add(head, new THREE.CapsuleGeometry(0.014, 0.08, 4, 8), M.hair, side * 0.1, 0.345, 0.262, { rz: Math.PI / 2 + side * 0.12, cast: false });
  add(head, new THREE.TorusGeometry(0.066, 0.0065, 8, 32), M.frame, side * 0.1, 0.27, 0.3, { cast: false, scale: [1.1, 0.85, 1] });
  add(head, new THREE.CircleGeometry(0.064, 24), new THREE.MeshStandardMaterial({ color: '#bfe6ff', transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0.5, emissive: '#5ad7ff', emissiveIntensity: 0.25 }), side * 0.1, 0.27, 0.302, { cast: false, scale: [1.1, 0.85, 1] });
  add(head, new THREE.CylinderGeometry(0.005, 0.005, 0.27, 6), M.frame, side * 0.2, 0.28, 0.17, { rx: Math.PI / 2, cast: false });
}
add(head, new THREE.CylinderGeometry(0.005, 0.005, 0.06, 6), M.frame, 0, 0.275, 0.305, { rz: Math.PI / 2, cast: false });
// hair: a cap and a swept-up quiff
add(head, new THREE.SphereGeometry(0.288, 40, 24, 0, TAU, 0, 1.3), M.hair, 0, 0.29, -0.035, { scale: [1.05, 1.1, 1.07], rx: -0.42 });
// the swept-up quiff: clumps rising at the front and sweeping back
[
  [0.0, 0.56, 0.14, 0.13, [1.35, 0.85, 0.9], -0.9, 0],
  [-0.12, 0.55, 0.1, 0.11, [1.0, 0.85, 1.0], -0.8, 0.25],
  [0.12, 0.545, 0.1, 0.11, [1.0, 0.85, 1.0], -0.8, -0.25],
  [-0.05, 0.61, 0.04, 0.12, [1.2, 0.75, 1.1], -0.6, 0.1],
  [0.07, 0.6, 0.03, 0.12, [1.1, 0.75, 1.1], -0.6, -0.1],
  [0.0, 0.6, -0.08, 0.14, [1.35, 0.7, 1.2], -0.3, 0],
  [-0.17, 0.5, -0.02, 0.1, [0.8, 0.8, 1.3], -0.3, 0.4],
  [0.17, 0.5, -0.02, 0.1, [0.8, 0.8, 1.3], -0.3, -0.4],
  [0.0, 0.52, -0.2, 0.15, [1.25, 0.75, 1.0], 0.2, 0],
].forEach(([x, y, z, r, scale, rx, rz]) => add(head, ball(r, 20), M.hair, x, y, z, { scale, rx, rz }));

// Arms: shoulders, elbows found with a little two-bone solver, hands on the keyboard
const UPPER = 0.4;
const LOWER = 0.38;
const arms = [-1, 1].map((side) => {
  const shoulder = new THREE.Vector3(side * 0.31, 0.72, 0.02).applyMatrix4(torso.matrixWorld);
  add(scene, ball(0.088, 20), M.coat, shoulder.x, shoulder.y - 0.01, shoulder.z);
  const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.078, UPPER, 6, 16), M.coat);
  const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, LOWER, 6, 16), M.coat);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.05, 16), M.white);
  const hand = new THREE.Mesh(ball(0.07, 18), M.skin);
  hand.scale.set(0.85, 0.5, 1.15);
  for (const mesh of [upper, lower, cuff, hand]) {
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  return {
    side,
    shoulder,
    upper,
    lower,
    cuff,
    hand,
    rest: new THREE.Vector3(laptop.position.x + side * 0.17, DESK.y + 0.1, -1.24),
    phase: side > 0 ? 0 : Math.PI * 0.85,
    pole: new THREE.Vector3(side * 1, -0.6, -0.8).normalize(),
  };
});

const elbow = new THREE.Vector3();
const wristTarget = new THREE.Vector3();
const bend = new THREE.Vector3();
const toWrist = new THREE.Vector3();
function solveArm(arm, wrist) {
  toWrist.copy(wrist).sub(arm.shoulder);
  const distance = clamp(toWrist.length(), Math.abs(UPPER - LOWER) + 0.01, UPPER + LOWER - 0.01);
  toWrist.normalize();
  const along = (UPPER * UPPER - LOWER * LOWER + distance * distance) / (2 * distance);
  const out = Math.sqrt(Math.max(UPPER * UPPER - along * along, 0));
  bend.copy(arm.pole).addScaledVector(toWrist, -arm.pole.dot(toWrist)).normalize();
  elbow.copy(arm.shoulder).addScaledVector(toWrist, along).addScaledVector(bend, out);
  placeBetween(arm.upper, arm.shoulder, elbow);
  placeBetween(arm.lower, elbow, wrist);
  placeBetween(arm.cuff, elbow.clone().lerp(wrist, 0.93), wrist);
  arm.hand.position.copy(wrist).addScaledVector(tmp.copy(wrist).sub(elbow).normalize(), 0.06);
  arm.hand.quaternion.copy(arm.lower.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
}

// ------------------------------------------------------------------------------ the holograms

// Code, rising from the laptop
const codePanel = add(scene, new THREE.PlaneGeometry(1.45, 0.906), new THREE.MeshBasicMaterial({ map: codeTexture, color: new THREE.Color(1.6, 1.6, 1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), -1.32, 2.4, -1.0, { cast: false, receive: false });
codePanel.lookAt(CAMERA_HOME.clone().add(new THREE.Vector3(-1.5, 0, 0)));

// The patch he is designing, assembling and coming apart above the projector
const projector = new THREE.Group();
projector.position.set(1.7, top, -1.0);
scene.add(projector);
add(projector, cylinder(0.13, 0.15, 0.06, 32), M.graphite, 0, 0.03, 0);
add(projector, cylinder(0.09, 0.09, 0.012, 32), glow(C.cyan, 2.5), 0, 0.066, 0, { cast: false });
const beamTexture = canvasTexture(64, 256, (g, w, h) => {
  const fade = g.createLinearGradient(0, 0, 0, h);
  fade.addColorStop(0, 'rgba(90,215,255,0)');
  fade.addColorStop(0.6, 'rgba(90,215,255,0.5)');
  fade.addColorStop(1, 'rgba(90,215,255,1)');
  g.fillStyle = fade;
  g.fillRect(0, 0, w, h);
});
add(projector, new THREE.CylinderGeometry(0.55, 0.09, 0.98, 40, 1, true), new THREE.MeshBasicMaterial({ map: beamTexture, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), 0, 0.555, 0, { cast: false, receive: false });

const hologram = new THREE.Group();
hologram.position.set(1.7, top + 1.1, -1.0);
scene.add(hologram);
const holoLine = new THREE.LineBasicMaterial({ color: new THREE.Color(C.cyan).multiplyScalar(2.2), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
const holoFill = (colour, opacity = 0.12) => new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(1.6), transparent: true, opacity: opacity * 1.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
function holo(geometry, fillColour = C.cyan, fillOpacity = 0.1) {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, holoFill(fillColour, fillOpacity)));
  group.add(new THREE.LineSegments(geometry.type === 'SphereGeometry' ? new THREE.WireframeGeometry(geometry) : new THREE.EdgesGeometry(geometry, 20), holoLine));
  hologram.add(group);
  return group;
}
const layers = [
  { mesh: holo(new THREE.SphereGeometry(0.46, 24, 8, 0, TAU, 0, 0.62), C.cyan, 0.06), rest: 0.1, spread: 0.17 },
  { mesh: (() => {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(new THREE.CircleGeometry(0.42, 48), new THREE.MeshBasicMaterial({ map: hologramBoardTexture, color: new THREE.Color(2.2, 2.2, 2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })));
      group.children[0].rotation.x = -Math.PI / 2;
      hologram.add(group);
      return group;
    })(), rest: 0.06, spread: 0.18 },
  { mesh: holo(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 24), C.amber, 0.14), rest: 0.0, spread: -0.12 },
  { mesh: holo(new THREE.CylinderGeometry(0.46, 0.44, 0.05, 48), C.cyan, 0.06), rest: -0.05, spread: -0.2 },
];
for (let k = 0; k < 4; k++) {
  const angle = (k / 4) * TAU + Math.PI / 4;
  const electrode = holo(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 20), C.green, 0.18);
  electrode.userData.angle = angle;
  layers.push({ mesh: electrode, rest: -0.08, spread: -0.3, electrode: true });
}
const holoLabel = canvasTexture(512, 96, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(90, 215, 255, 0.95)';
  g.font = "600 40px 'Mona Sans'";
  g.textAlign = 'center';
  g.letterSpacing = '6px';
  g.fillText('ECG PATCH · REV C', w / 2, 60);
});
const label = add(scene, new THREE.PlaneGeometry(0.8, 0.15), new THREE.MeshBasicMaterial({ map: holoLabel, color: new THREE.Color(1.5, 1.5, 1.5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), 1.7, top + 1.98, -1.0, { cast: false, receive: false });
label.lookAt(CAMERA_HOME);
label.visible = false;
const holoLight = new THREE.PointLight(C.cyan, 2.5, 2.5, 2);
holoLight.position.set(1.7, top + 1.4, -0.8);
scene.add(holoLight);

// Steam from the mug and smoke from the iron
const puffs = [];
function addPuffs(origin, count, rise, spread, opacity) {
  for (let k = 0; k < count; k++) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTexture, transparent: true, depthWrite: false, opacity: 0 }));
    sprite.position.copy(origin);
    scene.add(sprite);
    puffs.push({ sprite, origin: origin.clone(), offset: k / count, rise, spread, opacity, seed: k * 1.7 });
  }
}
addPuffs(new THREE.Vector3(0.62, top + 0.2, -1.32), 7, 0.55, 0.06, 0.22);
solder.updateMatrixWorld();
addPuffs(new THREE.Vector3(0.44, 0.47, 0.05).applyMatrix4(solder.matrixWorld), 5, 0.4, 0.04, 0.16);


// Sparks rising around the hologram, and dust turning in the lamp light
const dotTexture = softSpot('rgba(255,255,255,1)');
function drift(count, colour, size, placeAt) {
  const positions = new Float32Array(count * 3);
  const colours = new Float32Array(count * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const points = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({ size, map: dotTexture, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
  );
  points.frustumCulled = false;
  scene.add(points);
  const seeds = Array.from({ length: count }, () => [random(), random(), random(), random()]);
  return { points, positions, colours, seeds, colour: new THREE.Color(colour), placeAt };
}
const sparks = drift(46, C.cyan, 0.045, (seed, t, out) => {
  const phase = wrap(t / LOOP * (1 + Math.floor(seed[3] * 2)) + seed[0], 1);
  const angle = seed[1] * TAU + phase * 2.2;
  const radius = 0.15 + seed[2] * 0.45;
  out.set(1.7 + Math.cos(angle) * radius, top + 0.35 + phase * 1.4, -1.0 + Math.sin(angle) * radius);
  return Math.sin(phase * Math.PI) * 1.6;
});
const dust = drift(60, '#ffd7a3', 0.028, (seed, t, out) => {
  const angle = seed[0] * TAU + (TAU * t) / LOOP * (seed[3] > 0.5 ? 1 : -1);
  out.set(1.05 + Math.cos(angle) * (0.2 + seed[1] * 0.6), top + 0.25 + seed[2] * 1.1 + 0.05 * Math.sin(angle * 2), -0.45 + Math.sin(angle) * 0.35);
  return 0.35 + 0.35 * Math.sin(angle * 3 + seed[1] * 6);
});
const driftPoint = new THREE.Vector3();
function updateDrift(cloud, t) {
  cloud.seeds.forEach((seed, index) => {
    const brightness = cloud.placeAt(seed, t, driftPoint);
    cloud.positions.set([driftPoint.x, driftPoint.y, driftPoint.z], index * 3);
    cloud.colours.set([cloud.colour.r * brightness, cloud.colour.g * brightness, cloud.colour.b * brightness], index * 3);
  });
  cloud.points.geometry.attributes.position.needsUpdate = true;
  cloud.points.geometry.attributes.color.needsUpdate = true;
}

// ----------------------------------------------------------------------------------- light

scene.add(new THREE.HemisphereLight('#9fb4ff', '#2a1d16', 0.35));
const key = new THREE.DirectionalLight('#ffe9d6', 1.9);
key.position.set(4.5, 8, 6.5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -6;
key.shadow.camera.right = 6;
key.shadow.camera.top = 6;
key.shadow.camera.bottom = -3;
key.shadow.camera.near = 1;
key.shadow.camera.far = 25;
key.shadow.bias = -0.0005;
key.shadow.normalBias = 0.02;
key.shadow.radius = 3;
scene.add(key);
const fill = new THREE.DirectionalLight('#8fa9ff', 0.35);
fill.position.set(-6, 4, 5);
scene.add(fill);

// ------------------------------------------------------------------------------ post-processing

const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, strength: { value: 0.5 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float strength; varying vec2 vUv;
    void main() {
      vec4 colour = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5; d.x *= 1.4;
      colour.rgb *= mix(1.0 - strength, 1.0, smoothstep(0.85, 0.3, length(d)));
      gl_FragColor = colour;
    }`,
};
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.7, 0.45, 1.12);
composer.addPass(bloom);
composer.addPass(new ShaderPass(VignetteShader));
composer.addPass(new OutputPass());

// ----------------------------------------------------------------------------------- framing

function frameScene() {
  camera.aspect = width / height;
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const needWidth = 7.4; // the bench, the printer and the holograms
  const needHeight = 3.5;
  const base = CAMERA_HOME.distanceTo(LOOK);
  const distance = Math.max(needHeight / (2 * tan), needWidth / (2 * tan * camera.aspect), base * 0.6);
  camera.userData.distance = distance;
  camera.position.copy(LOOK).add(CAMERA_HOME.clone().sub(LOOK).setLength(distance));
  camera.lookAt(LOOK);
  if (DEBUG_CAMERA) {
    camera.position.set(DEBUG_CAMERA[0], DEBUG_CAMERA[1], DEBUG_CAMERA[2]);
    camera.lookAt(DEBUG_CAMERA[3], DEBUG_CAMERA[4], DEBUG_CAMERA[5]);
    camera.fov = DEBUG_CAMERA[6] || camera.fov;
  }
  camera.updateProjectionMatrix();
}

function resize() {
  width = document.documentElement.clientWidth || innerWidth;
  height = document.documentElement.clientHeight || innerHeight;
  renderer.setSize(width, height, false);
  composer.setSize(width, height);
  frameScene();
}

// -------------------------------------------------------------------------------------- motion

function animate(t) {
  t = wrap(t);
  const glance = glanceAt(t);
  const typing = 1 - glance;

  head.rotation.x = 0.3 - 0.4 * glance;
  head.rotation.y = 0.5 * glance;
  head.rotation.z = 0.04 * Math.sin((TAU * t) / LOOP);
  const blink = Math.max(span(t, 1.1, 1.26, 0.05), span(t, 4.7, 4.86, 0.05));
  for (const eye of eyes) eye.scale.y = 0.75 * (1 - 0.9 * blink);
  torso.scale.set(1, 1 + 0.008 * Math.sin((TAU * 2 * t) / LOOP), 1);

  for (const arm of arms) {
    const tap = typing * Math.max(0, Math.sin(TAU * 7 * t + arm.phase)) ** 4;
    const drift = 0.03 * Math.sin((TAU * 3 * t) / LOOP + arm.side);
    wristTarget.copy(arm.rest);
    wristTarget.x += arm.side * 0.02 * glance + drift * typing;
    wristTarget.y += 0.03 * tap + 0.03 * glance;
    wristTarget.z += -0.07 * glance + 0.01 * tap;
    solveArm(arm, wristTarget);
  }

  paintCode(t);
  paintScope(t);

  const beat = heartbeat(t);
  heartLed.material.emissiveIntensity = 0.3 + 5 * beat;
  dataLed.material.emissiveIntensity = Math.sin((TAU * 18 * t) / LOOP) > 0.55 ? 3 : 0.3;
  powerLed.material.emissiveIntensity = 1.6;

  // The patch comes apart and goes back together; it turns a quarter, which looks the same.
  hologram.rotation.y = (Math.PI / 2) * (t / LOOP);
  const open = 0.5 - 0.5 * Math.cos((TAU * t) / LOOP);
  for (const layer of layers) {
    const y = layer.rest + layer.spread * open;
    if (layer.electrode) layer.mesh.position.set(Math.cos(layer.mesh.userData.angle) * 0.3, y, Math.sin(layer.mesh.userData.angle) * 0.3);
    else layer.mesh.position.set(0, y, 0);
  }
  holoLight.intensity = 2.2 + 0.6 * beat;

  // Printer: the nozzle traces the layer it is on.
  const px = 0.16 * Math.sin((TAU * 3 * t) / LOOP);
  const pz = 0.1 * Math.sin((TAU * 2 * t) / LOOP + 0.6);
  carriage.position.set(px, 1.45, pz + 0.0);
  gantry.position.z = pz - 0.0;
  gantry.position.y = 1.45;
  nozzle.material.emissiveIntensity = 2.5 + Math.sin((TAU * 6 * t) / LOOP);
  nozzle.getWorldPosition(nozzleLight.position);

  for (const puff of puffs) {
    const phase = wrap(t / LOOP * 2 + puff.offset, 1);
    puff.sprite.position.set(
      puff.origin.x + Math.sin(phase * 5 + puff.seed) * puff.spread,
      puff.origin.y + phase * puff.rise,
      puff.origin.z + Math.cos(phase * 4 + puff.seed) * puff.spread * 0.6,
    );
    const size = 0.05 + phase * 0.16;
    puff.sprite.scale.set(size, size, size);
    puff.sprite.material.opacity = Math.sin(phase * Math.PI) * puff.opacity;
  }
}

function render(t) {
  animate(t);
  updateDrift(sparks, wrap(t));
  updateDrift(dust, wrap(t));
  composer.render();
}

// ------------------------------------------------------------------------------------ running

async function loadFonts() {
  const faces = [
    new FontFace('Anybody', 'url(./fonts/Anybody-Title.ttf)'),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-Regular.ttf)', { weight: '400' }),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-Medium.ttf)', { weight: '500' }),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-SemiBold.ttf)', { weight: '600' }),
  ];
  for (const face of faces) document.fonts.add(await face.load());
  for (const texture of [floorTexture, pegboardTexture, whiteboardTexture, neonTexture, stickerTexture, pcbTexture, hologramBoardTexture, beamTexture, holoLabel, steamTexture, dotTexture]) {
    texture.userData.paint();
  }
}

async function record() {
  const frames = Number(params.get('frames')) || 120;
  const fps = Number(params.get('fps')) || 20;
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
  addEventListener('pointermove', (event) => pointer.set(event.clientX / innerWidth - 0.5, event.clientY / innerHeight - 0.5));
  addEventListener('resize', resize);
  resize();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const spherical = new THREE.Spherical().setFromVector3(CAMERA_HOME.clone().sub(LOOK));
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    const sway = still ? 0 : 1;
    const goal = new THREE.Spherical(
      camera.userData.distance,
      spherical.phi + sway * (pointer.y * 0.18 + 0.02 * Math.sin(t * 0.2)),
      spherical.theta + sway * (pointer.x * 0.5 + 0.05 * Math.sin(t * 0.13)),
    );
    const position = new THREE.Vector3().setFromSpherical(goal).add(LOOK);
    camera.position.lerp(position, 0.05);
    camera.lookAt(LOOK);
    render(t);
  });
}

await loadFonts();
frameScene();
if (RECORDING) await record();
else live();
