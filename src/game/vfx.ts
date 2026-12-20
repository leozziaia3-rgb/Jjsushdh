import * as THREE from 'three';

export interface RealisticFlameHandle {
  group: THREE.Group;
  update: (time: number, leanX: number, leanZ: number, intensity?: number) => void;
  dispose: () => void;
}

export interface RealisticFlameOptions {
  /** Flame height in meters (default 0.088 for oil lantern) */
  height?: number;
  /** Flame width in meters (default 0.042 for oil lantern) */
  width?: number;
  /** Phase offset so adjacent flames never flicker in sync */
  phase?: number;
  /** Show tiny braided charred cotton wick with glowing ember tip */
  showWick?: boolean;
  /** Show tight inner additive radial glow halo */
  showGlow?: boolean;
  /** Glow sprite scale multiplier */
  glowScale?: number;
  /** Warmth / brightness multiplier */
  brightness?: number;
}

/**
 * Generates a weathered carved stone plaque texture for the Gothic Mausoleum lintel.
 */
export function createMausoleumPlaqueTexture(anisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#383d42';
  ctx.fillRect(0, 0, 512, 128);

  // Subtle moss & rain streak weathering
  for (let i = 0; i < 65; i++) {
    const x = (i * 47) % 512;
    const w = 3 + (i % 7) * 2;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(32, 46, 28, 0.25)' : 'rgba(18, 22, 26, 0.28)';
    ctx.fillRect(x, 0, w, 50 + (i * 23) % 78);
  }

  // Carved border groove
  ctx.strokeStyle = 'rgba(14, 16, 18, 0.78)';
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, 488, 104);
  ctx.strokeStyle = 'rgba(170, 178, 185, 0.28)';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, 480, 96);

  // Carved serif inscription
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px Georgia, serif';
  ctx.fillStyle = 'rgba(12, 14, 16, 0.85)';
  ctx.fillText('MEMENTO MORI', 258, 52);
  ctx.fillStyle = '#8b9296';
  ctx.fillText('MEMENTO MORI', 256, 50);

  ctx.font = '600 22px Georgia, serif';
  ctx.fillStyle = 'rgba(12, 14, 16, 0.82)';
  ctx.fillText('·  MDCCCLXXXIV  ·', 257, 92);
  ctx.fillStyle = '#757d80';
  ctx.fillText('·  MDCCCLXXXIV  ·', 256, 90);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

