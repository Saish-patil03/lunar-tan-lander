import { useEffect, useMemo, useRef, useState } from 'react';
import { ThreeEvent, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  computeMoonQuaternionForSite,
  uvToLatLon,
} from '../sim/lunarSites';

export const MOON_GLOBE_RADIUS = 12000;
export const MOON_GLOBE_CENTER_Y = -12003;

export type MoonTextureStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Loads the 6-face starfield cubemap from `/assets/starfield/` onto `scene.background`
 * using modern `THREE.CubeTextureLoader` (`SRGBColorSpace`) with full disposal on unmount.
 */
export function StarfieldSkybox() {
  const { scene, invalidate } = useThree();

  useEffect(() => {
    let cancelled = false;
    let loadedCube: THREE.CubeTexture | null = null;
    const prevBg = scene.background;

    const loader = new THREE.CubeTextureLoader();
    loader.setPath('/assets/starfield/');
    // CubeTextureLoader face order: [+X, -X, +Y, -Y, +Z, -Z]
    loader.load(
      ['right.png', 'left.png', 'top.png', 'bottom.png', 'front.png', 'back.png'],
      (cubeTex) => {
        if (cancelled) {
          cubeTex.dispose();
          return;
        }
        cubeTex.colorSpace = THREE.SRGBColorSpace;
        loadedCube = cubeTex;
        scene.background = cubeTex;
        invalidate();
      },
      undefined,
      () => {
        // Silently keep deep-space fallback color + procedural points if offline/missing
      },
    );

    return () => {
      cancelled = true;
      if (loadedCube && scene.background === loadedCube) {
        scene.background = prevBg instanceof THREE.Color ? prevBg : new THREE.Color('#02040a');
      }
      loadedCube?.dispose();
    };
  }, [scene, invalidate]);

  return null;
}

/**
 * Full 360-degree multi-magnitude deep-space starfield points layer (subtle depth overlay
 * and instant star backdrop while cube skybox tiles finish streaming).
 */
export function DeepSpaceStarfield() {
  const geometry = useMemo(() => {
    const count = 1400;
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
      const r = 70000 + nextRand() * 20000;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) - 6000;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const brightness = 0.45 + nextRand() * 0.55;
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
      <pointsMaterial vertexColors size={2.0} sizeAttenuation={false} />
    </points>
  );
}

/**
 * Reusable loader hook for NASA LRO 4K lunar albedo (sRGB) + 4K tangent-space normal map (linear)
 * with mobile/low-res 1024x512 fallback, max anisotropy, and deterministic GPU cleanup.
 */
export function useLunarMaps(
  gl: THREE.WebGLRenderer,
  invalidate: () => void,
  onStatusChange?: (status: MoonTextureStatus) => void,
): { colorMap: THREE.Texture | null; normalMap: THREE.Texture | null } {
  const [maps, setMaps] = useState<{
    colorMap: THREE.Texture | null;
    normalMap: THREE.Texture | null;
  }>({ colorMap: null, normalMap: null });

  useEffect(() => {
    let cancelled = false;
    let colorTex: THREE.Texture | null = null;
    let normTex: THREE.Texture | null = null;

    const useLowResFallback =
      (typeof window !== 'undefined' && window.innerWidth < 768) ||
      gl.capabilities.maxTextureSize < 4096;

    const colorUrl = useLowResFallback ? '/assets/moon1024x512.jpg' : '/assets/moon.jpg';
    const normalUrl = useLowResFallback ? '/assets/normal1024x512.jpg' : '/assets/normal.jpg';

    onStatusChange?.('loading');
    const loader = new THREE.TextureLoader();
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    let loadedCount = 0;

    const handleLoaded = () => {
      loadedCount++;
      if (loadedCount === 2 && !cancelled && colorTex && normTex) {
        setMaps({ colorMap: colorTex, normalMap: normTex });
        onStatusChange?.('ready');
        invalidate();
      }
    };

    const handleError = () => {
      if (!cancelled) {
        onStatusChange?.('error');
        invalidate();
      }
    };

    loader.load(
      colorUrl,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        colorTex = tex;
        handleLoaded();
      },
      undefined,
      handleError,
    );

    loader.load(
      normalUrl,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = maxAniso;
        tex.needsUpdate = true;
        normTex = tex;
        handleLoaded();
      },
      undefined,
      handleError,
    );

    return () => {
      cancelled = true;
      colorTex?.dispose();
      normTex?.dispose();
      onStatusChange?.('idle');
    };
  }, [gl, invalidate, onStatusChange]);

  return maps;
}

/**
 * Modernized Full 3D Moon Globe (`SphereGeometry(R, 128, 128)` with `MeshStandardMaterial`
 * aligned via quaternion so ANY chosen selenographic (latDeg, lonDeg) sits cleanly under the
 * Phase 4 landing zone, plus click-to-retarget support in Full Moon orbital view).
 */
