import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

export const MOON_GLOBE_RADIUS = 3000;
export const MOON_GLOBE_CENTER_Y = -3035;

/** Deterministic pseudo-noise helpers for cratered mare/highland procedural shading. */
function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

function fbm3(x: number, y: number, z: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.8;
  for (let o = 0; o < 4; o++) {
    const nx = x * freq;
    const ny = y * freq;
    const nz = z * freq;
    const n =
      Math.sin(nx * 2.1 + Math.cos(ny * 1.7)) *
      Math.cos(nz * 2.3 - Math.sin(nx * 1.3)) *
      0.5 +
      0.5;
    sum += n * amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum;
}

const MACRO_CRATERS: ReadonlyArray<{
  dir: [number, number, number];
  angRadius: number;
  depth: number;
  brightRays?: boolean;
}> = [
  { dir: [0.38, 0.72, 0.58], angRadius: 0.24, depth: 34, brightRays: true },
  { dir: [-0.52, 0.65, 0.55], angRadius: 0.19, depth: 28 },
  { dir: [0.68, 0.28, -0.67], angRadius: 0.28, depth: 42, brightRays: true },
  { dir: [-0.71, -0.25, 0.66], angRadius: 0.32, depth: 48 },
  { dir: [0.15, -0.58, 0.80], angRadius: 0.22, depth: 36, brightRays: true },
  { dir: [-0.28, 0.44, -0.85], angRadius: 0.26, depth: 38 },
  { dir: [0.85, -0.18, 0.49], angRadius: 0.18, depth: 26 },
  { dir: [-0.88, 0.12, -0.45], angRadius: 0.21, depth: 32 },
  { dir: [0.10, -0.82, -0.56], angRadius: 0.30, depth: 44 },
  { dir: [-0.42, -0.68, -0.60], angRadius: 0.25, depth: 35, brightRays: true },
  { dir: [0.55, 0.52, -0.65], angRadius: 0.16, depth: 24 },
  { dir: [0.22, 0.56, 0.80], angRadius: 0.15, depth: 22 },
  { dir: [-0.62, 0.50, -0.60], angRadius: 0.17, depth: 25 },
  { dir: [0.44, -0.42, 0.79], angRadius: 0.20, depth: 30 },
];

/** Evaluates normalized spherical lunar displacement and regolith/maria shading at unit direction (ux, uy, uz). */
export function sampleMoonSphereSurface(
  ux: number,
  uy: number,
  uz: number,
): { radialOffset: number; shade: number } {
  // Large-scale mare basins (darker basalt lowlands) vs bright highlands
  const mareField =
    fbm3(ux + 1.4, uy - 0.7, uz + 2.1) +
    0.25 * Math.sin(ux * 3.1 - uz * 2.4) * Math.cos(uy * 2.7 + 0.5);
  const isMare = mareField < 0.54;
  let shade = isMare
    ? 0.22 + (mareField / 0.54) * 0.16
    : 0.40 + ((mareField - 0.54) / 0.65) * 0.26;
  let disp = isMare ? -14 : 10;

  // Deterministic medium craters across sphere
  for (let i = 0; i < MACRO_CRATERS.length; i++) {
    const c = MACRO_CRATERS[i];
    const dot = THREE.MathUtils.clamp(
      ux * c.dir[0] + uy * c.dir[1] + uz * c.dir[2],
      -1,
      1,
    );
    const ang = Math.acos(dot);
    const u = ang / c.angRadius;
    if (u < 1.35) {
      if (u < 0.88) {
        const t = u / 0.88;
        disp -= c.depth * (1 - t * t);
        shade -= 0.045 * (1 - t);
      } else {
        const t = (u - 0.88) / 0.47;
        const rim = Math.sin((1 - t) * Math.PI) * 0.35;
        disp += c.depth * 0.24 * rim;
        shade += 0.08 * rim;
      }
      if (c.brightRays && u >= 0.85 && u < 1.35) {
        const ray = 0.5 + 0.5 * Math.sin(Math.atan2(ux - c.dir[0], uz - c.dir[2]) * 11 + i);
        shade += 0.055 * ray * (1 - (u - 0.85) / 0.5);
      }
    }
  }

  // Subtle fine grain
  const grain = (hash3(ux * 17, uy * 17, uz * 17) - 0.5) * 0.04;
  return {
    radialOffset: disp,
    shade: THREE.MathUtils.clamp(shade + grain, 0.16, 0.72),
  };
}

/**
 * Full 360-degree multi-magnitude deep-space starfield surrounding the spherical Moon.
 */
export function DeepSpaceStarfield() {
  const geometry = useMemo(() => {
    const count = 1800;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    let s = 13379;
    const nextRand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < count; i++) {
      const u = nextRand();
      const v = nextRand();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = 15000 + nextRand() * 5000;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) - 1800;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const brightness = 0.5 + nextRand() * 0.5;
      const tint = nextRand();
      colors[i * 3] = brightness * (tint > 0.7 ? 1.0 : 0.86);
      colors[i * 3 + 1] = brightness * (tint < 0.25 ? 0.92 : 0.95);
      colors[i * 3 + 2] = brightness * (tint > 0.7 ? 0.85 : 1.0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }, []);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial vertexColors size={2.2} sizeAttenuation={false} />
    </points>
  );
}