const FLAME_VERT = /* glsl */ `
  attribute float aPlaneAngle;
  uniform float uTime;
  uniform float uPhase;
  uniform vec2 uLean;
  uniform float uHeight;
  uniform float uWidth;
  varying vec2 vUv;
  varying float vHeat;

  float fHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float fNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(fHash(i), fHash(i + vec2(1.0, 0.0)), u.x),
      mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vUv = uv;
    float h = uv.y; // 0 = wick base, 1 = flame tip
    float t = uTime * 3.8 + uPhase * 7.13;

    // Multi-frequency convective ripple & organic draft sway
    float swayX = (sin(t * 1.45) * 0.14 + sin(t * 3.17 + 1.2) * 0.07 + (fNoise(vec2(t * 0.9, h * 1.8)) - 0.5) * 0.18);
    float swayZ = (cos(t * 1.22 + 0.8) * 0.12 + sin(t * 2.85 + 2.4) * 0.06);

    float bendPow = h * h;
    float flutter = (sin(t * 5.2 - h * 6.5) * 0.032 + cos(t * 8.1 - h * 10.5) * 0.016) * h;

    vec3 pos = position;
    // Slight teardrop breath pulse in height and width
    float stretch = 1.0 + sin(t * 2.6) * 0.075 + (fNoise(vec2(t * 1.6, 0.3)) - 0.5) * 0.14;
    pos.x *= uWidth;
    pos.y *= uHeight * stretch;

    // Bend along wind lean + organic draft curl
    pos.x += (uLean.x * 0.85 + swayX) * uHeight * bendPow + flutter * uWidth;
    pos.z += (uLean.y * 0.85 + swayZ) * uHeight * bendPow;

    vHeat = 1.0 - h;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FLAME_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uPhase;
  uniform float uBrightness;
  varying vec2 vUv;
  varying float vHeat;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * noise(p);
      p = p * 2.06 + vec2(1.7, -3.1);
      a *= 0.5;
    }
    return s;
  }

  void main() {
    float t = uTime * 3.1 + uPhase * 5.71;
    // Normalized centered X (-1..1), Y (0 bottom wick -> 1 tip)
    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;

    // Rising domain-warped FBM turbulence advecting upward fast
    vec2 nUv = vec2(x * 1.45, y * 2.4 - t * 1.55);
    float warp = (fbm(nUv + vec2(0.0, -t * 0.45)) - 0.5) * (0.28 + y * 0.52);
    float detail = fbm(vec2(x * 2.6 + warp, y * 4.2 - t * 2.65));

    // Authentic teardrop candle/oil-lamp silhouette width curve
    float baseRound = smoothstep(0.0, 0.16, y);
    float tipTaper = pow(clamp(1.0 - y, 0.0, 1.0), 0.78);
    float profile = baseRound * tipTaper * 1.18 + 0.015;
    float dx = x + warp * 0.55;
    float radial = abs(dx) / max(profile, 0.001);

    // Smooth undulating tongue mask
    float tongueEdge = 1.0 - smoothstep(0.32, 0.96, radial + (detail - 0.46) * (0.34 + y * 0.52));
    float vertMask = smoothstep(0.0, 0.05, y) * smoothstep(1.0, 0.52, y + (detail - 0.5) * 0.24);
    float density = clamp(tongueEdge * vertMask, 0.0, 1.0);
    if (density < 0.02) discard;

    // Inner incandescent teardrop core mask (tighter so fiery orange tongue reads clearly even near flashlight)
    float coreDist = length(vec2(dx * 2.15, (y - 0.22) * 2.55));
    float whiteCore = smoothstep(0.56, 0.05, coreDist + (detail - 0.5) * 0.1);

    // Authentic sapphire-blue oxygen-rich lower combustion rim right above wick!
    float blueBase = smoothstep(0.32, 0.02, y)
                   * smoothstep(1.0, 0.28, radial)
                   * smoothstep(0.14, 0.52, abs(dx) + (0.16 - y) * 0.92);

    // Physically plausible rich blackbody flame color ramp (saturated orange/amber body)
    vec3 crimsonTip = vec3(0.92, 0.12, 0.01);
    vec3 orangeBody = vec3(1.0, 0.36, 0.03);
    vec3 amberMid   = vec3(1.0, 0.68, 0.14);
    vec3 whiteHot   = vec3(1.0, 0.94, 0.72);
    vec3 blueComb   = vec3(0.12, 0.44, 1.0);

    float temp = clamp((1.0 - y) * 0.68 + (1.0 - radial) * 0.38 + (detail - 0.45) * 0.24, 0.0, 1.0);
    vec3 col = mix(crimsonTip, orangeBody, smoothstep(0.06, 0.36, temp));
    col = mix(col, amberMid, smoothstep(0.38, 0.74, temp));
    col = mix(col, whiteHot, whiteCore * 0.88);

    // Blend vivid translucent blue oxygen combustion base hugging wick rim
    col = mix(col, blueComb, clamp(blueBase * 0.95, 0.0, 0.95));

    // Tiny subtle dark inner hollow right against the charred wick tip
    float wickHollow = smoothstep(0.13, 0.0, length(vec2(x * 2.5, (y - 0.04) * 3.8)));
    col *= (1.0 - wickHollow * 0.58);

    // Live micro-flicker luminance pulse
    float lum = (0.92 + 0.1 * sin(t * 6.3 + detail * 4.0)) * uBrightness;
    float alpha = clamp(density * (0.82 + whiteCore * 0.18 + blueBase * 0.14), 0.0, 1.0);

    gl_FragColor = vec4(col * lum * (0.8 + whiteCore * 0.65), alpha);
  }
`;

// Shared glow sprite canvas (soft warm golden core -> delicate amber falloff)
let _sharedFlameGlowTex: THREE.CanvasTexture | null = null;
function getFlameGlowTexture(): THREE.CanvasTexture {
  if (_sharedFlameGlowTex) return _sharedFlameGlowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255, 240, 195, 0.92)');
  g.addColorStop(0.18, 'rgba(255, 185, 92, 0.62)');
  g.addColorStop(0.45, 'rgba(255, 118, 32, 0.22)');
  g.addColorStop(0.76, 'rgba(210, 68, 12, 0.05)');
  g.addColorStop(1.0, 'rgba(180, 40, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  _sharedFlameGlowTex = t;
  return t;
}