export function FullMoonSphere({
  isGlobeView = false,
  landingSiteLatDeg = -89.5,
  landingSiteLonDeg = 0,
  onStatusChange,
  onPickCoords,
}: {
  isGlobeView?: boolean;
  landingSiteLatDeg?: number;
  landingSiteLonDeg?: number;
  onStatusChange?: (status: MoonTextureStatus) => void;
  onPickCoords?: (latDeg: number, lonDeg: number) => void;
}) {
  const { gl, invalidate } = useThree();
  const maps = useLunarMaps(gl, invalidate, onStatusChange);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const geometry = useMemo(
    () => new THREE.SphereGeometry(MOON_GLOBE_RADIUS, 128, 128, 0),
    [],
  );
  const normalScale = useMemo(
    () => new THREE.Vector2(isGlobeView ? 1.35 : 0.14, isGlobeView ? 1.35 : 0.14),
    [isGlobeView],
  );
  const siteQuaternion = useMemo(() => {
    const [qx, qy, qz, qw] = computeMoonQuaternionForSite(
      landingSiteLatDeg,
      landingSiteLonDeg,
    );
    return new THREE.Quaternion(qx, qy, qz, qw);
  }, [landingSiteLatDeg, landingSiteLonDeg]);

  const matRef = useRef<THREE.MeshStandardMaterial>(null);
  const maskUniformRef = useRef({ value: isGlobeView ? 0.0 : 292.0 });

  useEffect(() => {
    maskUniformRef.current.value = isGlobeView ? 0.0 : 292.0;
    invalidate();
  }, [isGlobeView, landingSiteLatDeg, landingSiteLonDeg, invalidate]);

  const handleBeforeCompile = useMemo(
    () => (shader: THREE.WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uMaskRadius = maskUniformRef.current;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec2 vMoonWorldXZ;',
        )
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\nvec4 moonWorldPos = modelMatrix * vec4(transformed, 1.0);\nvMoonWorldXZ = moonWorldPos.xz;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uMaskRadius;\nvarying vec2 vMoonWorldXZ;',
        )
        .replace(
          '#include <clipping_planes_fragment>',
          '#include <clipping_planes_fragment>\nif (uMaskRadius > 0.5 && length(vMoonWorldXZ) < uMaskRadius) { discard; }',
        );
    },
    [],
  );

  useEffect(() => () => geometry.dispose(), [geometry]);

  useEffect(() => {
    const mat = matRef.current;
    return () => {
      mat?.dispose();
    };
  }, []);

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (!isGlobeView || !onPickCoords) return;
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!isGlobeView || !onPickCoords || !pointerDownPosRef.current) return;
    const dist = Math.hypot(
      e.clientX - pointerDownPosRef.current.x,
      e.clientY - pointerDownPosRef.current.y,
    );
    pointerDownPosRef.current = null;
    if (dist > 6 || !e.uv) return;
    e.stopPropagation();
    const { latDeg, lonDeg } = uvToLatLon(e.uv.x, e.uv.y);
    onPickCoords(latDeg, lonDeg);
  };

  return (
    <mesh
      position={[0, MOON_GLOBE_CENTER_Y, 0]}
      quaternion={siteQuaternion}
      geometry={geometry}
      renderOrder={0}
      receiveShadow
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
    >
      <meshStandardMaterial
        ref={matRef}
        color={maps.colorMap ? '#ffffff' : '#8e8a84'}
        map={maps.colorMap}
        normalMap={maps.normalMap}
        normalScale={normalScale}
        roughness={1.0}
        metalness={0.0}
        onBeforeCompile={handleBeforeCompile}
        customProgramCacheKey={() => 'moon-globe-mask-v1'}
      />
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
      const grad = ctx.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, '#dbeafe');
      grad.addColorStop(0.12, '#0c4a6e');
      grad.addColorStop(0.5, '#075985');
      grad.addColorStop(0.88, '#0c4a6e');
      grad.addColorStop(1, '#e0f2fe');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 128);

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

  const sunSkyPos = useMemo<[number, number, number]>(() => {
    const v = new THREE.Vector3(...sunPosition).normalize().multiplyScalar(58000);
    return [v.x, v.y, v.z];
  }, [sunPosition]);

  return (
    <group>
      {/* Distant Earthrise above lunar horizon */}
      <group position={[-22000, 10500, -48000]} rotation={[0.25, -0.8, 0.15]}>
        <mesh>
          <sphereGeometry args={[2300, 32, 24]} />
          <meshStandardMaterial
            map={earthTexture}
            roughness={0.78}
            metalness={0.05}
            emissive="#0c4a6e"
            emissiveIntensity={0.22}
          />
        </mesh>
        <mesh scale={1.045}>
          <sphereGeometry args={[2300, 28, 20]} />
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
          <sphereGeometry args={[950, 16, 12]} />
          <meshBasicMaterial color="#fffbeb" />
        </mesh>
        <mesh scale={2.1}>
          <sphereGeometry args={[950, 16, 12]} />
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