/**
 * Full 3D Spherical Moon Globe sitting cleanly beneath the 800m x 800m high-res landing plateau.
 * Visible in Orbital Overview / Moon Globe view and curving realistically down beyond the horizon.
 */
export function FullMoonSphere() {
  const geometry = useMemo(() => {
    const geo = new THREE.SphereGeometry(MOON_GLOBE_RADIUS, 96, 64);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const rLen = Math.hypot(x, y, z) || 1;
      const ux = x / rLen;
      const uy = y / rLen;
      const uz = z / rLen;

      const { radialOffset, shade } = sampleMoonSphereSurface(ux, uy, uz);
      // Smoothly tuck top polar cap (inside landing apron r < 1180 m) just beneath horizon skirt
      const horizR = Math.hypot(x, z);
      const polarTuck =
        uy > 0 && horizR < 1260
          ? -190 * Math.pow(1 - horizR / 1260, 2)
          : 0;
      const finalR = MOON_GLOBE_RADIUS + radialOffset + polarTuck;

      pos.setXYZ(i, ux * finalR, uy * finalR, uz * finalR);
      colors[i * 3] = shade * 0.98;
      colors[i * 3 + 1] = shade * 0.99;
      colors[i * 3 + 2] = shade * 1.03;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }, []);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh position={[0, MOON_GLOBE_CENTER_Y, 0]} geometry={geometry} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.95} metalness={0.03} />
    </mesh>
  );
}

/**
 * Distant Earthrise marble & visible Solar Corona disc in deep lunar space above the curved horizon.
 */
export function CelestialEarthAndSun({
  sunPosition,
}: {
  sunPosition: [number, number, number];
}) {
  const earthTexture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Deep ocean backdrop
      const grad = ctx.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, '#dbeafe');
      grad.addColorStop(0.12, '#0c4a6e');
      grad.addColorStop(0.5, '#075985');
      grad.addColorStop(0.88, '#0c4a6e');
      grad.addColorStop(1, '#e0f2fe');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 128);

      // Stylized landmasses
      ctx.fillStyle = '#3f7d4c';
      const blobs = [
        [52, 46, 26, 18],
        [72, 66, 16, 20],
        [134, 48, 22, 16],
        [146, 70, 14, 18],
        [176, 44, 28, 16],
        [196, 82, 16, 12],
      ];
      for (const [bx, by, rx, ry] of blobs) {
        ctx.beginPath();
        ctx.ellipse(bx, by, rx, ry, 0.35, 0, Math.PI * 2);
        ctx.fill();
      }

      // Swirling atmospheric cloud bands
      ctx.fillStyle = 'rgba(248, 250, 252, 0.58)';
      for (let i = 0; i < 18; i++) {
        const cx = ((i * 47) % 240) + 8;
        const cy = 22 + ((i * 29) % 84);
        ctx.beginPath();
        ctx.ellipse(cx, cy, 24 + (i % 4) * 6, 4 + (i % 3), 0.12, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

  useEffect(() => () => earthTexture.dispose(), [earthTexture]);

  // Scale distant visible solar disc far beyond star radius in direction of active sunlight
  const sunSkyPos = useMemo<[number, number, number]>(() => {
    const v = new THREE.Vector3(...sunPosition).normalize().multiplyScalar(12500);
    return [v.x, v.y, v.z];
  }, [sunPosition]);

  return (
    <group>
      {/* Distant Earthrise above lunar horizon */}
      <group position={[-4600, 1950, -9800]} rotation={[0.25, -0.8, 0.15]}>
        <mesh>
          <sphereGeometry args={[580, 32, 24]} />
          <meshStandardMaterial
            map={earthTexture}
            roughness={0.78}
            metalness={0.05}
            emissive="#0c4a6e"
            emissiveIntensity={0.22}
          />
        </mesh>
        {/* Subtle atmospheric Rayleigh rim halo */}
        <mesh scale={1.045}>
          <sphereGeometry args={[580, 28, 20]} />
          <meshBasicMaterial
            color="#38bdf8"
            transparent
            opacity={0.14}
            side={THREE.BackSide}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Distant Solar Photosphere & Corona */}
      <group position={sunSkyPos}>
        <mesh>
          <sphereGeometry args={[280, 16, 12]} />
          <meshBasicMaterial color="#fffbeb" />
        </mesh>
        <mesh scale={2.1}>
          <sphereGeometry args={[280, 16, 12]} />
          <meshBasicMaterial
            color="#fde68a"
            transparent
            opacity={0.2}
            depthWrite={false}
          />
        </mesh>
      </group>
    </group>
  );
}
