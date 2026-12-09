import * as THREE from "three";

/**
 * The home planet: a globe whose surface is made of code glyphs. Each
 * continent is one language track; the part of a continent that glows is the
 * share of that track the learner has passed, growing outward from its centre.
 * Loaded on demand from CodePlanet so three.js never weighs on other pages.
 */
export type PlanetContinent = { id: string; color: string; progress: number };
export type PlanetSatellite = { id: string; color: string; radius: number; tilt: number; speed: number; phase: number };
export type PlanetHandle = { update(continents: PlanetContinent[]): void; dispose(): void };
type Box = { x: number; y: number; w: number; h: number };
/**
 * Where the planet sits inside a canvas that may be larger than its column:
 * `frame` is the column (planet centred and sized to it), `visible` is the part
 * of the canvas the visitor can actually see. Moons are fitted inside `visible`
 * so no glow or label is ever cut by an invisible edge.
 */
export type PlanetLayout = { frame: Box; visible: { left: number; right: number; top: number; bottom: number } };
type Options = {
  continents: PlanetContinent[];
  satellites: PlanetSatellite[];
  labels: () => Map<string, HTMLElement>;
  layout?: () => PlanetLayout | null;
  reducedMotion: boolean;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
};

const RADIUS = 1.62;
const ATLAS_GLYPHS = ["{", "}", "<", ">", "/", "=", ";", "(", ")", "[", "]", "#", "+", "λ", "0", "1"];
const LAND_GLYPHS = 14;
const COLS = 4;
// Continent centres as latitude/longitude in degrees, spread around the globe.
const SITES: [number, number][] = [
  [24, -18],
  [-14, 44],
  [42, 100],
  [-36, 150],
  [12, -108],
  [-44, -58],
  [56, -168],
  [-4, 176],
];

function direction([lat, lon]: [number, number]) {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lon);
  return new THREE.Vector3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
}

/** Smooth pseudo-noise on the unit sphere, enough for natural coastlines. */
function coast(x: number, y: number, z: number) {
  return (
    Math.sin(x * 3.1 + 1.3) * Math.sin(y * 2.7 + 0.7) * Math.sin(z * 3.4 + 2.1) +
    0.5 * Math.sin(x * 7.3 + y * 5.1 + 0.5) * Math.sin(z * 6.7 + 1.9) +
    0.25 * Math.sin((x + z) * 11 + y * 9)
  );
}

