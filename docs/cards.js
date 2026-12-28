// Three.js cards for the projects on the profile. cards.html?card=<id> builds one scene;
// scripts/build_cards.py films it and writes the title and text underneath.
// Every motion repeats every LOOP seconds, so one recorded loop plays without a seam.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

const params = new URLSearchParams(location.search);
const CARD = params.get('card') || 'biosim';
const RECORDING = params.has('record');
const W = Number(params.get('w')) || 720;
const H = Number(params.get('h')) || 480;

const LOOP = 4;
const TAU = Math.PI * 2;
const wrap = (t, period = 1) => ((t % period) + period) % period;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const smooth = (a, b, x) => {
  const k = clamp((x - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const cycle = (t, times = 1) => 0.5 - 0.5 * Math.cos((TAU * times * t) / LOOP); // 0 → 1 → 0

const P = {
  ink: '#060304',
  ivory: '#f8e9e0',
  coral: '#ff5964',
  brain: '#a8c0ff',
  peach: '#ffc48c',
  lime: '#9fdf2f',
  biosim: '#ffb0a4',
  orange: '#ff8f73',
  cyan: '#5ad7ff',
  pink: '#ff7ad9',
  amber: '#ffd166',
  green: '#5dfc8d',
  clay: '#d9cfc7',
};

// ----------------------------------------------------------------------------- body signals
// u is time in heartbeats: everything below repeats every beat or every two.

const WAVES = [
  [0.13, 0.2, 0.03],
  [-0.11, 0.352, 0.01],
  [1.0, 0.38, 0.012],
  [-0.25, 0.408, 0.012],
  [0.31, 0.64, 0.05],
];
const perBeat = (u, shape) => {
  const p = wrap(u);
  return shape(p - 1) + shape(p) + shape(p + 1);
};
const ecg = (u) => perBeat(u, (p) => WAVES.reduce((sum, [a, c, w]) => sum + a * Math.exp(-((p - c) ** 2) / (2 * w * w)), 0));
const ppg = (u) => perBeat(u, (p) => Math.exp(-(((p - 0.55) / 0.09) ** 2)) + 0.36 * Math.exp(-(((p - 0.8) / 0.1) ** 2)));
const pcg = (u) => perBeat(u, (p) => (Math.exp(-(((p - 0.42) / 0.025) ** 2)) + 0.7 * Math.exp(-(((p - 0.72) / 0.022) ** 2)))) * Math.sin(TAU * 34 * u);
const eeg = (u) => 0.36 * Math.sin(TAU * 5 * u) + 0.22 * Math.sin(TAU * 9 * u + 1) + 0.12 * Math.sin(TAU * 17 * u + 2);
const emg = (u) => perBeat(u, (p) => Math.exp(-(((p - 0.5) / 0.16) ** 2))) * (0.6 * Math.sin(TAU * 41 * u) + 0.4 * Math.sin(TAU * 67 * u + 1));
const resp = (u) => 0.55 * Math.sin((TAU * u) / 2);
const NOISE = [
  [7, 0.3, 0.4],
  [13, 0.2, 1.9],
  [23, 0.16, 0.7],
  [37, 0.12, 2.6],
  [59, 0.1, 4.1],
];
const noise = (u) => NOISE.reduce((sum, [k, a, p]) => sum + a * Math.sin((TAU * k * u) / 2 + p), 0);
const BEATS_PER_LOOP = 4; // 60 a minute on the cards
const beatGlow = (t) => Math.exp(-wrap((t / LOOP) * BEATS_PER_LOOP - 0.38) / 0.1);

// ----------------------------------------------------------------------------------- canvas

const paints = [];
function canvasTexture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  paints.push(() => {
    paint(canvas.getContext('2d'), width, height);
    texture.needsUpdate = true;
  });
  return texture;
}
function softSpot(colour, alpha = 1) {
  return canvasTexture(256, 256, (g, w, h) => {
    const c = new THREE.Color(colour);
    const rgb = `${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}`;
    const light = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    light.addColorStop(0, `rgba(${rgb}, ${alpha})`);
    light.addColorStop(0.45, `rgba(${rgb}, ${alpha * 0.3})`);
    light.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = light;
    g.fillRect(0, 0, w, h);
  });
}
let seed = 5;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ----------------------------------------------------------------------------------- scene

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: RECORDING });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(P.ink);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.4;
const camera = new THREE.PerspectiveCamera(32, W / H, 0.05, 60);

const standard = (colour, roughness = 0.5, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color: colour, roughness, metalness, ...extra });
const glowing = (colour, intensity = 2.2) => new THREE.MeshStandardMaterial({ color: '#000000', emissive: colour, emissiveIntensity: intensity, roughness: 0.4 });
const holoFill = (colour, opacity = 0.18) =>
  new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(1.6), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
const holoLines = (colour, strength = 2.2) =>
  new THREE.LineBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(strength), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });

function add(parent, geometry, material, x = 0, y = 0, z = 0, options = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(options.rx || 0, options.ry || 0, options.rz || 0);
  if (options.scale) mesh.scale.set(...options.scale);
  mesh.castShadow = options.cast ?? true;
  mesh.receiveShadow = options.receive ?? true;
  parent.add(mesh);
  return mesh;
}
const rbox = (w, h, d, r = 0.03) => new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
const cylinder = (top, bottom, h, segments = 32) => new THREE.CylinderGeometry(top, bottom, h, segments);
const ball = (r, segments = 32) => new THREE.SphereGeometry(r, segments, Math.round(segments * 0.75));

function hologram(parent, geometry, colour, fill = 0.14) {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, holoFill(colour, fill)));
  const edges = geometry.type === 'SphereGeometry' || geometry.type === 'IcosahedronGeometry' ? new THREE.WireframeGeometry(geometry) : new THREE.EdgesGeometry(geometry, 18);
  group.add(new THREE.LineSegments(edges, holoLines(colour)));
  parent.add(group);
  return group;
}

