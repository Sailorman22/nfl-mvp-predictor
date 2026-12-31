// The night field behind the page. One yard is a 1% MVP chance.
//
// Built to stay smooth on laptops without a graphics card: lighting is painted into
// the textures, frames are drawn only while a field section is on screen, and the
// resolution steps down if frames run long.

import * as THREE from "three";
import { headshot, lastName, pct } from "../lib/format";
import { teamInk } from "../lib/teams";

export interface FieldPlayer {
  name: string;
  team: string;
  headshot_url: string;
}

export type Shot = "hero" | "side" | "sim" | "call";

type Vec = [number, number, number];
interface View {
  at: Vec;
  look: Vec;
  /** Player height in yards. */
  tall: number;
  /** 0 lines players up for a head-on view, 1 gives each his own row across the field. */
  rows: number;
  /** How far down the screen to slide the picture, as a share of its height. */
  drop?: number;
}

const WIDE: Record<Shot, View> = {
  hero: { at: [62, 8, -2], look: [24, 6.9, 5.5], tall: 7.4, rows: 0 },
  side: { at: [39, 57, 63.5], look: [39, 0, 0], tall: 4.8, rows: 1 },
  sim: { at: [11.5, 79, 63.5], look: [11.5, 0, 2], tall: 5, rows: 1 },
  call: { at: [121, 6.5, -2], look: [104, 6.2, 3.5], tall: 10, rows: 0 },
};
const TALL: Record<Shot, View> = {
  hero: { at: [88, 13, -3], look: [30, 19, -3], tall: 7.4, rows: 0 },
  side: { at: [27, 81, 82], look: [27, 0, 31], tall: 4.6, rows: 1, drop: 0.46 },
  sim: { at: [25, 76, 77], look: [25, 0, 29], tall: 4.6, rows: 1 },
  call: { at: [130, 9, -1.7], look: [104, 15, -1.7], tall: 7.4, rows: 0 },
};
// Head-on positions in rank order. The two front-runners stand in gaps between the others.
const SPOTS = [-6.2, 0.2, -3.5, 12.2, 18.4, -21, -16.9, 7.4];
// Phones show only the front three head-on, so they can spread out.
const PHONE_SPOTS = [-9.8, 5, -3];
const ROW = 6.2;
/** The winner runs through the goal line and stops here. */
const END_ZONE = { x: 104, z: -1.7 };
const FONT = '"Saira Extra Condensed", Impact, sans-serif';
const FLAG = "#ffd21f";
const NIGHT = "#060907";

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return [c, c.getContext("2d")!] as const;
}