async function glyphAtlas() {
  const size = 512;
  const cell = size / COLS;
  try {
    await document.fonts?.load(`700 ${Math.round(cell * 0.7)}px "Geist Mono Variable"`);
  } catch {
    /* fall back to the default monospace face */
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas unavailable");
  context.fillStyle = "#fff";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `700 ${Math.round(cell * 0.7)}px "Geist Mono Variable", ui-monospace, monospace`;
  ATLAS_GLYPHS.forEach((glyph, index) => {
    const x = (index % COLS) * cell + cell / 2;
    const y = Math.floor(index / COLS) * cell + cell / 2 + cell * 0.04;
    context.fillText(glyph, x, y);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

function glowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.25, "rgba(255,255,255,0.55)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

const GLYPH_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uScale;
  uniform float uHover;
  uniform float uAssemble;
  attribute vec3 aColor;
  attribute vec3 aScatter;
  attribute float aGlyph;
  attribute float aSize;
  attribute float aLit;
  attribute float aTrack;
  attribute float aDelay;
  varying vec3 vColor;
  varying float vGlyph;
  varying float vAlpha;
  void main() {
    float local = clamp((uAssemble - aDelay) / 0.6, 0.0, 1.0);
    float eased = 1.0 - pow(1.0 - local, 3.0);
    vec3 placed = mix(aScatter, position, eased);
    vec4 mv = modelViewMatrix * vec4(placed, 1.0);
    vec3 normalView = normalize((modelViewMatrix * vec4(position, 0.0)).xyz);
    float facing = dot(normalView, normalize(-mv.xyz));
    float limb = smoothstep(-0.05, 0.45, facing);
    float hover = (aTrack > -0.5 && abs(aTrack - uHover) < 0.5) ? 1.0 : 0.0;
    float twinkle = aLit > 0.5 ? 0.82 + 0.18 * sin(uTime * 2.2 + position.x * 13.0 + position.y * 7.0) : 1.0;
    vAlpha = limb * twinkle * mix(0.25, 1.0, eased);
    vColor = aColor * (1.0 + hover * 0.75);
    vGlyph = aGlyph;
    gl_PointSize = aSize * uScale * (1.0 + hover * 0.3) / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
const GLYPH_FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  varying vec3 vColor;
  varying float vGlyph;
  varying float vAlpha;
  void main() {
    float cols = ${COLS.toFixed(1)};
    vec2 cell = vec2(mod(vGlyph, cols), floor(vGlyph / cols));
    vec2 uv = vec2((cell.x + gl_PointCoord.x) / cols, 1.0 - (cell.y + gl_PointCoord.y) / cols);
    float alpha = texture2D(uAtlas, uv).a * vAlpha;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;
const ATMOSPHERE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const ATMOSPHERE_FRAGMENT = /* glsl */ `
  uniform vec3 uInner;
  uniform vec3 uOuter;
  varying vec3 vNormal;
  void main() {
    float intensity = 0.8 * pow(max(0.0, 0.62 - dot(vNormal, vec3(0.0, 0.0, 1.0))), 4.0);
    vec3 color = mix(uInner, uOuter, clamp(vNormal.y * 0.5 + 0.5, 0.0, 1.0));
    gl_FragColor = vec4(color, 1.0) * intensity;
  }
`;

export async function mountPlanet(container: HTMLElement, options: Options): Promise<PlanetHandle> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.className = "planet-canvas";
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 120);
  camera.position.set(0, 0, 8.4);

  const world = new THREE.Group();
  world.rotation.set(0.32, 0, -0.08);
  scene.add(world);
  const spin = new THREE.Group();
  world.add(spin);

  const small = container.clientWidth < 520 || (navigator.hardwareConcurrency || 8) <= 4;
  const count = small ? 3800 : 6400;
  const continents = options.continents;
  const centres = continents.map((_, index) => direction(SITES[index % SITES.length]));

  // ---------- glyph shell ----------
  const positions = new Float32Array(count * 3);
  const scatter = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const glyphs = new Float32Array(count);
  const sizes = new Float32Array(count);
  const lit = new Float32Array(count);
  const track = new Float32Array(count);
  const delays = new Float32Array(count);
  const angles = new Float32Array(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const point = new THREE.Vector3();
  for (let index = 0; index < count; index += 1) {
    const y = 1 - ((index + 0.5) * 2) / count;
    const ring = Math.sqrt(1 - y * y);
    const theta = golden * index;
    point.set(Math.cos(theta) * ring, y, Math.sin(theta) * ring);
    positions.set([point.x * RADIUS, point.y * RADIUS, point.z * RADIUS], index * 3);
    const far = 3.5 + Math.random() * 4;
    const random = new THREE.Vector3().randomDirection().multiplyScalar(far);
    scatter.set([random.x, random.y, random.z], index * 3);
    delays[index] = Math.random() * 0.4;
    let best = -1;
    let bestDot = -2;
    centres.forEach((centre, site) => {
      const dot = centre.dot(point);
      if (dot > bestDot) {
        bestDot = dot;
        best = site;
      }
    });
    const angle = Math.acos(Math.min(1, bestDot));
    const noise = coast(point.x, point.y, point.z);
    const land = angle < 0.5 + 0.17 * noise || (noise > 1.15 && angle < 0.95);
    track[index] = land ? best : -1;
    angles[index] = angle;
    glyphs[index] = land ? Math.floor(Math.random() * LAND_GLYPHS) : LAND_GLYPHS + (Math.random() < 0.5 ? 0 : 1);
    sizes[index] = land ? 0.95 + Math.random() * 0.35 : 0.55 + Math.random() * 0.2;
  }

  const ocean = new THREE.Color("#3a6fb8");
  const paint = (list: PlanetContinent[]) => {
    const order = list.map((_, site) => {
      const members: number[] = [];
      for (let index = 0; index < count; index += 1) if (track[index] === site) members.push(index);
      members.sort((a, b) => angles[a] - angles[b]);
      return members;
    });
    const colour = new THREE.Color();
    for (let index = 0; index < count; index += 1) {
      if (track[index] < 0) {
        colors.set([ocean.r * 0.8, ocean.g * 0.8, ocean.b * 0.8], index * 3);
        lit[index] = 0;
      }
    }
    order.forEach((members, site) => {
      const continent = list[site];
      colour.set(continent?.color ?? "#8e99bf");
      const litCount = Math.round(members.length * Math.max(0, Math.min(1, continent?.progress ?? 0)));
      members.forEach((index, rank) => {
        const on = rank < litCount;
        lit[index] = on ? 1 : 0;
        const k = on ? 1.2 : 0.5;
        colors.set([colour.r * k, colour.g * k, colour.b * k], index * 3);
      });
    });
  };
  paint(continents);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aScatter", new THREE.BufferAttribute(scatter, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aGlyph", new THREE.BufferAttribute(glyphs, 1));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("aLit", new THREE.BufferAttribute(lit, 1));
  geometry.setAttribute("aTrack", new THREE.BufferAttribute(track, 1));
  geometry.setAttribute("aDelay", new THREE.BufferAttribute(delays, 1));
  const atlas = await glyphAtlas();
  const uniforms = {
    uTime: { value: 0 },
    uScale: { value: 60 },
    uHover: { value: -1 },
    uAssemble: { value: options.reducedMotion ? 1 : 0 },
    uAtlas: { value: atlas },
  };
  const glyphMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: GLYPH_VERTEX,
    fragmentShader: GLYPH_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  spin.add(new THREE.Points(geometry, glyphMaterial));

  // ---------- dark core that hides the far side ----------
  const core = new THREE.Mesh(new THREE.SphereGeometry(RADIUS * 0.975, 64, 48), new THREE.MeshBasicMaterial({ color: "#050912" }));
  spin.add(core);

  // ---------- graticule: faint latitude and longitude lines ----------
  const lineMaterial = new THREE.LineBasicMaterial({ color: "#3ec5ff", transparent: true, opacity: 0.07 });
  const graticule = new THREE.Group();
  const circle = (points: THREE.Vector3[]) => new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), lineMaterial);
  for (const lat of [-60, -30, 0, 30, 60]) {
    const points: THREE.Vector3[] = [];
    for (let step = 0; step < 96; step += 1) points.push(direction([lat, (step / 96) * 360]).multiplyScalar(RADIUS * 0.99));
    graticule.add(circle(points));
  }
  for (let lon = 0; lon < 180; lon += 30) {
    const points: THREE.Vector3[] = [];
    for (let step = 0; step < 96; step += 1) points.push(direction([(step / 96) * 360 - 180, lon]).multiplyScalar(RADIUS * 0.99));
    graticule.add(circle(points));
  }
  spin.add(graticule);

  // ---------- atmosphere ----------
  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(RADIUS * 1.13, 64, 48),
    new THREE.ShaderMaterial({
      uniforms: { uInner: { value: new THREE.Color("#3ec5ff") }, uOuter: { value: new THREE.Color("#ff6b2c") } },
      vertexShader: ATMOSPHERE_VERTEX,
      fragmentShader: ATMOSPHERE_FRAGMENT,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  );
  world.add(atmosphere);

  // ---------- orbits and satellites ----------
  const glow = glowTexture();
  const satellites = options.satellites.map((satellite) => {
    const pivot = new THREE.Group();
    pivot.rotation.set(satellite.tilt, 0, satellite.tilt * 0.6);
    world.add(pivot);
    const orbitPoints: THREE.Vector3[] = [];
    for (let step = 0; step < 128; step += 1) {
      const a = (step / 128) * Math.PI * 2;
      orbitPoints.push(new THREE.Vector3(Math.cos(a) * satellite.radius, 0, Math.sin(a) * satellite.radius));
    }
    pivot.add(
      new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(orbitPoints),
        new THREE.LineBasicMaterial({ color: satellite.color, transparent: true, opacity: 0.18 }),
      ),
    );
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.065, 24, 16), new THREE.MeshBasicMaterial({ color: satellite.color }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: satellite.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(0.55);
    body.add(halo);
    pivot.add(body);
    return { ...satellite, pivot, body };
  });

  // ---------- stars ----------
  const starCount = small ? 700 : 1400;
  const starPositions = new Float32Array(starCount * 3);
  for (let index = 0; index < starCount; index += 1) {
    const star = new THREE.Vector3().randomDirection().multiplyScalar(18 + Math.random() * 26);
    starPositions.set([star.x, star.y, star.z], index * 3);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
  const stars = new THREE.Points(
    starGeometry,
    new THREE.PointsMaterial({ color: "#c9d6ff", size: 0.06, sizeAttenuation: true, transparent: true, opacity: 0.75, depthWrite: false }),
  );
  scene.add(stars);

  // ---------- sizing ----------
  // How far the system reaches from the planet centre, in world units: the
  // widest orbit plus its glow sideways, the atmosphere vertically.
  const reachX = Math.max(RADIUS * 1.2, ...options.satellites.map((satellite) => satellite.radius)) + 0.3;
  const reachY = RADIUS * 1.25;
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let width = 1;
  let height = 1;
  let centreX = 0;
  let centreY = 0;
  let planetPx = 0;
  const resize = () => {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    const layout = options.layout?.() ?? null;
    const frame = layout?.frame ?? { x: 0, y: 0, w: width, h: height };
    const visible = layout?.visible ?? { left: 0, right: width, top: 0, bottom: height };
    const aspect = Math.max(0.2, frame.w / Math.max(1, frame.h));
    camera.position.z = aspect < 1 ? 8.4 / Math.pow(aspect, 0.7) : 8.4;
    // Pixels per world unit if the planet filled its column as designed.
    const natural = Math.max(1, frame.h) / (2 * camera.position.z * tanHalf);
    const middle = frame.x + frame.w / 2;
    let ppu = natural;
    let x = middle;
    // Shrink a little and slide left within the column until every orbit fits.
    for (let scale = 1; scale >= 0.72; scale -= 0.02) {
      ppu = natural * scale;
      const slide = Math.max(0, frame.w / 2 - RADIUS * 1.15 * ppu);
      x = Math.max(middle - slide, Math.min(middle, visible.right - reachX * ppu));
      if (visible.right - x >= reachX * ppu && x - visible.left >= reachX * ppu) break;
    }
    const y = frame.y + frame.h / 2;
    ppu = Math.min(ppu, (Math.min(y - visible.top, visible.bottom - y) || ppu * reachY) / reachY);
    centreX = x;
    centreY = y;
    planetPx = RADIUS * ppu;
    camera.aspect = width / height;
    camera.zoom = (ppu * 2 * camera.position.z * tanHalf) / height;
    camera.setViewOffset(width, height, width / 2 - x, height / 2 - y, width, height);
    camera.updateProjectionMatrix();
    uniforms.uScale.value = ppu * 2 * tanHalf * camera.position.z * 0.13 * pixelRatio * (camera.position.z / 8.4);
    invalidate();
  };

  // ---------- interaction ----------
  let dragging = false;
  let moved = 0;
  let lastX = 0;
  let lastY = 0;
  let velocity = 0;
  let hovered: string | null = null;
  const pointer = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const sphere = new THREE.Sphere(new THREE.Vector3(), RADIUS);
  const hit = new THREE.Vector3();
  const pick = (event: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectSphere(sphere, hit)) return null;
    const local = spin.worldToLocal(hit.clone()).normalize();
    let best = -1;
    let bestDot = -2;
    centres.forEach((centre, site) => {
      const dot = centre.dot(local);
      if (dot > bestDot) {
        bestDot = dot;
        best = site;
      }
    });
    return Math.acos(Math.min(1, bestDot)) < 0.78 ? best : null;
  };
  const setHover = (site: number | null) => {
    const id = site === null ? null : continents[site]?.id ?? null;
    if (id === hovered) return;
    hovered = id;
    uniforms.uHover.value = site ?? -1;
    renderer.domElement.style.cursor = id ? "pointer" : dragging ? "grabbing" : "";
    options.onHover(id);
    invalidate();
  };
  // The canvas spans the whole hero; only the planet itself is draggable.
  const onPlanet = (event: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    return Math.hypot(event.clientX - rect.left - centreX, event.clientY - rect.top - centreY) < planetPx * 1.3;
  };
  const down = (event: PointerEvent) => {
    if (!onPlanet(event)) return;
    dragging = true;
    moved = 0;
    lastX = event.clientX;
    lastY = event.clientY;
    velocity = 0;
    renderer.domElement.setPointerCapture(event.pointerId);
    renderer.domElement.style.cursor = "grabbing";
  };
  const move = (event: PointerEvent) => {
    if (dragging) {
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      moved += Math.abs(dx) + Math.abs(dy);
      lastX = event.clientX;
      lastY = event.clientY;
      spin.rotation.y += dx * 0.0065;
      world.rotation.x = THREE.MathUtils.clamp(world.rotation.x + dy * 0.004, -0.35, 0.9);
      velocity = dx * 0.0065;
      invalidate();
      return;
    }
    const over = onPlanet(event);
    if (!over) {
      setHover(null);
      renderer.domElement.style.cursor = "";
      return;
    }
    setHover(pick(event));
    if (!hovered) renderer.domElement.style.cursor = "grab";
  };
  const up = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    try {
      renderer.domElement.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    if (moved < 6) {
      const site = pick(event);
      if (site !== null && continents[site]) options.onSelect(continents[site].id);
    }
    renderer.domElement.style.cursor = hovered ? "pointer" : onPlanet(event) ? "grab" : "";
  };
  const leave = () => {
    if (!dragging) setHover(null);
  };
  renderer.domElement.style.touchAction = "pan-y";
  renderer.domElement.addEventListener("pointerdown", down);
  renderer.domElement.addEventListener("pointermove", move);
  renderer.domElement.addEventListener("pointerup", up);
  renderer.domElement.addEventListener("pointercancel", up);
  renderer.domElement.addEventListener("pointerleave", leave);

  // ---------- labels follow continents and satellites ----------
  const projected = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const toCamera = new THREE.Vector3();
  const placeLabels = () => {
    const labels = options.labels();
    centres.forEach((centre, site) => {
      const element = labels.get(continents[site]?.id ?? "");
      if (!element) return;
      projected.copy(centre).multiplyScalar(RADIUS * 1.02);
      spin.localToWorld(projected);
      normal.copy(projected).normalize();
      toCamera.copy(camera.position).sub(projected).normalize();
      const facing = normal.dot(toCamera);
      projected.project(camera);
      element.style.transform = `translate(${((projected.x + 1) / 2) * width}px, ${((1 - projected.y) / 2) * height}px)`;
      element.dataset.visible = facing > 0.28 ? "true" : "false";
    });
    satellites.forEach((satellite) => {
      const element = labels.get(satellite.id);
      if (!element) return;
      satellite.body.getWorldPosition(projected);
      const behind = projected.z < 0 && Math.hypot(projected.x, projected.y) < RADIUS * 1.05;
      projected.project(camera);
      const px = ((projected.x + 1) / 2) * width;
      element.style.transform = `translate(${px}px, ${((1 - projected.y) / 2) * height}px)`;
      element.dataset.visible = behind ? "false" : "true";
      element.dataset.side = px > centreX ? "left" : "right";
    });
  };

  // ---------- render loop ----------
  let frame = 0;
  let running = true;
  let visible = true;
  let last = performance.now();
  let assembled = options.reducedMotion;
  const start = performance.now();
  const animate = !options.reducedMotion;
  function render() {
    renderer.render(scene, camera);
    placeLabels();
  }
  function tick(now: number) {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (animate) {
      uniforms.uTime.value = (now - start) / 1000;
      if (!assembled) {
        uniforms.uAssemble.value = Math.min(1.4, (now - start) / 1800);
        if (uniforms.uAssemble.value >= 1.4) assembled = true;
      }
      if (!dragging) {
        if (Math.abs(velocity) > 0.0002) {
          spin.rotation.y += velocity;
          velocity *= 0.94;
        } else if (!hovered) {
          spin.rotation.y += dt * 0.07;
        }
      }
      satellites.forEach((satellite) => {
        const angle = satellite.phase + uniforms.uTime.value * satellite.speed;
        satellite.body.position.set(Math.cos(angle) * satellite.radius, 0, Math.sin(angle) * satellite.radius);
      });
      stars.rotation.y += dt * 0.004;
    } else if (!dragging && Math.abs(velocity) > 0.0002) {
      spin.rotation.y += velocity;
      velocity *= 0.9;
    }
    render();
    if (running && visible && (animate || dragging || Math.abs(velocity) > 0.0002)) frame = requestAnimationFrame(tick);
  }
  function invalidate() {
    if (!frame && running && visible) frame = requestAnimationFrame(tick);
  }
  if (!animate) {
    satellites.forEach((satellite) => {
      satellite.body.position.set(Math.cos(satellite.phase) * satellite.radius, 0, Math.sin(satellite.phase) * satellite.radius);
    });
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting) && !document.hidden;
    if (visible) {
      last = performance.now();
      invalidate();
    }
  });
  visibility.observe(container);
  const onVisibility = () => {
    visible = !document.hidden;
    if (visible) {
      last = performance.now();
      invalidate();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  resize();

  return {
    update(list) {
      paint(list);
      (geometry.getAttribute("aColor") as THREE.BufferAttribute).needsUpdate = true;
      (geometry.getAttribute("aLit") as THREE.BufferAttribute).needsUpdate = true;
      invalidate();
    },
    dispose() {
      running = false;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibility.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      renderer.domElement.removeEventListener("pointerdown", down);
      renderer.domElement.removeEventListener("pointermove", move);
      renderer.domElement.removeEventListener("pointerup", up);
      renderer.domElement.removeEventListener("pointercancel", up);
      renderer.domElement.removeEventListener("pointerleave", leave);
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(material) ? material : material ? [material] : []).forEach((item) => item.dispose());
      });
      atlas.dispose();
      glow.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