// A glowing line whose points are set every frame.
function trace(colour, pixels = 3, count = 240, parent = scene) {
  const geometry = new LineGeometry();
  const positions = new Float32Array(count * 3);
  const colours = new Float32Array(count * 3);
  geometry.setPositions(positions);
  geometry.setColors(colours);
  const material = new LineMaterial({ color: 0xffffff, linewidth: pixels, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  material.resolution.set(W, H);
  const line = new Line2(geometry, material);
  line.frustumCulled = false;
  parent.add(line);
  const base = new THREE.Color(colour).multiplyScalar(1.7);
  const point = new THREE.Vector3();
  return {
    line,
    set(place) {
      for (let i = 0; i < count; i++) {
        const brightness = place(i / (count - 1), point);
        positions[i * 3] = point.x;
        positions[i * 3 + 1] = point.y;
        positions[i * 3 + 2] = point.z;
        colours[i * 3] = base.r * brightness;
        colours[i * 3 + 1] = base.g * brightness;
        colours[i * 3 + 2] = base.b * brightness;
      }
      geometry.setPositions(positions);
      geometry.setColors(colours);
    },
  };
}
const ends = (s, inner = 0.08, outer = 0.12) => smooth(0, inner, s) * (1 - smooth(1 - outer, 1, s));

// The stage every card shares: a glow behind, a pedestal, the same lights.
function stage(accent, { pedestal = true, grid = false, glowY = 0.9 } = {}) {
  add(scene, new THREE.PlaneGeometry(7, 4.2), new THREE.MeshBasicMaterial({ map: softSpot(accent, 0.028), transparent: true, depthWrite: false, toneMapped: false }), 0, glowY, -3, { cast: false, receive: false });
  if (pedestal) {
    add(scene, cylinder(1.2, 1.24, 0.12, 96), standard('#1b1a1e', 0.35, 0.3), 0, -0.06, 0, { cast: false });
    add(scene, new THREE.TorusGeometry(1.215, 0.012, 8, 160), glowing(accent, 2.4), 0, 0.0, 0, { rx: Math.PI / 2, cast: false });
    add(scene, new THREE.PlaneGeometry(5, 5), new THREE.MeshBasicMaterial({ map: softSpot(accent, 0.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.12, toneMapped: false }), 0, -0.13, 0, { rx: -Math.PI / 2, cast: false, receive: false });
  }
  if (grid) {
    const texture = canvasTexture(1024, 1024, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      const c = new THREE.Color(accent);
      g.strokeStyle = `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, 0.35)`;
      g.lineWidth = 2;
      g.beginPath();
      for (let x = 0; x <= w; x += 64) {
        g.moveTo(x, 0);
        g.lineTo(x, h);
      }
      for (let y = 0; y <= h; y += 64) {
        g.moveTo(0, y);
        g.lineTo(w, y);
      }
      g.stroke();
      g.globalCompositeOperation = 'destination-in';
      const fade = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      fade.addColorStop(0, 'rgba(0,0,0,1)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fade;
      g.fillRect(0, 0, w, h);
    });
    add(scene, new THREE.PlaneGeometry(6, 6), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 0.5 }), 0, 0, 0, { rx: -Math.PI / 2, cast: false });
  }
  scene.add(new THREE.HemisphereLight('#a9b8ff', '#2a1d16', 0.45));
  const key = new THREE.DirectionalLight('#fff0e4', 2.2);
  key.position.set(3, 5, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -3;
  key.shadow.camera.right = key.shadow.camera.top = 3;
  key.shadow.bias = -0.0005;
  key.shadow.radius = 4;
  const rim = new THREE.DirectionalLight(accent, 2.6);
  rim.position.set(-3.5, 3, -4);
  scene.add(key, rim);
}

// ------------------------------------------------------------------------------------ cards

const CARDS = {
  // Five body signals, the clean one in front and every one behind it worse off.
  biosim() {
    stage(P.biosim, { pedestal: false, grid: true, glowY: 0.6 });
    const rows = [
      { colour: P.coral, fn: ecg, noise: 0, gain: 0.42 },
      { colour: P.peach, fn: ppg, noise: 0.08, gain: 0.34 },
      { colour: P.lime, fn: eeg, noise: 0.14, gain: 0.4 },
      { colour: P.cyan, fn: emg, noise: 0.2, gain: 0.42 },
      { colour: P.brain, fn: resp, noise: 0.26, gain: 0.4 },
    ];
    const fadeTexture = canvasTexture(8, 128, (g, w, h) => {
      const fade = g.createLinearGradient(0, 0, 0, h);
      fade.addColorStop(0, 'rgba(255,255,255,0.9)');
      fade.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = fade;
      g.fillRect(0, 0, w, h);
    });
    const SEGMENTS = 220;
    const lines = rows.map((row, index) => {
      const z = 0.95 - index * 0.48;
      const base = 0.32 + index * 0.16;
      const curtain = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1, SEGMENTS - 1, 1),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(row.colour).multiplyScalar(0.9), map: fadeTexture, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      );
      curtain.frustumCulled = false;
      scene.add(curtain);
      return { ...row, z, base, line: trace(row.colour, 3.2 - index * 0.3, SEGMENTS), curtain };
    });
    return {
      camera: [2.3, 1.75, 3.7, 0.15, 0.62, -0.15, 34],
      update(t) {
        const shift = (t / LOOP) * 2; // two beats a loop
        for (const row of lines) {
          const value = (s) => {
            const u = s * 3.2 - shift;
            return row.fn(u) + row.noise * noise(u);
          };
          row.line.set((s, point) => {
            point.set(-1.75 + s * 3.5, row.base + row.gain * value(s), row.z);
            return ends(s, 0.1, 0.15);
          });
          const positions = row.curtain.geometry.attributes.position;
          for (let i = 0; i < SEGMENTS; i++) {
            const s = i / (SEGMENTS - 1);
            const x = -1.75 + s * 3.5;
            positions.setXYZ(i, x, row.base + row.gain * value(s), row.z);
            positions.setXYZ(i + SEGMENTS, x, row.base - 0.32, row.z);
          }
          positions.needsUpdate = true;
        }
      },
    };
  },

  // A graphics card with spinning fans, its load drawn in the air above it.
  pulse() {
    stage(P.lime);
    const gpu = new THREE.Group();
    gpu.position.set(-0.05, 0.3, 0.05);
    gpu.rotation.set(0, -0.42, 0);
    scene.add(gpu);
    add(gpu, rbox(2.05, 0.36, 0.92, 0.07), standard('#26282d', 0.35, 0.6), 0, 0, 0);
    add(gpu, rbox(1.98, 0.04, 0.85, 0.02), standard('#3a3d44', 0.3, 0.7), 0, 0.19, 0);
    for (const z of [-0.33, 0.33]) add(gpu, rbox(1.7, 0.012, 0.03, 0.006), glowing(P.lime, 2.6), 0.05, 0.215, z, { cast: false });
    add(gpu, rbox(0.05, 0.5, 0.95, 0.01), standard('#b9bec6', 0.25, 0.9), -1.07, -0.04, 0);
    for (let k = 0; k < 14; k++) add(gpu, rbox(0.06, 0.03, 0.03, 0.005), standard('#d8b25a', 0.3, 0.9), -0.6 + k * 0.08, -0.2, 0.47);
    const fans = [-0.48, 0.5].map((x) => {
      const fan = new THREE.Group();
      fan.position.set(x, 0.215, 0);
      gpu.add(fan);
      add(fan, new THREE.TorusGeometry(0.36, 0.025, 10, 48), standard('#15161a', 0.4, 0.4), 0, 0, 0, { rx: Math.PI / 2 });
      const rotor = new THREE.Group();
      fan.add(rotor);
      add(rotor, cylinder(0.1, 0.1, 0.04), standard('#15161a', 0.35, 0.5), 0, 0.01, 0);
      add(rotor, cylinder(0.05, 0.05, 0.045), glowing(P.lime, 1.6), 0, 0.02, 0, { cast: false });
      for (let b = 0; b < 9; b++) {
        const blade = add(rotor, rbox(0.25, 0.012, 0.09, 0.005), standard('#0f1013', 0.45, 0.2), 0, 0.005, 0);
        blade.geometry.translate(0.21, 0, 0);
        blade.rotation.set(0.35, (b / 9) * TAU, 0, 'YXZ');
      }
      return rotor;
    });
    // Load bars and a gauge, as a hologram
    const panel = new THREE.Group();
    panel.position.set(0.1, 0.9, -0.5);
    panel.rotation.y = -0.2;
    scene.add(panel);
    const bars = [];
    for (let k = 0; k < 16; k++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.075, 1, 0.075), holoFill(P.lime, 0.32));
      bar.position.set(-0.75 + k * 0.1, 0, 0);
      panel.add(bar);
      bars.push(bar);
    }
    const gauge = add(panel, new THREE.TorusGeometry(0.26, 0.022, 10, 64, TAU * 0.97), glowing(P.lime, 1.6), 1.15, 0.35, 0, { cast: false, rz: Math.PI / 2 });
    add(panel, new THREE.TorusGeometry(0.26, 0.008, 6, 64), holoFill(P.lime, 0.25), 1.15, 0.35, 0, { cast: false });
    const loads = [0.22, 0.3, 0.27, 0.5, 0.72, 0.9, 0.96, 0.92, 0.97, 0.88, 0.95, 0.99, 0.6, 0.42, 0.85, 0.97];
    return {
      camera: [1.6, 2.15, 3.6, 0.15, 0.62, -0.1, 34],
      lift: 62,
      update(t) {
        for (const rotor of fans) rotor.rotation.y = (t / LOOP) * TAU * 3;
        bars.forEach((bar, k) => {
          const load = clamp(loads[(k + Math.floor((t / LOOP) * 16)) % 16] * (0.9 + 0.1 * Math.sin((TAU * 2 * t) / LOOP + k)), 0.05, 1);
          bar.scale.y = load * 0.75;
          bar.position.y = (load * 0.75) / 2;
        });
        gauge.material.emissiveIntensity = 1.5 + 0.3 * Math.sin((TAU * 2 * t) / LOOP);
      },
    };
  },

  // The chest device: ECG, heart sounds and pulse at once, into a small neural network.
  upec() {
    stage(P.coral);
    const bust = new THREE.Group();
    bust.position.set(-0.5, 0, 0);
    bust.rotation.y = 0.45;
    scene.add(bust);
    const profile = [
      [0.0, 0.0],
      [0.47, 0.0],
      [0.5, 0.2],
      [0.55, 0.55],
      [0.6, 0.85],
      [0.58, 1.05],
      [0.45, 1.2],
      [0.2, 1.3],
      [0.14, 1.34],
      [0.13, 1.5],
      [0.0, 1.52],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const clay = new THREE.MeshPhysicalMaterial({ color: P.clay, roughness: 0.55, clearcoat: 0.3 });
    add(bust, new THREE.LatheGeometry(profile, 64), clay, 0, 0, 0, { scale: [1.25, 1, 0.72] });
    for (const side of [-1, 1]) add(bust, ball(0.2), clay, side * 0.62, 1.08, 0, { scale: [1.2, 0.75, 0.9] });
    // the patch on the chest, over the heart
    const patch = new THREE.Group();
    patch.position.set(0.22, 0.86, 0.43);
    patch.rotation.set(-0.05, 0.18, 0);
    bust.add(patch);
    add(patch, cylinder(0.17, 0.17, 0.05, 48), standard('#f4f1ec', 0.4), 0, 0, 0, { rx: Math.PI / 2 });
    const ring = add(patch, new THREE.TorusGeometry(0.13, 0.012, 8, 48), glowing(P.coral, 2), 0, 0, 0.03, { cast: false });
    add(patch, ball(0.018, 12), glowing(P.green, 2), -0.05, 0.05, 0.03, { cast: false });
    // a small processor that reads the three signals
    const chip = new THREE.Group();
    chip.position.set(1.05, 0.95, 0.15);
    chip.rotation.set(0.5, -0.6, 0);
    scene.add(chip);
    add(chip, rbox(0.46, 0.08, 0.46, 0.02), standard('#141518', 0.4, 0.3), 0, 0, 0);
    for (let k = 0; k < 6; k++) {
      for (const [x, z, ry] of [[-0.27, -0.15 + k * 0.06, 0], [0.27, -0.15 + k * 0.06, 0], [-0.15 + k * 0.06, -0.27, Math.PI / 2], [-0.15 + k * 0.06, 0.27, Math.PI / 2]]) {
        add(chip, rbox(0.07, 0.015, 0.02, 0.004), standard('#d8b25a', 0.3, 0.9), x, -0.02, z, { ry, cast: false });
      }
    }
    const core = add(chip, rbox(0.26, 0.012, 0.26, 0.01), glowing(P.coral, 1.5), 0, 0.046, 0, { cast: false });
    bust.updateMatrixWorld();
    const start = new THREE.Vector3(0.36, 0.9, 0.45).applyMatrix4(bust.matrixWorld);
    const end = new THREE.Vector3().copy(chip.position).add(new THREE.Vector3(-0.2, -0.02, 0.05));
    const signals = [
      { colour: P.coral, fn: ecg, lift: 0.12, gain: 0.13 },
      { colour: P.amber, fn: pcg, lift: 0.0, gain: 0.07 },
      { colour: P.cyan, fn: ppg, lift: -0.12, gain: 0.1 },
    ].map((signal) => ({ ...signal, line: trace(signal.colour, 2.6, 260) }));
    const curve = (s, lift, out) => {
      const mid = new THREE.Vector3().lerpVectors(start, end, 0.5).add(new THREE.Vector3(0, 0.25 + lift, 0.35));
      const a = new THREE.Vector3().lerpVectors(start, mid, s);
      const b = new THREE.Vector3().lerpVectors(mid, end, s);
      return out.lerpVectors(a, b, s).add(new THREE.Vector3(0, lift * (1 - Math.abs(2 * s - 1)), 0));
    };
    return {
      camera: [0.75, 1.45, 3.9, 0.25, 0.78, 0, 34],
      update(t) {
        const beat = beatGlow(t);
        ring.material.emissiveIntensity = 1.2 + 3 * beat;
        core.material.emissiveIntensity = 1.0 + 1.5 * beatGlow(t - 0.3);
        chip.position.y = 0.95 + 0.04 * Math.sin((TAU * t) / LOOP);
        for (const signal of signals) {
          signal.line.set((s, point) => {
            curve(s, signal.lift, point);
            const u = s * 2.2 - (t / LOOP) * BEATS_PER_LOOP;
            point.y += signal.gain * signal.fn(u) * smooth(0.02, 0.15, s) * (1 - smooth(0.85, 1, s));
            return ends(s, 0.05, 0.08);
          });
        }
      },
    };
  },

  // One EEG channel over the motor cortex drives a hand that opens and closes.
  'stroke-rehab'() {
    stage(P.brain);
    const clay = new THREE.MeshPhysicalMaterial({ color: P.clay, roughness: 0.55, clearcoat: 0.3 });
    const bust = new THREE.Group();
    bust.position.set(-0.55, 0, 0);
    bust.rotation.y = 0.5;
    scene.add(bust);
    add(bust, new THREE.LatheGeometry([[0, 0], [0.5, 0], [0.52, 0.25], [0.42, 0.42], [0.16, 0.5], [0.13, 0.7], [0, 0.72]].map(([r, y]) => new THREE.Vector2(r, y)), 48), clay, 0, 0, 0, { scale: [1.3, 1, 0.75] });
    const head = add(bust, ball(0.36, 48), clay, 0, 0.98, 0.02, { scale: [0.88, 1.05, 1] });
    // EEG cap: a band, and the electrode over the right motor cortex
    add(bust, new THREE.TorusGeometry(0.335, 0.014, 8, 64), standard('#2c3040', 0.5), 0, 1.06, 0.02, { rx: Math.PI / 2 - 0.35, scale: [0.9, 1, 1] });
    const electrode = add(bust, cylinder(0.05, 0.05, 0.04, 24), standard('#c7ccd8', 0.25, 0.8), -0.2, 1.24, 0.08, { rz: 0.6 });
    const glow = add(bust, ball(0.12, 24), holoFill(P.brain, 0.35), -0.16, 1.15, 0.05, { cast: false });
    // the hand on screen in the game, as a hologram
    const hand = new THREE.Group();
    hand.position.set(0.82, 0.62, 0.15);
    hand.rotation.set(0.05, -0.55, 0.1);
    hand.scale.setScalar(1.55);
    scene.add(hand);
    const palmGeometry = rbox(0.36, 0.42, 0.11, 0.05);
    hologram(hand, palmGeometry, P.brain, 0.2);
    const fingers = [];
    const fingerSetup = [
      [-0.13, 0.21, 0.2, 0.15],
      [-0.045, 0.22, 0.23, 0.17],
      [0.045, 0.22, 0.22, 0.16],
      [0.13, 0.2, 0.18, 0.13],
    ];
    for (const [x, y, first, second] of fingerSetup) {
      const knuckle = new THREE.Group();
      knuckle.position.set(x, y, 0);
      hand.add(knuckle);
      const one = hologram(knuckle, new THREE.CapsuleGeometry(0.036, first * 0.7, 4, 10), P.brain, 0.22);
      one.position.y = first / 2;
      const joint = new THREE.Group();
      joint.position.y = first;
      knuckle.add(joint);
      const two = hologram(joint, new THREE.CapsuleGeometry(0.032, second * 0.7, 4, 10), P.brain, 0.22);
      two.position.y = second / 2;
      fingers.push([knuckle, joint]);
    }
    const thumbBase = new THREE.Group();
    thumbBase.position.set(-0.19, -0.05, 0.02);
    thumbBase.rotation.z = 0.7;
    hand.add(thumbBase);
    const thumb = hologram(thumbBase, new THREE.CapsuleGeometry(0.038, 0.16, 4, 10), P.brain, 0.22);
    thumb.position.y = 0.12;
    bust.updateMatrixWorld();
    const from = new THREE.Vector3(-0.2, 1.28, 0.08).applyMatrix4(bust.matrixWorld);
    const to = new THREE.Vector3(0.55, 0.5, 0.2);
    const signal = trace(P.brain, 2.8, 260);
    return {
      camera: [0.3, 1.55, 3.7, 0.18, 0.85, 0, 34],
      update(t) {
        const close = smooth(0.15, 0.45, cycle(t)) * 1.0;
        for (const [knuckle, joint] of fingers) {
          knuckle.rotation.x = close * 1.25;
          joint.rotation.x = close * 1.45;
        }
        thumbBase.rotation.x = close * 0.9;
        glow.material.opacity = 0.25 + 0.35 * (1 - close);
        electrode.material.emissive = new THREE.Color(P.brain);
        electrode.material.emissiveIntensity = 0.4 + 1.6 * close;
        signal.set((s, point) => {
          point.lerpVectors(from, to, s);
          point.y += 0.35 * Math.sin(Math.PI * s);
          const sent = t - s * 1.2; // the rhythm travels towards the hand
          const quiet = smooth(0.15, 0.45, cycle(sent));
          const u = s * 6 - (t / LOOP) * 8;
          point.y += 0.07 * (1 - 0.8 * quiet) * (Math.sin(TAU * u) + 0.3 * Math.sin(TAU * 2.5 * u + 1));
          return ends(s, 0.06, 0.1);
        });
      },
    };
  },

  // AI agents around a table argue over a case; a ranked differential rises above them.
  medargue() {
    stage(P.peach);
    add(scene, cylinder(0.95, 0.95, 0.06, 96), standard('#121216', 0.2, 0.4), 0, 0.34, 0);
    add(scene, new THREE.TorusGeometry(0.95, 0.01, 8, 128), glowing(P.peach, 2), 0, 0.37, 0, { rx: Math.PI / 2, cast: false });
    add(scene, cylinder(0.12, 0.2, 0.31, 32), standard('#1b1a1e', 0.4, 0.3), 0, 0.155, 0);
    const colours = [P.peach, P.cyan, P.lime, P.brain, P.coral];
    const agents = colours.map((colour, k) => {
      const angle = (k / colours.length) * TAU + Math.PI / 2;
      const agent = new THREE.Group();
      agent.position.set(Math.cos(angle) * 0.78, 0.37, Math.sin(angle) * 0.78);
      agent.lookAt(0, 0.37, 0);
      scene.add(agent);
      add(agent, new THREE.CapsuleGeometry(0.085, 0.12, 6, 16), standard('#e9e4dd', 0.4), 0, 0.15, 0);
      add(agent, ball(0.085), standard('#e9e4dd', 0.35), 0, 0.37, 0);
      const visor = add(agent, rbox(0.12, 0.04, 0.03, 0.015), glowing(colour, 1.4), 0, 0.38, 0.075, { cast: false });
      return { agent, visor, colour, head: new THREE.Vector3(Math.cos(angle) * 0.78, 0.74, Math.sin(angle) * 0.78) };
    });
    const caseTexture = canvasTexture(256, 340, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.strokeStyle = 'rgba(255, 196, 140, 1)';
      g.lineWidth = 6;
      g.beginPath();
      g.roundRect(8, 8, w - 16, h - 16, 18);
      g.stroke();
      g.fillStyle = 'rgba(255, 196, 140, 1)';
      g.beginPath();
      g.arc(w / 2, 86, 34, 0, TAU);
      g.fill();
      g.beginPath();
      g.roundRect(w / 2 - 52, 128, 104, 100, 30);
      g.fill();
      for (let k = 0; k < 3; k++) g.fillRect(40, 256 + k * 24, 176 - k * 40, 10);
    });
    const card = add(scene, new THREE.PlaneGeometry(0.42, 0.56), new THREE.MeshBasicMaterial({ map: caseTexture, color: new THREE.Color(1.7, 1.7, 1.7), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), 0, 0.85, 0, { cast: false, receive: false });
    const beams = agents.map((agent) => trace(agent.colour, 2.2, 40));
    const packets = agents.map((agent) => add(scene, ball(0.028, 12), glowing(agent.colour, 3), 0, 0, 0, { cast: false }));
    const ranks = [1.0, 0.66, 0.38].map((share, k) => {
      const bar = add(scene, rbox(0.9 * share, 0.07, 0.07, 0.03), holoFill(k === 0 ? P.peach : P.ivory, 0.6 - k * 0.15), 0, 1.3 - k * 0.12, 0, { cast: false, receive: false });
      return bar;
    });
    return {
      camera: [0, 1.8, 3.4, 0, 0.8, 0, 34],
      lift: 70,
      update(t) {
        const turn = Math.floor((t / LOOP) * 10) % agents.length;
        const within = wrap((t / LOOP) * 10);
        card.rotation.y = 0.35 * Math.sin((TAU * t) / LOOP);
        agents.forEach((agent, k) => {
          const speaking = k === turn ? Math.sin(Math.PI * within) : 0;
          agent.visor.material.emissiveIntensity = 1.0 + 3 * speaking;
          beams[k].set((s, point) => {
            point.lerpVectors(agent.head, new THREE.Vector3(0, 0.85, 0), s);
            point.y += 0.12 * Math.sin(Math.PI * s);
            return 0.18 + 1.2 * speaking;
          });
          const travel = k === turn ? within : 0;
          packets[k].position.lerpVectors(agent.head, new THREE.Vector3(0, 0.85, 0), travel);
          packets[k].position.y += 0.12 * Math.sin(Math.PI * travel);
          packets[k].visible = k === turn;
        });
        ranks.forEach((bar, k) => {
          bar.position.y = 1.3 - k * 0.12 + 0.015 * Math.sin((TAU * (t + k * 0.3)) / LOOP);
        });
      },
    };
  },

  // A brain in wireframe with the glioma glowing inside, the scan plane through it, and the slice it cuts.
  'glioma-mri'() {
    stage(P.orange);
    const brain = new THREE.Group();
    brain.position.set(-0.55, 0.62, 0);
    scene.add(brain);
    const shape = new THREE.IcosahedronGeometry(0.55, 5);
    const position = shape.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      const folds = 1 + 0.045 * Math.sin(v.x * 21) * Math.sin(v.y * 19 + 1) * Math.sin(v.z * 23 + 2);
      const fissure = 1 - 0.12 * Math.exp(-((v.x / 0.06) ** 2)) * Math.max(0, v.y / 0.55);
      v.multiplyScalar(folds * fissure);
      position.setXYZ(i, v.x * 0.82, v.y * 0.72, v.z * 1.0);
    }
    shape.computeVertexNormals();
    add(brain, shape, new THREE.MeshStandardMaterial({ color: '#f2b7a6', roughness: 0.6, transparent: true, opacity: 0.28, depthWrite: false }), 0, 0, 0, { cast: false });
    brain.add(new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(0.55, 3).scale(0.84, 0.74, 1.02)), holoLines(P.orange, 0.9)));
    const tumour = add(brain, new THREE.IcosahedronGeometry(0.12, 3), glowing(P.orange, 2.2), 0.2, 0.14, 0.16, { cast: false });
    const tp = tumour.geometry.attributes.position;
    for (let i = 0; i < tp.count; i++) {
      v.fromBufferAttribute(tp, i).multiplyScalar(1 + 0.2 * Math.sin(v.x * 50) * Math.sin(v.y * 47) * Math.sin(v.z * 53));
      tp.setXYZ(i, v.x, v.y, v.z);
    }
    tumour.geometry.computeVertexNormals();
    const cut = new THREE.Group();
    brain.add(cut);
    add(cut, new THREE.PlaneGeometry(1.25, 1.35), holoFill(P.orange, 0.08), 0, 0, 0, { rx: -Math.PI / 2, cast: false, receive: false });
    const cutEdges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1.25, 1.35)), holoLines(P.orange, 2.4));
    cutEdges.rotation.x = -Math.PI / 2;
    cut.add(cutEdges);

    // the slice, as a film standing beside the brain
    const slice = canvasTexture(400, 400, (g, w, h) => {
      g.fillStyle = '#050405';
      g.fillRect(0, 0, w, h);
      g.save();
      g.translate(w / 2, h / 2 + 6);
      g.strokeStyle = 'rgba(235,235,240,0.75)';
      g.lineWidth = 5;
      g.beginPath();
      g.ellipse(0, 0, 138, 164, 0, 0, TAU);
      g.stroke();
      g.fillStyle = 'rgba(150,150,158,1)';
      g.beginPath();
      for (let a = 0; a <= 160; a++) {
        const angle = (a / 160) * TAU;
        const wobble = 1 + 0.03 * Math.sin(angle * 23) + 0.02 * Math.sin(angle * 37 + 1);
        const x = Math.cos(angle) * 126 * wobble;
        const y = Math.sin(angle) * 152 * wobble;
        if (a === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.fill();
      g.fillStyle = 'rgba(205,205,212,1)';
      for (let k = 0; k < 40; k++) {
        const angle = random() * TAU;
        const r = 40 + random() * 70;
        g.beginPath();
        g.ellipse(Math.cos(angle) * r, Math.sin(angle) * r * 1.2, 10 + random() * 14, 4 + random() * 6, angle, 0, TAU);
        g.fill();
      }
      g.fillStyle = 'rgba(25,25,30,1)';
      g.beginPath();
      g.ellipse(-18, -8, 13, 44, 0.22, 0, TAU);
      g.ellipse(18, -8, 13, 44, -0.22, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(25,25,30,1)';
      g.fillRect(-3, -150, 6, 300);
      const heat = g.createRadialGradient(62, -52, 0, 62, -52, 92);
      heat.addColorStop(0, 'rgba(255,236,140,0.95)');
      heat.addColorStop(0.4, 'rgba(255,120,70,0.7)');
      heat.addColorStop(1, 'rgba(255,90,60,0)');
      g.fillStyle = heat;
      g.beginPath();
      g.arc(62, -52, 92, 0, TAU);
      g.fill();
      g.strokeStyle = 'rgba(255,143,115,1)';
      g.lineWidth = 4;
      g.beginPath();
      for (let a = 0; a <= 60; a++) {
        const angle = (a / 60) * TAU;
        const r = 38 * (1 + 0.15 * Math.sin(angle * 4) + 0.08 * Math.sin(angle * 9));
        const x = 62 + Math.cos(angle) * r;
        const y = -52 + Math.sin(angle) * r;
        if (a === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.restore();
      g.fillStyle = 'rgba(248,233,224,0.75)';
      g.font = "600 22px 'Mona Sans'";
      g.fillText('T2 FLAIR', 18, 34);
      g.fillStyle = 'rgba(255,143,115,1)';
      g.fillText('segmented', w - 128, 34);
    });
    const film = new THREE.Group();
    film.position.set(0.78, 0.78, 0.05);
    film.rotation.y = -0.32;
    scene.add(film);
    add(film, new THREE.PlaneGeometry(1.06, 1.06), new THREE.MeshBasicMaterial({ map: slice, color: new THREE.Color(1.15, 1.15, 1.15), toneMapped: false, side: THREE.DoubleSide }), 0, 0, 0, { cast: false });
    add(film, new THREE.RingGeometry(0.0, 0.0, 4), holoFill(P.orange, 0), 0, 0, 0);
    film.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1.08, 1.08)), holoLines(P.orange, 2.2)));
    const scanLine = add(film, new THREE.PlaneGeometry(1.06, 0.012), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.orange).multiplyScalar(2.4), transparent: true, opacity: 0.9, toneMapped: false }), 0, 0, 0.004, { cast: false });
    return {
      camera: [0.75, 1.5, 3.7, 0.2, 0.82, 0, 34],
      lift: 70,
      update(t) {
        const sweep = Math.sin((TAU * t) / LOOP);
        brain.rotation.y = 0.5 * Math.sin((TAU * t) / LOOP) + 0.5;
        cut.position.y = 0.36 * sweep;
        scanLine.position.y = 0.48 * sweep;
        tumour.material.emissiveIntensity = 1.8 + 1.4 * cycle(t, 2);
      },
    };
  },

  // An ultrasound probe, the fan of its image with the lesion outlined, and the report beside it.
  'breast-xai'() {
    stage(P.pink);
    const ultrasound = canvasTexture(512, 512, (g, w, h) => {
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      for (let k = 0; k < 9000; k++) {
        const x = random() * w;
        const y = random() * h;
        const depth = y / h;
        const value = Math.round(40 + random() * 120 * (1 - depth * 0.5));
        g.fillStyle = `rgba(${value}, ${value}, ${value + 6}, 0.9)`;
        g.fillRect(x, y, 2 + random() * 3, 1.5);
      }
      g.fillStyle = 'rgba(12,12,14,0.92)';
      g.beginPath();
      for (let a = 0; a <= 60; a++) {
        const angle = (a / 60) * TAU;
        const r = 52 * (1 + 0.18 * Math.sin(angle * 5) + 0.08 * Math.sin(angle * 11));
        const x = w * 0.56 + Math.cos(angle) * r * 1.3;
        const y = h * 0.6 + Math.sin(angle) * r;
        if (a === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(255, 122, 217, 1)';
      g.lineWidth = 5;
      g.stroke();
      const heat = g.createRadialGradient(w * 0.56, h * 0.6, 0, w * 0.56, h * 0.6, 110);
      heat.addColorStop(0, 'rgba(255, 200, 90, 0.45)');
      heat.addColorStop(1, 'rgba(255, 90, 70, 0)');
      g.fillStyle = heat;
      g.fillRect(0, 0, w, h);
    });
    const fan = add(scene, new THREE.CircleGeometry(1.25, 64, -Math.PI / 2 - 0.55, 1.1), new THREE.MeshBasicMaterial({ map: ultrasound, color: new THREE.Color(1.3, 1.3, 1.3), side: THREE.DoubleSide, toneMapped: false }), -0.25, 1.62, 0, { cast: false });
    fan.geometry.attributes.uv.array.forEach(() => {});
    const uv = fan.geometry.attributes.uv;
    const position = fan.geometry.attributes.position;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (position.getX(i) + 0.7) / 1.4, (position.getY(i) + 1.25) / 1.25);
    }
    add(scene, new THREE.RingGeometry(1.24, 1.27, 64, 1, -Math.PI / 2 - 0.55, 1.1), glowing(P.pink, 1.6), -0.25, 1.62, 0.001, { cast: false });
    const sweep = add(scene, new THREE.PlaneGeometry(0.012, 1.25), new THREE.MeshBasicMaterial({ color: new THREE.Color(P.pink).multiplyScalar(2.2), transparent: true, opacity: 0.9, toneMapped: false }), -0.25, 1.62, 0.003, { cast: false });
    sweep.geometry.translate(0, -0.625, 0);
    const probe = new THREE.Group();
    probe.position.set(-0.25, 1.62, 0.02);
    scene.add(probe);
    add(probe, rbox(0.5, 0.13, 0.16, 0.05), standard('#ecebe7', 0.35), 0, 0.07, 0);
    add(probe, new THREE.CapsuleGeometry(0.075, 0.34, 6, 16), standard('#ecebe7', 0.35), 0, 0.33, 0);
    add(probe, rbox(0.46, 0.02, 0.15, 0.008), glowing(P.pink, 1.2), 0, 0.0, 0, { cast: false });
    const report = canvasTexture(300, 400, (g, w, h) => {
      g.fillStyle = 'rgba(20, 14, 20, 0.92)';
      g.beginPath();
      g.roundRect(4, 4, w - 8, h - 8, 22);
      g.fill();
      g.strokeStyle = 'rgba(255, 122, 217, 0.9)';
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = '#ff7ad9';
      g.font = "600 34px 'Mona Sans'";
      g.fillText('BI-RADS 4A', 28, 66);
      g.fillStyle = 'rgba(248, 233, 224, 0.75)';
      g.font = "500 20px 'Mona Sans'";
      g.fillText('irregular margin', 28, 104);
      g.fillText('attention on lesion', 28, 132);
      g.fillStyle = 'rgba(248, 233, 224, 0.25)';
      for (let k = 0; k < 6; k++) g.fillRect(28, 170 + k * 30, 240 - (k % 3) * 50, 10);
      g.fillStyle = 'rgba(93, 252, 141, 0.9)';
      g.font = "600 22px 'Mona Sans'";
      g.fillText('guideline checked ✓', 28, 368);
    });
    const sheet = add(scene, new THREE.PlaneGeometry(0.6, 0.8), new THREE.MeshBasicMaterial({ map: report, transparent: true, toneMapped: false, side: THREE.DoubleSide }), 1.15, 0.95, 0.15, { ry: -0.35, cast: false });
    return {
      camera: [0.45, 1.25, 3.7, 0.35, 0.85, 0, 34],
      lift: 46,
      update(t) {
        probe.rotation.z = 0.05 * Math.sin((TAU * t) / LOOP);
        sweep.rotation.z = -0.55 + 1.1 * cycle(t, 2) - 0.0;
        sheet.position.y = 0.95 + 0.03 * Math.sin((TAU * t) / LOOP + 1);
      },
    };
  },

  // A hull on a holographic sea; six engineering servers feed the agent that designs it.
  shipforge() {
    stage(P.cyan, { pedestal: false, glowY: 0.8 });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(5, 3.2, 40, 26), holoFill(P.cyan, 0.05));
    sea.rotation.x = -Math.PI / 2;
    scene.add(sea);
    const seaLines = new THREE.LineSegments(new THREE.WireframeGeometry(sea.geometry), holoLines(P.cyan, 0.7));
    seaLines.rotation.x = -Math.PI / 2;
    scene.add(seaLines);
    {
      const array = sea.geometry.attributes.position.array;
      for (let i = 0; i < array.length; i += 3) {
        array[i + 2] = 0.05 * Math.sin(array[i] * 2.4) + 0.035 * Math.sin(array[i + 1] * 3.1 + array[i] * 1.2);
      }
      sea.geometry.attributes.position.needsUpdate = true;
      seaLines.geometry.dispose();
      seaLines.geometry = new THREE.WireframeGeometry(sea.geometry);
    }
    const ship = new THREE.Group();
    scene.add(ship);
    const hullGeometry = new THREE.SphereGeometry(1, 64, 24, 0, TAU, Math.PI / 2, Math.PI / 2);
    const hp = hullGeometry.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      let x = hp.getX(i);
      let y = hp.getY(i);
      let z = hp.getZ(i);
      const bow = Math.max(0, x); // sharpen towards the bow
      z *= 1 - 0.55 * bow ** 2;
      y *= 1 - 0.25 * bow;
      hp.setXYZ(i, x * 1.15, y * 0.32, z * 0.3);
    }
    hullGeometry.computeVertexNormals();
    add(ship, hullGeometry, standard('#e9eef3', 0.35, 0.1, { side: THREE.DoubleSide }), 0, 0, 0);
    ship.add(new THREE.LineSegments(new THREE.EdgesGeometry(hullGeometry, 12), holoLines(P.cyan, 1.4)));
    add(ship, new THREE.CircleGeometry(1, 64), standard('#8a6a4a', 0.6), 0, 0.002, 0, { rx: -Math.PI / 2, scale: [1.15, 0.3, 1] });
    add(ship, rbox(0.36, 0.16, 0.34, 0.03), standard('#f4f6f8', 0.4), -0.62, 0.08, 0);
    add(ship, rbox(0.26, 0.12, 0.28, 0.03), standard('#f4f6f8', 0.4), -0.62, 0.21, 0);
    add(ship, cylinder(0.045, 0.055, 0.2, 20), standard(P.coral, 0.45), -0.72, 0.36, 0);
    for (let k = 0; k < 4; k++) add(ship, rbox(0.16, 0.12, 0.2, 0.02), standard(['#5ad7ff', '#ffc48c', '#9fdf2f', '#ff5964'][k], 0.5), -0.18 + k * 0.2, 0.06, 0);
    const orchestrator = add(scene, ball(0.1, 24), glowing('#ffffff', 2.2), 0, 1.28, -0.2, { cast: false });
    const servers = [P.cyan, P.peach, P.lime, P.coral, P.brain, P.amber].map((colour, k) => {
      const angle = Math.PI * (0.12 + (k / 5) * 0.76);
      const node = add(scene, ball(0.065, 20), glowing(colour, 2.4), Math.cos(angle) * 1.4, 0.9 + 0.16 * Math.sin(angle), -0.55 - Math.sin(angle) * 0.25, { cast: false });
      const link = trace(colour, 1.8, 30);
      const packet = add(scene, ball(0.025, 10), glowing(colour, 3), 0, 0, 0, { cast: false });
      return { node, link, packet, k };
    });
    return {
      camera: [1.9, 1.6, 3.3, 0, 0.55, -0.2, 34],
      lift: 64,
      update(t) {
        ship.position.y = 0.05 + 0.025 * Math.sin((TAU * 2 * t) / LOOP);
        ship.rotation.z = 0.025 * Math.sin((TAU * 2 * t) / LOOP + 1);
        ship.rotation.y = -0.35;
        for (const server of servers) {
          const a = server.node.position;
          const b = orchestrator.position;
          server.link.set((s, point) => {
            point.lerpVectors(a, b, s);
            point.y += 0.12 * Math.sin(Math.PI * s);
            return 0.55;
          });
          const travel = wrap((t / LOOP) * 2 + server.k / 6);
          server.packet.position.lerpVectors(a, b, travel);
          server.packet.position.y += 0.12 * Math.sin(Math.PI * travel);
        }
        orchestrator.material.emissiveIntensity = 2 + Math.sin((TAU * 4 * t) / LOOP);
      },
    };
  },

  // Bolo: hold one key and speak. The mini of dark glass floats above the laptop; its bars are
  // green while you speak and blue while Bolo writes, and then the words stand at the cursor.
  bolo() {
    stage('#62dcc4', { glowY: 0.85 });
    const GREEN = new THREE.Color('#15803d');
    const BLUE = new THREE.Color('#1d4ed8');
    const REST = new THREE.Color('#8b929a');
    // Loudness that rises and falls like speech, as in Bolo's own pictures.
    const loudness = (s) => clamp(0.55 + 0.35 * Math.sin(s * 5.1) + 0.25 * Math.sin(s * 13.7), 0.05, 1);

    // The laptop
    const laptop = new THREE.Group();
    laptop.position.set(0.05, 0, 0.05);
    laptop.rotation.y = -0.26;
    scene.add(laptop);
    const shell = standard('#2b2d33', 0.32, 0.7);
    add(laptop, rbox(1.9, 0.06, 1.24, 0.04), shell, 0, 0.03, 0);
    const keys = canvasTexture(1024, 380, (g, w, h) => {
      g.fillStyle = '#0c0d10';
      g.fillRect(0, 0, w, h);
      const gap = 10;
      const rowHeight = (h - 30 - gap * 4) / 5;
      for (let row = 0; row < 5; row++) {
        const widths = row === 4 ? [1, 1, 1, 1.3, 6.2, 1.3, 1, 1, 1] : Array(14).fill(1);
        const unit = (w - 30 - gap * (widths.length - 1)) / widths.reduce((a, b) => a + b, 0);
        let x = 15;
        for (const share of widths) {
          g.fillStyle = '#1b1d22';
          g.beginPath();
          g.roundRect(x, 15 + row * (rowHeight + gap), share * unit, rowHeight, 8);
          g.fill();
          x += share * unit + gap;
        }
      }
    });
    add(laptop, new THREE.PlaneGeometry(1.66, 0.6), new THREE.MeshStandardMaterial({ map: keys, roughness: 0.75, metalness: 0.1 }), 0, 0.0605, -0.13, { rx: -Math.PI / 2, cast: false });
    add(laptop, rbox(0.62, 0.004, 0.34, 0.02), standard('#35373d', 0.28, 0.6), 0, 0.061, 0.38, { cast: false });
    const lid = new THREE.Group();
    lid.position.set(0, 0.06, -0.6);
    lid.rotation.x = -0.2;
    laptop.add(lid);
    add(lid, rbox(1.9, 1.2, 0.045, 0.04), shell, 0, 0.6, -0.022);
    const screen = document.createElement('canvas');
    screen.width = 1024;
    screen.height = 640;
    const screenTexture = new THREE.CanvasTexture(screen);
    screenTexture.colorSpace = THREE.SRGBColorSpace;
    screenTexture.anisotropy = 8;
    add(lid, new THREE.PlaneGeometry(1.8, 1.125), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false }), 0, 0.615, 0.0015, { cast: false, receive: false });
    const lens = add(lid, ball(0.012, 12), glowing(GREEN, 0), 0, 1.19, 0.004, { cast: false });
    const lines = ['Kal subah 10 baje meeting hai,', 'laptop saath le aana.'];
    function paintScreen(written, caret) {
      const g = screen.getContext('2d');
      const { width: w, height: h } = screen;
      const sky = g.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#121821');
      sky.addColorStop(1, '#0a0d12');
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
      // A note, with what was written before.
      g.fillStyle = '#171d26';
      g.beginPath();
      g.roundRect(64, 70, w - 128, h - 120, 24);
      g.fill();
      g.strokeStyle = 'rgba(248, 233, 224, 0.09)';
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = 'rgba(248, 233, 224, 0.5)';
      g.font = "600 30px 'Mona Sans'";
      g.fillText('Notes', 112, 136);
      g.fillStyle = 'rgba(248, 233, 224, 0.13)';
      [0.82, 0.68, 0.76].forEach((share, k) => {
        g.beginPath();
        g.roundRect(112, 186 + k * 52, (w - 224) * share, 20, 10);
        g.fill();
      });
      g.font = "600 50px 'Mona Sans'";
      let x = 112;
      let y = 408;
      if (written > 0) {
        g.fillStyle = `rgba(248, 233, 224, ${0.96 * written})`;
        lines.forEach((line, k) => g.fillText(line, 112, 408 + k * 70));
        y = 408 + (lines.length - 1) * 70;
        x = 112 + g.measureText(lines.at(-1)).width + 8;
      }
      if (caret) {
        g.fillStyle = '#62dcc4';
        g.fillRect(x, y - 44, 5, 56);
      }
      screenTexture.needsUpdate = true;
    }

    // The mini at the top of the screen, below the camera, larger than in real life: dark glass
    // with a bright rim
    const pill = new THREE.Group();
    pill.position.set(0, 1.08, 0.16);
    lid.add(pill);
    const LENGTH = 0.66;
    const RADIUS = 0.115;
    const DEPTH = 0.4;
    add(
      pill,
      new THREE.CapsuleGeometry(RADIUS, LENGTH, 12, 48),
      new THREE.MeshPhysicalMaterial({ color: '#050607', roughness: 0.1, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.04, transparent: true, opacity: 0.93 }),
      0, 0, 0,
      { rz: Math.PI / 2, scale: [1, 1, DEPTH], cast: false },
    );
    const stadium = (inset, z) => {
      const points = [];
      const radius = RADIUS - inset;
      for (let k = 0; k < 160; k++) {
        const a = (k / 160) * TAU;
        const side = Math.cos(a) >= 0 ? 1 : -1;
        points.push(new THREE.Vector3(side * (LENGTH / 2) + radius * Math.cos(a), radius * Math.sin(a), z));
      }
      return new THREE.CatmullRomCurve3(points, true);
    };
    const rimMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(1.6), toneMapped: false });
    add(pill, new THREE.TubeGeometry(stadium(0, 0.004), 320, 0.0055, 8, true), rimMaterial, 0, 0, 0, { cast: false });
    const innerMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(0.55), transparent: true, opacity: 0.7, toneMapped: false });
    add(pill, new THREE.TubeGeometry(stadium(0.017, RADIUS * DEPTH * 0.72), 320, 0.0026, 6, true), innerMaterial, 0, 0, 0, { cast: false });
    for (const side of [-1, 1]) {
      add(pill, ball(0.012, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(3), toneMapped: false }), side * (LENGTH / 2), RADIUS * 0.96, 0.012, { cast: false });
    }
    const barMaterial = glowing(REST, 1.2);
    const bars = Array.from({ length: 7 }, (_, k) => add(pill, rbox(0.03, 1, 0.02, 0.01), barMaterial, (k - 3) * 0.06, 0, RADIUS * DEPTH + 0.01, { cast: false }));

    // The voice, on its way to the mini
    const voice = trace('#22c55e', 3, 220);
    laptop.updateMatrixWorld(true);
    const from = new THREE.Vector3(-1.75, 0.62, 1.0);
    const to = lid.localToWorld(new THREE.Vector3(-LENGTH / 2 - RADIUS - 0.03, 1.08, 0.17));

    return {
      camera: [0.62, 1.3, 2.75, 0.02, 0.66, 0.0, 34],
      lift: 66,
      update(t) {
        const speak = smooth(0.15, 0.4, t) * (1 - smooth(1.95, 2.2, t));
        const work = smooth(2.0, 2.2, t) * (1 - smooth(2.65, 2.85, t));
        const written = smooth(2.72, 2.9, t) * (1 - smooth(3.7, 3.95, t));
        const colour = REST.clone().lerp(GREEN, clamp(speak * 1.5, 0, 1)).lerp(BLUE, work);
        barMaterial.emissive.copy(colour);
        barMaterial.emissiveIntensity = 1.1 + 2.2 * Math.max(speak, work);
        bars.forEach((bar, k) => {
          const place = (k - 3) / 4;
          const rhythm = 0.66 + 0.34 * Math.sin(t * (8 + ((k * 5) % 7)) + k * 2.4);
          const spoken = loudness(t) ** 0.8 * rhythm * (1 - 0.6 * place * place) * speak;
          const wave = 0.55 * Math.max(0, Math.sin(t * 6 - k * 0.7)) ** 2 * work;
          bar.scale.y = 0.03 + 0.15 * Math.max(spoken, wave);
        });
        pill.position.y = 1.08 + 0.01 * Math.sin((TAU * t) / LOOP);
        lens.material.emissiveIntensity = 3 * speak;
        voice.set((s, point) => {
          point.lerpVectors(from, to, s);
          point.y += 0.2 * Math.sin(Math.PI * s);
          const u = s * 7 - t * 3.2;
          const swell = 0.5 + 0.5 * Math.sin(TAU * (s * 1.6 - t * 0.8));
          point.y += 0.08 * speak * swell * (Math.sin(TAU * u) + 0.35 * Math.sin(TAU * 2.3 * u + 1));
          return ends(s, 0.06, 0.12) * speak;
        });
        paintScreen(written, written > 0.5 ? Math.floor(t * 2) % 2 === 0 : t < 2.7);
      },
    };
  },
};