function texture(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function paintField(detail: number, specks: number) {
  const k = detail;
  const [c, g] = canvas(120 * k, Math.round(53.3 * k));
  const h = c.height;
  for (let i = 0; i < 24; i++) {
    g.fillStyle = i % 2 ? "#256a36" : "#1f5f30";
    g.fillRect(i * 5 * k, 0, 5 * k + 1, h);
  }
  g.fillStyle = "#154e28";
  g.fillRect(0, 0, 10 * k, h);
  g.fillStyle = "#e0b010";
  g.fillRect(110 * k, 0, 10 * k, h);
  for (let i = 0; i < specks; i++) {
    g.fillStyle = Math.random() < 0.5 ? "rgba(0,0,0,.12)" : "rgba(190,255,180,.07)";
    g.fillRect(Math.random() * c.width, Math.random() * h, 1.5, 3);
  }
  g.fillStyle = "#f3f7ee";
  for (let y = 0; y <= 100; y += 5) g.fillRect((y + 10) * k - 1.5, 0, y % 100 ? 3 : 6, h);
  for (let y = 1; y < 100; y++) for (const z of [0.5, 17.8, 34.9, 52.1]) g.fillRect((y + 10) * k - 1, z * k, 2, 0.7 * k);
  g.fillRect(0, 0, c.width, 4);
  g.fillRect(0, h - 4, c.width, 4);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `900 ${4.6 * k}px ${FONT}`;
  for (let y = 10; y < 100; y += 10) for (const z of [9.5, 44]) g.fillText(String(y), (y + 10) * k, z * k);
  g.save();
  g.translate(115.2 * k, h / 2);
  g.rotate(-Math.PI / 2);
  g.fillStyle = "#161200";
  g.font = `900 ${10.5 * k}px ${FONT}`;
  g.fillText("M V P", 0, 0);
  g.restore();
  // Floodlight pools, painted once so no light has to be calculated per frame.
  g.globalCompositeOperation = "multiply";
  const falloff = g.createRadialGradient(c.width * 0.45, h * 0.5, h * 0.2, c.width * 0.45, h * 0.5, c.width * 0.62);
  falloff.addColorStop(0, "#ffffff");
  falloff.addColorStop(0.5, "#a3b5ab");
  falloff.addColorStop(1, "#6a7a71");
  g.fillStyle = falloff;
  g.fillRect(0, 0, c.width, h);
  return texture(c);
}

function glowTexture(inner: string, outer: string) {
  const [c, g] = canvas(64, 64);
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, inner);
  r.addColorStop(0.2, outer);
  r.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function flat(width: number, height: number, material: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function points(positions: number[], material: THREE.Material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const cloud = new THREE.Points(geometry, material);
  cloud.frustumCulled = false;
  return cloud;
}

const FLASH_VERTEX = `uniform float t; varying float a;
void main() {
  float h = fract(sin(dot(position, vec3(12.9, 78.2, 37.7))) * 43758.5);
  a = pow(max(0., sin(t * (.5 + h) + h * 90.)), 90.);
  vec4 m = modelViewMatrix * vec4(position, 1.);
  gl_PointSize = a * 420. / -m.z;
  gl_Position = projectionMatrix * m;
}`;
const FLASH_FRAGMENT = `varying float a;
void main() { gl_FragColor = vec4(vec3(1.), a * smoothstep(.5, 0., length(gl_PointCoord - .5))); }`;
const BEAM_VERTEX = `varying float h;
void main() { h = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const BEAM_FRAGMENT = `uniform vec3 c; uniform float o; varying float h;
void main() { gl_FragColor = vec4(c, pow(1. - h, 3.) * .3 * o); }`;

const GLOW = { blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false } as const;

export async function createField(
  target: HTMLCanvasElement, labels: HTMLElement, players: FieldPlayer[], motion: boolean,
) {
  await Promise.race([document.fonts.load(`900 40px ${FONT}`), new Promise((r) => setTimeout(r, 2000))]);

  const phone = matchMedia("(max-width: 760px)").matches;
  // Phone pixels are small enough to skip smoothing, which saves a lot of drawing.
  const renderer = new THREE.WebGLRenderer({ canvas: target, antialias: !phone, powerPreference: "high-performance" });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(NIGHT);
  scene.fog = new THREE.FogExp2(NIGHT, 0.0045);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 400);

  const turf = paintField(phone ? 14 : 24, phone ? 8000 : 40000);
  turf.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const field = flat(120, 53.3, new THREE.MeshBasicMaterial({ map: turf }));
  field.position.x = 50;
  const apron = flat(420, 300, new THREE.MeshBasicMaterial({ color: "#050a07" }));
  apron.position.set(50, -0.08, 0);
  scene.add(field, apron);

  const glow = glowTexture("#fff", "rgba(200,225,255,.42)");
  const bulbs: number[] = [];
  for (const side of [-1, 1]) {
    for (const x of [-34, 8, 50, 92, 134]) for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) bulbs.push(x + i * 2.6 - 4, 44 + j * 2.6, side * 74);
  }
  for (const x of [-72, 172]) for (const z of [-24, 0, 24]) for (let i = 0; i < 4; i++) bulbs.push(x, 42 + (i % 2) * 2.6, z + i * 2 - 3);
  const floodlights = points(bulbs, new THREE.PointsMaterial({ map: glow, size: 12, color: "#e9f3ff", ...GLOW }));
  floodlights.renderOrder = -2;
  scene.add(floodlights);

  const seats: number[] = [];
  const shades: number[] = [];
  const cameras: number[] = [];
  for (let i = 0; i < (phone ? 3000 : 7000); i++) {
    const row = Math.random();
    const y = 3 + row * 30;
    const out = 36 + row * 34;
    const where = Math.random();
    const [x, z] =
      where < 0.76 ? [-40 + Math.random() * 180, where < 0.38 ? -out : out]
      : [where < 0.88 ? -20 - row * 40 : 120 + row * 40, -48 + Math.random() * 96];
    seats.push(x, y, z);
    const v = 0.12 + Math.random() * 0.34;
    const tint = Math.random();
    shades.push(v * (tint < 0.2 ? 1.7 : 1), v, v * (tint > 0.8 ? 1.6 : 0.95));
    if (Math.random() < 0.05) cameras.push(x, y, z);
  }
  const crowd = points(seats, new THREE.PointsMaterial({
    map: glowTexture("#fff", "rgba(255,255,255,.8)"), size: 1.2, vertexColors: true, transparent: true,
    opacity: 0.65, depthWrite: false, fog: false,
  }));
  crowd.renderOrder = -2;
  crowd.geometry.setAttribute("color", new THREE.Float32BufferAttribute(shades, 3));
  scene.add(crowd);
  const flash = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 } }, vertexShader: FLASH_VERTEX, fragmentShader: FLASH_FRAGMENT, ...GLOW });
  const flashes = points(cameras, flash);
  flashes.renderOrder = -1;
  scene.add(flashes);

  // Regulation goalpost at the far end: 10 feet up, 18.5 feet wide, 35-foot uprights.
  const paint = new THREE.MeshBasicMaterial({ color: "#d8b21c" });
  const pole = (length: number, x: number, y: number, z: number, lying = false) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, length, 10), paint);
    mesh.position.set(x, y, z);
    if (lying) mesh.rotation.x = Math.PI / 2;
    scene.add(mesh);
  };
  pole(3.33, -10, 1.67, 0);
  pole(6.17, -10, 3.33, 0, true);
  for (const side of [-1, 1]) pole(11.67, -10, 9.16, side * 3.08);

  const loader = new THREE.ImageLoader().setCrossOrigin("anonymous");
  const actors = players.map((p, i) => {
    const color = new THREE.Color(teamInk(p.team));
    const lane = flat(1, 2.1, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false }));
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 26, 20, 1, true), new THREE.ShaderMaterial({
      uniforms: { c: { value: color }, o: { value: 1 } }, vertexShader: BEAM_VERTEX, fragmentShader: BEAM_FRAGMENT, side: THREE.DoubleSide, ...GLOW,
    }));
    const face = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, opacity: 0, depthWrite: false, fog: false }));
    face.center.set(0.5, 0);
    face.renderOrder = 1;
    scene.add(lane, beam, face);
    loader.load(headshot(p.headshot_url, 512), (image) => {
      const [c, g] = canvas(512, Math.round((512 * image.height) / image.width));
      g.drawImage(image, 0, 0, c.width, c.height);
      const fade = g.createLinearGradient(0, c.height * 0.76, 0, c.height);
      fade.addColorStop(0, "rgba(0,0,0,0)");
      fade.addColorStop(1, "#000");
      g.globalCompositeOperation = "destination-out";
      g.fillStyle = fade;
      g.fillRect(0, 0, c.width, c.height);
      face.material.map = texture(c);
      face.material.opacity = 1;
      face.material.needsUpdate = true;
      dirty = true;
    });
    const label = document.createElement("span");
    label.className = "field-label";
    label.style.setProperty("--ink", teamInk(p.team));
    const chance = document.createElement("b");
    label.append(lastName(p.name), chance);
    labels.append(label);
    return { ...p, x: 0, goal: 0, z: 0, spot: SPOTS[i % SPOTS.length], row: (i - (players.length - 1) / 2) * ROW, lane, beam, face, label, chance, shown: "", hidden: false, sx: 0, sy: 0, h: 0, d: 0 };
  });

  const line = flat(0.45, 53.3, new THREE.MeshBasicMaterial({ color: FLAG }));
  line.position.y = 0.06;
  scene.add(line);

  const CONFETTI = 260;
  const confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.2), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false }), CONFETTI);
  confetti.visible = false;
  confetti.frustumCulled = false;
  scene.add(confetti);
  const bits = Array.from({ length: CONFETTI }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), spin: Math.random() * 6 }));
  let party = 0;
  let scorer: string | null = null;
  let tall = 7.4;
  let rows = 0;
  let drop = 0;

  let dirty = true;
  let moving = motion;
  let visible = true;
  let width = 1;
  let height = 1;
  let ratio = Math.min(devicePixelRatio, phone ? 1.5 : 1.25);
  let slow = 0;
  let from: Shot = "hero";
  let to: Shot = "hero";
  let mix = 0;
  let snap = true;
  let frame = 0;
  let last = 0;
  const at = new THREE.Vector3();
  const look = new THREE.Vector3();
  const goalAt = new THREE.Vector3();
  const goalLook = new THREE.Vector3();
  const v = new THREE.Vector3();
  const dummy = new THREE.Object3D();
  const views = () => (width / height < 0.8 ? TALL : WIDE);

  function resize() {
    // The canvas is sized in CSS to ignore a phone's address bar, which changes the
    // window height over and over while scrolling. Only rebuild when it really changes.
    if (target.clientWidth === width && target.clientHeight === height && renderer.getPixelRatio() === ratio) return;
    width = target.clientWidth;
    height = target.clientHeight;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.fov = camera.aspect < 0.8 ? 64 : 42;
    camera.updateProjectionMatrix();
    dirty = true;
  }

  function placePlayers(atCall: boolean) {
    const px = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const small = width < 900;
    const inRows = rows > 0.5;
    for (const a of actors) {
      v.set(a.x, 0, a.z);
      a.d = v.distanceTo(camera.position);
      a.h = Math.min(height * 0.64, (tall * px) / a.d);
      const world = (a.h * a.d) / px;
      a.face.position.copy(v);
      a.face.scale.set(world * 1.387, world, 1);
      v.project(camera);
      a.sx = v.z < 1 ? ((v.x + 1) / 2) * width : -999;
      a.sy = ((1 - v.y) / 2) * height;
    }
    actors.forEach((a, i) => {
      // Phones only have room for the front three until everyone gets his own row.
      const crowded = small && !inRows && i > 2;
      a.face.visible = a.lane.visible = a.beam.visible = !crowded;
      const big = !inRows && a.h > (small ? 110 : 200);
      const size = inRows ? (small ? 15 : 21) : big ? Math.min(42, a.h * 0.13) : small ? 16 : 20;
      const x = inRows ? a.sx + a.h * 0.42 : a.sx;
      const y = inRows ? a.sy - a.h * 0.62 : a.sy + 4;
      a.label.classList.toggle("is-stacked", !inRows && !big);
      a.label.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(${inRows ? "0,-50%" : "-50%,0"}) scale(${(size / 20).toFixed(3)})`;
      const hidden = crowded || a.sx < 10 || a.sx > width - 10 || atCall || Math.abs(rows - 0.5) < 0.3;
      if (hidden !== a.hidden) {
        a.hidden = hidden;
        a.label.style.opacity = hidden ? "0" : "1";
        a.label.style.visibility = hidden ? "hidden" : "visible";
      }
      if (hidden) return;
      const text = pct(a.x / 100);
      if (text !== a.shown) a.chance.textContent = a.shown = text;
    });
  }

    function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (!visible || document.hidden) {
      last = now;
      return;
    }
    const elapsed = Math.max(0, now - last);
    // A steady 30 drawings a second on phones leaves room for smooth scrolling.
    if (phone && elapsed < 30) return;
    last = now;
    const dt = Math.min(0.1, elapsed / 1000);

    const [a, b] = [views()[from], views()[to]];
    const t = moving ? mix * mix * (3 - 2 * mix) : Math.round(mix);
    goalAt.set(...a.at).lerp(v.set(...b.at), t);
    goalLook.set(...a.look).lerp(v.set(...b.look), t);
    const ease = moving && !snap ? 1 - Math.exp(-dt * 7) : 1;
    snap = false;
    const wantRows = a.rows + (b.rows - a.rows) * t;
    const wantTall = a.tall + (b.tall - a.tall) * t;
    let busy = at.distanceToSquared(goalAt) + look.distanceToSquared(goalLook) > 0.0004;
    at.lerp(goalAt, ease);
    look.lerp(goalLook, ease);
    rows += (wantRows - rows) * ease;
    tall += (wantTall - tall) * ease;
    drop += ((a.drop ?? 0) + ((b.drop ?? 0) - (a.drop ?? 0)) * t - drop) * ease;
    // Sample finishes and the touchdown run only play while the end zone is in view.
    const atCall = (mix > 0.6 ? to : from) === "call";
    const scored = atCall && scorer !== null;

    let lead = 0;
    const upright = views() === TALL;
    for (const [i, actor] of actors.entries()) {
      const spot = (upright && PHONE_SPOTS[i]) || actor.spot;
      const runs = scored && actor.name === scorer;
      const goal = runs ? END_ZONE.x : actor.goal;
      const gap = goal - actor.x;
      if (gap) busy = true;
      // Land exactly, so the label always matches the number in the text.
      actor.x = Math.abs(gap) < 0.05 ? goal : actor.x + gap * (moving ? 1 - Math.exp(-dt * (atCall && !runs ? 9 : 3)) : 1);
      const z = runs ? END_ZONE.z : spot + (actor.row - spot) * rows;
      actor.z += (z - actor.z) * (runs && moving ? 1 - Math.exp(-dt * 5) : 1);
      if (!runs) lead = Math.max(lead, actor.x);
    }

    const still = !busy && !dirty && !party;
    // At rest, only camera flashes move, so half the frames are enough.
    if (still && (!moving || Math.floor(now / 33) === Math.floor((now - elapsed) / 33))) return;
    dirty = false;

    if (drop > 0.001) camera.setViewOffset(width, height, 0, -drop * height, width, height);
    else if (camera.view?.enabled) camera.clearViewOffset();
    camera.position.copy(at);
    camera.lookAt(look);
    camera.updateMatrixWorld();
    for (const actor of actors) {
      // The winner leaves his lane behind once he scores.
      const run = scored && actor.name === scorer ? 0.05 : Math.max(0.05, actor.x);
      actor.lane.scale.x = run;
      actor.lane.position.set(run / 2, 0.07, actor.z);
      actor.beam.position.set(actor.x, 13, actor.z);
      actor.beam.material.uniforms.o.value = scored && actor.name === scorer ? 0 : 1 - rows;
    }
    line.position.x = lead;
    if (moving) flash.uniforms.t.value = now / 1000;
    if (party > 0) {
      party = Math.max(0, party - dt);
      bits.forEach((bit, i) => {
        bit.v.y -= 9 * dt;
        bit.v.multiplyScalar(1 - 0.9 * dt);
        bit.p.addScaledVector(bit.v, dt);
        bit.spin += dt * 7;
        dummy.position.copy(bit.p);
        dummy.rotation.set(bit.spin, bit.spin * 0.7, i);
        dummy.scale.setScalar(Math.min(1, party));
        dummy.updateMatrix();
        confetti.setMatrixAt(i, dummy.matrix);
      });
      confetti.instanceMatrix.needsUpdate = true;
      confetti.visible = party > 0;
    }
    placePlayers(atCall);
    renderer.render(scene, camera);

    if (elapsed > (phone ? 45 : 24) && elapsed < 200) slow++;
    else slow = Math.max(0, slow - 0.5);
    if (slow > 24 && ratio > 0.7) {
      ratio = Math.max(0.7, ratio * 0.8);
      slow = 0;
      resize();
    }
  }

  addEventListener("resize", resize);
  resize();
  // Compile everything up front so nothing hitches when it first scrolls into view.
  confetti.visible = true;
  renderer.compile(scene, camera);
  confetti.visible = false;
  frame = requestAnimationFrame(tick);

  return {
    setChances(chances: Record<string, number>) {
      for (const a of actors) a.goal = chances[a.name] * 100;
      dirty = true;
    },
    setShot(a: Shot, b: Shot, t: number) {
      from = a;
      to = b;
      mix = t;
    },
    setVisible(next: boolean) {
      if (next && !visible) snap = dirty = true;
      visible = next;
    },
    setMotion(next: boolean) {
      moving = next;
      dirty = true;
    },
    /** Send the winner into the end zone, or call him back with null. */
    score(name: string | null, colors: string[] = []) {
      scorer = name;
      dirty = true;
      if (!name || !moving) return;
      bits.forEach((bit, i) => {
        bit.p.set(END_ZONE.x + (Math.random() - 0.5) * 8, 13 + Math.random() * 12, END_ZONE.z + (Math.random() - 0.5) * 26);
        bit.v.set((Math.random() - 0.4) * 5, 2 + Math.random() * 5, (Math.random() - 0.5) * 8);
        confetti.setColorAt(i, new THREE.Color(colors[i % colors.length]));
      });
      if (confetti.instanceColor) confetti.instanceColor.needsUpdate = true;
      party = 5.5;
    },
    dispose() {
      cancelAnimationFrame(frame);
      removeEventListener("resize", resize);
      labels.replaceChildren();
      renderer.dispose();
    },
  };
}

export type Field = Awaited<ReturnType<typeof createField>>;