let _sharedFlamePlaneGeo: THREE.PlaneGeometry | null = null;
let _sharedWickGeo: THREE.BoxGeometry | null = null;
let _sharedEmberGeo: THREE.BoxGeometry | null = null;
let _sharedWickMat: THREE.MeshStandardMaterial | null = null;

function getSharedFlameResources() {
  if (!_sharedFlamePlaneGeo) {
    _sharedFlamePlaneGeo = new THREE.PlaneGeometry(1, 1, 4, 12);
    _sharedFlamePlaneGeo.translate(0, 0.5, 0); // pivot at wick base y=0
  }
  if (!_sharedWickGeo) {
    _sharedWickGeo = new THREE.BoxGeometry(1, 1, 1);
  }
  if (!_sharedEmberGeo) {
    _sharedEmberGeo = new THREE.BoxGeometry(1, 1, 1);
  }
  if (!_sharedWickMat) {
    _sharedWickMat = new THREE.MeshStandardMaterial({ color: 0x161210, roughness: 0.96, metalness: 0.0 });
  }
  return {
    planeGeo: _sharedFlamePlaneGeo,
    wickGeo: _sharedWickGeo,
    emberGeo: _sharedEmberGeo,
    wickMat: _sharedWickMat,
  };
}

/**
 * Multi-plane crossed volumetric GLSL oil/candle flame readable crisply from ANY 360° angle
 * (zero flat sprite artifacts, authentic blue wick combustion base, white-hot inner core,
 * turbulent amber-orange tongue, and charred cotton wick ember!).
 */