// ---------------------------------------------------------------------------------- running

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), 0.55, 0.4, 1.0));
composer.addPass(new OutputPass());

async function loadFonts() {
  const faces = [
    new FontFace('Anybody', 'url(./fonts/Anybody-Title.ttf)'),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-Regular.ttf)', { weight: '400' }),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-Medium.ttf)', { weight: '500' }),
    new FontFace('Mona Sans', 'url(./fonts/MonaSans-SemiBold.ttf)', { weight: '600' }),
  ];
  for (const face of faces) document.fonts.add(await face.load());
}

await loadFonts();
const card = CARDS[CARD]();
for (const paint of paints) paint();
const [cx, cy, cz, lx, ly, lz, fov] = params.get('cam')?.split(',').map(Number) || card.camera;
const look = new THREE.Vector3(lx, ly, lz);
camera.position.set(cx, cy, cz).sub(look).multiplyScalar(Number(params.get('zoom')) || 1.2).add(look);
camera.fov = fov;
camera.lookAt(look);
camera.setViewOffset(W, H, 0, Number(params.get('lift') ?? card.lift ?? 80), W, H);
camera.updateProjectionMatrix();

function render(t) {
  card.update(wrap(t, LOOP));
  composer.render();
}

if (RECORDING) {
  const frames = Number(params.get('frames')) || 64;
  const fps = Number(params.get('fps')) || 16;
  const start = Number(params.get('start')) || 0;
  for (let i = 0; i < frames; i++) {
    render(start + i / fps);
    const blob = await new Promise((resolve) => renderer.domElement.toBlob(resolve, 'image/png'));
    await fetch(`/frame?i=${i}`, { method: 'POST', body: blob });
  }
  await fetch('/done', { method: 'POST' });
} else {
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => render(clock.getElapsedTime()));
}