export function createRealisticFlame(opts: RealisticFlameOptions = {}): RealisticFlameHandle {
  const height = opts.height ?? 0.092;
  const width = opts.width ?? 0.046;
  const phase = opts.phase ?? Math.random() * 10;
  const showWick = opts.showWick ?? true;
  const showGlow = opts.showGlow ?? true;
  const brightness = opts.brightness ?? 1.45;
  const glowScale = opts.glowScale ?? height * 2.9;

  const shared = getSharedFlameResources();
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // Optional braided charred cotton wick + glowing ember rim directly under flame base
  let emberMat: THREE.MeshBasicMaterial | null = null;
  if (showWick) {
    const wick = new THREE.Mesh(shared.wickGeo, shared.wickMat);
    wick.scale.set(width * 0.26, height * 0.22, width * 0.09);
    wick.position.y = -height * 0.06;
    group.add(wick);

    emberMat = new THREE.MeshBasicMaterial({ color: 0xff6b22 });
    const ember = new THREE.Mesh(shared.emberGeo, emberMat);
    ember.scale.set(width * 0.27, height * 0.045, width * 0.1);
    ember.position.y = height * 0.02;
    group.add(ember);

    disposables.push(emberMat);
  }

  // 3 crossed curved teardrop flame ribbons sharing one singleton geometry buffer
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uPhase: { value: phase },
      uLean: { value: new THREE.Vector2(0, 0) },
      uHeight: { value: height },
      uWidth: { value: width },
      uBrightness: { value: brightness },
    },
    vertexShader: FLAME_VERT,
    fragmentShader: FLAME_FRAG,
  });
  disposables.push(mat);

  // Inner + 2 angled outer crossed ribbons for rich 3D volume inside glass
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(shared.planeGeo, mat);
    m.rotation.y = (i / 3) * Math.PI;
    m.renderOrder = 8;
    group.add(m);
  }

  // Tiny soft additive heat glow right around flame core inside glass globe
  let glowSprite: THREE.Sprite | null = null;
  let glowMat: THREE.SpriteMaterial | null = null;
  if (showGlow) {
    glowMat = new THREE.SpriteMaterial({
      map: getFlameGlowTexture(),
      color: 0xffae52,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    glowSprite = new THREE.Sprite(glowMat);
    glowSprite.position.y = height * 0.34;
    glowSprite.scale.set(glowScale, glowScale * 1.15, 1);
    glowSprite.renderOrder = 7;
    group.add(glowSprite);
    disposables.push(glowMat);
  }

  return {
    group,
    update: (time: number, leanX: number, leanZ: number, intensity = 1.0) => {
      mat.uniforms.uTime.value = time;
      mat.uniforms.uLean.value.set(leanX, leanZ);
      mat.uniforms.uBrightness.value = brightness * intensity;
      if (glowSprite && glowMat) {
        const pulse = 0.9 + Math.sin(time * 9.8 + phase) * 0.08 + Math.cos(time * 18.4 + phase * 2) * 0.04;
        glowSprite.scale.set(glowScale * pulse * intensity, glowScale * 1.15 * pulse * intensity, 1);
        glowMat.opacity = 0.48 * Math.min(1.2, intensity);
      }
      if (emberMat) {
        const ep = 0.72 + Math.sin(time * 11.4 + phase) * 0.28;
        emberMat.color.setRGB(1.0 * ep, 0.36 * ep, 0.08 * ep);
      }
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}


export interface DynamicRainUpdateParams {
  time: number;
  camPos: THREE.Vector3;
  camFwd: THREE.Vector3;
  windX: number;
  windZ: number;
  playerVx: number;
  playerVz: number;
  rainIntensity: number;
  flashlightOn: boolean;
  flash: number;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  skyColor: THREE.Color;
}

/**
 * Pure-GPU toroidal 3D rain volume centered on camera (zero per-particle CPU updates).
 * Rain streaks stretch dynamically along relative velocity (terminal + wind - player velocity),
 * exhibit Mie forward scattering near sun, moon, flashlight, and lightning, and stay excluded
 * from dry cabin interiors.
 */
export class DynamicRainSystem {
  public readonly mesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.InstancedBufferGeometry;

  constructor(
    count: number,
    cabins: ReadonlyArray<{ x: number; z: number; rotY: number }>,
    cabinDim: { centerX: number; halfW: number; halfD: number }
  ) {
    const baseGeo = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = baseGeo.index;
    geo.attributes.position = baseGeo.attributes.position;
    geo.attributes.uv = baseGeo.attributes.uv;
    baseGeo.dispose();

    const offsets = new Float32Array(count * 3);
    const seeds = new Float32Array(count * 4); // x=speed, y=length, z=thickness, w=phase
    for (let i = 0; i < count; i++) {
      offsets[i * 3] = Math.random();
      offsets[i * 3 + 1] = Math.random();
      offsets[i * 3 + 2] = Math.random();
      seeds[i * 4] = 0.72 + Math.random() * 0.72;
      seeds[i * 4 + 1] = 0.45 + Math.random() * 0.65;
      seeds[i * 4 + 2] = 0.008 + Math.random() * 0.011;
      seeds[i * 4 + 3] = Math.random() * 100.0;
    }
    geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.instanceCount = count;
    this.geometry = geo;

    const cabinVecs = cabins.map((c) => new THREE.Vector4(c.x, c.z, Math.cos(c.rotY), Math.sin(c.rotY)));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
        uRelVel: { value: new THREE.Vector3(-4.2, -16.5, -2.0) },
        uIntensity: { value: 0.8 },
        uLightOn: { value: 1.0 },
        uFlash: { value: 0.0 },
        uSunDir: { value: new THREE.Vector3(0.3, 0.5, -0.8) },
        uMoonDir: { value: new THREE.Vector3(-0.4, 0.6, -0.6) },
        uSkyColor: { value: new THREE.Color(0x6d90ba) },
        uBoxHalf: { value: new THREE.Vector3(32.0, 22.0, 32.0) },
        uCabins: { value: cabinVecs },
        uCabinBox: { value: new THREE.Vector3(cabinDim.centerX, cabinDim.halfW + 0.3, cabinDim.halfD + 0.3) },
        uCheckCabins: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec4 aSeed;
        uniform float uTime;
        uniform vec3 uCamPos;
        uniform vec3 uRelVel;
        uniform float uIntensity;
        uniform vec3 uBoxHalf;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vFade;
        varying float vDropId;

        void main() {
          vUv = uv;
          vDropId = aSeed.w;
          // Hide surplus streaks smoothly as precipitation decreases
          float activeMask = smoothstep(aOffset.z * 0.96, aOffset.z * 0.96 + 0.06, uIntensity);
          if (activeMask < 0.02) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            vFade = 0.0;
            vWorldPos = vec3(0.0);
            return;
          }

          vec3 span = uBoxHalf * 2.0;
          vec3 advected = aOffset * span + uRelVel * (uTime * aSeed.x + aSeed.w);
          vec3 local = mod(advected - uCamPos + uBoxHalf, span) - uBoxHalf;
          vec3 center = uCamPos + local;

          // Stretch ribbon physically along relative drop velocity vector
          vec3 vDir = normalize(uRelVel);
          vec3 toCam = normalize(uCamPos - center);
          vec3 right = normalize(cross(vDir, toCam) + vec3(0.0001, 0.0, 0.0));
          float speedMag = length(uRelVel);
          float streakLen = aSeed.y * (0.55 + speedMag * 0.055);
          float dist = length(local);
          float thick = aSeed.z * (1.0 + clamp(dist * 0.032, 0.0, 1.2));

          vec3 worldPos = center
                        + right * (position.x * thick)
                        + vDir * (position.y * streakLen);

          vWorldPos = worldPos;
          float distFade = smoothstep(1.4, 3.2, dist) * (1.0 - smoothstep(uBoxHalf.x * 0.62, uBoxHalf.x, dist));
          float heightFade = smoothstep(-3.0, 2.0, center.y);
          vFade = distFade * heightFade * activeMask;
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uCamPos;
        uniform vec3 uCamFwd;
        uniform float uLightOn;
        uniform float uFlash;
        uniform float uIntensity;
        uniform vec3 uSunDir;
        uniform vec3 uMoonDir;
        uniform vec3 uSkyColor;
        uniform vec4 uCabins[4];
        uniform vec3 uCabinBox;
        uniform float uCheckCabins;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying float vFade;
        varying float vDropId;

        void main() {
          if (vFade < 0.01) discard;

          // Exclude dry cabin interiors (skipped on GPU when camera is far from all cabins)
          if (uCheckCabins > 0.5) {
            for (int i = 0; i < 4; i++) {
              vec4 c = uCabins[i];
              float dx = vWorldPos.x - c.x;
              float dz = vWorldPos.z - c.y;
              float lx = dx * c.z - dz * c.w;
              float lz = dx * c.w + dz * c.z;
              if (abs(lx - uCabinBox.x) < uCabinBox.y && abs(lz) < uCabinBox.z && vWorldPos.y < 5.6) {
                discard;
              }
            }
          }

          float coreX = pow(max(0.0, sin(vUv.x * 3.14159265)), 2.2);
          float tailY = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.14, vUv.y);
          float glint = 0.72 + 0.28 * sin(vDropId * 31.7 + vUv.y * 8.0);
          float shape = coreX * tailY * vFade * glint;

          vec3 toDrop = vWorldPos - uCamPos;
          float d = length(toDrop);
          vec3 rd = toDrop / max(d, 0.001);

          // Mie forward scatter toward sun, moon, lightning, and player flashlight cone!
          float mieSun = pow(max(0.0, dot(rd, uSunDir)), 6.0) * smoothstep(-0.05, 0.15, uSunDir.y) * 1.45;
          float mieMoon = pow(max(0.0, dot(rd, uMoonDir)), 5.0) * smoothstep(-0.05, 0.15, uMoonDir.y) * 0.65;
          float beamDot = max(0.0, dot(rd, normalize(uCamFwd)));
          float beamCone = smoothstep(0.84, 0.992, beamDot) * exp(-d * 0.075) * uLightOn;

          vec3 baseCol = uSkyColor * (0.28 + mieSun * 0.55 + mieMoon * 0.65 + uFlash * 1.55);
          vec3 beamCol = vec3(1.0, 0.88, 0.68) * beamCone * 1.85;
          vec3 col = baseCol + beamCol;
          float alpha = shape * clamp(0.14 + uIntensity * 0.26 + beamCone * 0.42 + uFlash * 0.34, 0.0, 0.85);
          if (alpha < 0.006) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  public update(params: DynamicRainUpdateParams): void {
    const u = this.material.uniforms;
    u.uTime.value = params.time;
    u.uCamPos.value.copy(params.camPos);
    u.uCamFwd.value.copy(params.camFwd);
    // Relative velocity: rain terminal (-16.8 m/s) + wind vector - player motion
    u.uRelVel.value.set(
      params.windX - params.playerVx,
      -16.8 - params.rainIntensity * 4.5,
      params.windZ - params.playerVz
    );
    u.uIntensity.value = params.rainIntensity;
    u.uLightOn.value = params.flashlightOn ? 1.0 : 0.0;
    u.uFlash.value = params.flash;
    u.uSunDir.value.copy(params.sunDir);
    u.uMoonDir.value.copy(params.moonDir);
    u.uSkyColor.value.copy(params.skyColor);
    const cabinArr = u.uCabins.value as THREE.Vector4[];
    let nearCabin = false;
    const cx = params.camPos.x;
    const cz = params.camPos.z;
    for (let i = 0; i < cabinArr.length; i++) {
      const dx = cx - cabinArr[i].x;
      const dz = cz - cabinArr[i].y;
      if (dx * dx + dz * dz < 46 * 46) {
        nearCabin = true;
        break;
      }
    }
    u.uCheckCabins.value = nearCabin ? 1.0 : 0.0;
    this.mesh.visible = params.rainIntensity > 0.015;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * HDR procedural branched lightning bolt generator (midpoint displacement + recursive forks)
 * with bright white-blue plasma core & additive violet-cyan bloom halo ribbons.
 */
export class LightningBoltSystem {
  public readonly group = new THREE.Group();
  private readonly coreLine: THREE.LineSegments;
  private readonly haloLine: THREE.LineSegments;
  private readonly coreMat: THREE.LineBasicMaterial;
  private readonly haloMat: THREE.LineBasicMaterial;
  private readonly maxSegments = 512;
  private readonly posBuffer: Float32Array;
  private life = 0;
  private duration = 0.20;

  constructor() {
    this.posBuffer = new Float32Array(this.maxSegments * 2 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.posBuffer, 3));
    geo.setDrawRange(0, 0);

    this.coreMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(2.8, 3.1, 4.2), // HDR plasma core
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.haloMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(0.85, 1.15, 2.2),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.coreLine = new THREE.LineSegments(geo, this.coreMat);
    this.haloLine = new THREE.LineSegments(geo, this.haloMat);
    this.coreLine.frustumCulled = false;
    this.haloLine.frustumCulled = false;
    this.coreLine.renderOrder = 11;
    this.haloLine.renderOrder = 10;
    this.group.add(this.haloLine, this.coreLine);
    this.group.visible = false;
  }

  public strike(originX: number, originY: number, originZ: number, intensity = 1.0): void {
    let segIdx = 0;
    const emit = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
      if (segIdx >= this.maxSegments) return;
      const o = segIdx * 6;
      this.posBuffer[o] = ax;
      this.posBuffer[o + 1] = ay;
      this.posBuffer[o + 2] = az;
      this.posBuffer[o + 3] = bx;
      this.posBuffer[o + 4] = by;
      this.posBuffer[o + 5] = bz;
      segIdx++;
    };

    const subdivide = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      jitter: number,
      depth: number,
      allowBranch: boolean
    ) => {
      if (depth <= 0 || segIdx >= this.maxSegments - 8) {
        emit(ax, ay, az, bx, by, bz);
        return;
      }
      const mx = (ax + bx) * 0.5 + (Math.random() - 0.5) * jitter;
      const my = (ay + by) * 0.5 + (Math.random() - 0.5) * jitter * 0.35;
      const mz = (az + bz) * 0.5 + (Math.random() - 0.5) * jitter;
      subdivide(ax, ay, az, mx, my, mz, jitter * 0.54, depth - 1, allowBranch);
      subdivide(mx, my, mz, bx, by, bz, jitter * 0.54, depth - 1, false);
      if (allowBranch && depth >= 2 && Math.random() < 0.65) {
        const bLen = 14 + Math.random() * 22;
        const bx2 = mx + (Math.random() - 0.5) * bLen * 1.4;
        const by2 = my - bLen * (0.65 + Math.random() * 0.45);
        const bz2 = mz + (Math.random() - 0.5) * bLen * 1.4;
        subdivide(mx, my, mz, bx2, by2, bz2, jitter * 0.58, depth - 2, false);
      }
    };

    const endX = originX + (Math.random() - 0.5) * 28;
    const endZ = originZ + (Math.random() - 0.5) * 28;
    subdivide(originX, originY + 42, originZ, endX, -2, endZ, 16, 5, true);

    const geo = this.coreLine.geometry;
    geo.setDrawRange(0, segIdx * 2);
    geo.attributes.position.needsUpdate = true;
    this.life = this.duration;
    this.coreMat.opacity = Math.min(1.0, intensity);
    this.haloMat.opacity = Math.min(0.65, intensity * 0.55);
    this.group.visible = true;
  }

  public update(dt: number): void {
    if (this.life <= 0) return;
    this.life = Math.max(0, this.life - dt);
    const k = this.life / this.duration;
    const flicker = k * (0.72 + 0.28 * Math.sin(this.life * 110));
    this.coreMat.opacity = flicker;
    this.haloMat.opacity = flicker * 0.55;
    if (this.life <= 0) this.group.visible = false;
  }

  public dispose(): void {
    this.coreLine.geometry.dispose();
    this.coreMat.dispose();
    this.haloMat.dispose();
  }
}

