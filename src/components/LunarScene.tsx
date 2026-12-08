import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import {
  CameraViewMode,
  getCappedPixelRatio,
  publishNadirFrame,
  simTransientRef,
  useSimStore,
} from '../state/simStore';
import {
  loadLunarAlbedoSampler,
  resolveLunarSiteFromCoords,
  SampledAlbedoColor,
} from '../sim/lunarSites';
import {
  LunarTerrainData,
  TERRAIN_GRID_SIZE,
  TERRAIN_WORLD_SIZE,
} from '../sim/terrain';
import { NadirCameraSensor } from '../sim/nadirCamera';
import {
  CelestialEarthAndSun,
  DeepSpaceStarfield,
  FullMoonSphere,
  MOON_GLOBE_CENTER_Y,
  MOON_GLOBE_RADIUS,
  StarfieldSkybox,
} from './FullMoonBackdrop';

const BLACK_VOID_COLOR = new THREE.Color('#02040a');

function computeGlobeSunPosition(phaseDeg: number): [number, number, number] {
  const rad = (phaseDeg * Math.PI) / 180;
  return [-9000 * Math.sin(rad), 900, 9000 * Math.cos(rad)];
}

const PATCH_HALF_SIZE = TERRAIN_WORLD_SIZE * 0.5;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Curvature height of the global Moon sphere beneath local landing coordinates (x, z). */
function getMoonSphereHeightAt(x: number, z: number): number {
  const rSq = x * x + z * z;
  const maxRSq = MOON_GLOBE_RADIUS * MOON_GLOBE_RADIUS;
  return Math.sqrt(Math.max(0, maxRSq - rSq)) + MOON_GLOBE_CENTER_Y;
}

/** Conform outer DEM perimeter to Moon sphere curvature and lift deep bowls cleanly clear of the sphere outside r=240m. */
function computeBlendedSurfacePoint(
  x: number,
  z: number,
  demH: number,
): { y: number; edgeTaper: number; normR: number } {
  const normR = Math.hypot(x, z) / PATCH_HALF_SIZE;
  const sphereY = getMoonSphereHeightAt(x, z) + 0.14;
  const minFloorT = smoothstep(0.6, 0.73, normR);
  const flooredH =
    demH * (1 - minFloorT) + Math.max(demH, sphereY + 0.25) * minFloorT;
  const edgeTaper = smoothstep(0.68, 0.96, normR);
  const y = flooredH * (1 - edgeTaper) + sphereY * edgeTaper;
  return { y, edgeTaper, normR };
}

function computeSunPosition(elevDeg: number, azDeg: number, dist: number): [number, number, number] {
  const el = (elevDeg * Math.PI) / 180;
  const az = (azDeg * Math.PI) / 180;
  return [
    dist * Math.cos(el) * Math.cos(az),
    dist * Math.sin(el),
    dist * Math.cos(el) * Math.sin(az),
  ];
}

// Full Moon high overhead solar illumination
const FULL_MOON_SUN = computeSunPosition(52, 56, 820);

function LunarTerrainMesh({
  terrain,
  terrainVersion,
  onPickLocalPoint,
}: {
  terrain: LunarTerrainData;
  terrainVersion: number;
  onPickLocalPoint?: (x: number, z: number) => void;
}) {
  const downPosRef = useRef<{ x: number; y: number } | null>(null);

  const geometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(
      TERRAIN_WORLD_SIZE,
      TERRAIN_WORLD_SIZE,
      TERRAIN_GRID_SIZE - 1,
      TERRAIN_GRID_SIZE - 1,
    );
    geo.rotateX(-Math.PI / 2);

    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const vertexCount = posAttr.count;
    const colors = new Float32Array(vertexCount * 3);

    const elevSpan = Math.max(1, terrain.maxElevation - terrain.minElevation);
    const [rBase, gBase, bBase] = terrain.regolithRgb;

    for (let i = 0; i < vertexCount; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const demH = terrain.heights[i];

      // Conform outer perimeter smoothly to the underlying Moon sphere curvature
      // (preserving exact DEM physics elevation inside r <= 240m / 60% half-width)
      const { y: blendedY, edgeTaper } = computeBlendedSurfacePoint(x, z, demH);
      posAttr.setY(i, blendedY);

      const normH = (demH - terrain.minElevation) / elevSpan;
      // Match selected LRO site regolith albedo (dark basalt Maria vs bright Highlands/Ejecta)
      const grain =
        Math.sin(x * 0.37 + z * 0.29) * Math.cos(x * 0.19 - z * 0.43) * 0.08;
      const lumMod = THREE.MathUtils.clamp(0.76 + normH * 0.46 + grain, 0.62, 1.34);
      const r = THREE.MathUtils.clamp(rBase * lumMod * (1 - edgeTaper) + rBase * 1.05 * edgeTaper, 0.08, 0.65);
      const g = THREE.MathUtils.clamp(gBase * lumMod * (1 - edgeTaper) + gBase * 1.04 * edgeTaper, 0.08, 0.65);
      const b = THREE.MathUtils.clamp(bBase * lumMod * (1 - edgeTaper) + bBase * 1.02 * edgeTaper, 0.08, 0.65);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrain, terrainVersion]);

  const radialAlphaMap = useMemo(() => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(size, size);
      for (let py = 0; py < size; py++) {
        const v = (py + 0.5) / size;
        const dz = (v - 0.5) * 2;
        for (let px = 0; px < size; px++) {
          const u = (px + 0.5) / size;
          const dx = (u - 0.5) * 2;
          const radial = Math.hypot(dx, dz);
          const alpha = 1 - smoothstep(0.75, 0.97, radial);
          const g = Math.round(THREE.MathUtils.clamp(alpha * 255, 0, 255));
          const o = (py * size + px) * 4;
          img.data[o] = g;
          img.data[o + 1] = g;
          img.data[o + 2] = g;
          img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, []);

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => radialAlphaMap.dispose(), [radialAlphaMap]);

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    downPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!onPickLocalPoint || !downPosRef.current) return;
    const dist = Math.hypot(
      e.clientX - downPosRef.current.x,
      e.clientY - downPosRef.current.y,
    );
    downPosRef.current = null;
    if (dist > 6) return;
    e.stopPropagation();
    onPickLocalPoint(e.point.x, e.point.z);
  };

  return (
    <mesh
      geometry={geometry}
      renderOrder={1}
      receiveShadow
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
    >
      <meshStandardMaterial
        vertexColors
        alphaMap={radialAlphaMap}
        transparent
        alphaTest={0.015}
        depthWrite
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
        roughness={1.0}
        metalness={0.0}
        flatShading={false}
      />
    </mesh>
  );
}

function InstancedBoulders({
  terrain,
  terrainVersion,
}: {
  terrain: LunarTerrainData;
  terrainVersion: number;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const rockGeometry = useMemo(() => {
    const geo = new THREE.DodecahedronGeometry(1, 1);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const jitter =
        1 +
        0.16 * Math.sin(vx * 3.1 + vy * 2.7) +
        0.11 * Math.cos(vz * 4.3 - vx * 1.9);
      pos.setXYZ(i, vx * jitter, vy * jitter, vz * jitter);
    }
    geo.computeVertexNormals();
    return geo;
  }, []);

  useEffect(() => () => rockGeometry.dispose(), [rockGeometry]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < terrain.boulders.length; i++) {
      const b = terrain.boulders[i];
      const { y: bY, normR } = computeBlendedSurfacePoint(b.x, b.z, b.y);
      const fadeScale = 1 - smoothstep(0.84, 0.96, normR);

      dummy.position.set(b.x, bY, b.z);
      dummy.rotation.set(b.rotationX, b.rotationY, 0);
      dummy.scale.set(
        b.radius * b.scaleX * fadeScale,
        b.radius * b.scaleY * fadeScale,
        b.radius * b.scaleZ * fadeScale,
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [terrain, terrainVersion]);

  if (terrain.boulders.length === 0) return null;

  const rockColor =
    terrain.biome === 'maria'
      ? '#4b4d52'
      : terrain.biome === 'ejecta'
        ? '#7d7970'
        : '#68645e';

  return (
    <instancedMesh
      ref={meshRef}
      key={`boulders-${terrainVersion}-${terrain.boulders.length}`}
      args={[rockGeometry, undefined, terrain.boulders.length]}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial color={rockColor} roughness={1.0} metalness={0.0} />
    </instancedMesh>
  );
}

const LEG_ANGLES = [
  Math.PI * 0.25,
  Math.PI * 0.75,
  Math.PI * 1.25,
  Math.PI * 1.75,
];

function SceneContent({ cameraMode }: { cameraMode: CameraViewMode }) {
  const { gl, scene, camera, invalidate } = useThree();
  const terrainVersion = useSimStore((s) => s.terrainVersion);
  const lightingMode = useSimStore((s) => s.lightingMode);
  const ecoMode = useSimStore((s) => s.ecoMode);
  const lunarPhaseDeg = useSimStore((s) => s.lunarPhaseDeg);
  const phaseOrbiting = useSimStore((s) => s.phaseOrbiting);
  const landingSite = useSimStore((s) => s.landingSite);
  const selectLandingSite = useSimStore((s) => s.selectLandingSite);
  const setLocalLandingTarget = useSimStore((s) => s.setLocalLandingTarget);
  const setMoonTextureStatus = useSimStore((s) => s.setMoonTextureStatus);
  const activeTerrain = simTransientRef.current.terrain;
  const activeSunPos: [number, number, number] = useMemo(
    () =>
      cameraMode === 'globe'
        ? computeGlobeSunPosition(lunarPhaseDeg)
        : lightingMode === 'full_moon'
          ? FULL_MOON_SUN
          : computeSunPosition(landingSite.solarElevDeg, -35, 420),
    [cameraMode, lunarPhaseDeg, lightingMode, landingSite.solarElevDeg],
  );

  const albedoSamplerRef = useRef<
    ((latDeg: number, lonDeg: number) => SampledAlbedoColor) | null
  >(null);

  useEffect(() => {
    let alive = true;
    loadLunarAlbedoSampler().then((fn) => {
      if (alive && fn) albedoSamplerRef.current = fn;
    });
    return () => {
      alive = false;
    };
  }, []);

  const handlePickGlobeCoords = useCallback(
    (latDeg: number, lonDeg: number) => {
      const sample = albedoSamplerRef.current
        ? albedoSamplerRef.current(latDeg, lonDeg)
        : null;
      const site = resolveLunarSiteFromCoords(latDeg, lonDeg, sample);
      selectLandingSite(site);
    },
    [selectLandingSite],
  );

  const controlsRef = useRef<OrbitControlsImpl>(null);
  const sunLightRef = useRef<THREE.DirectionalLight>(null);
  const landerGroupRef = useRef<THREE.Group>(null);
  const gimbalGroupRef = useRef<THREE.Group>(null);
  const plumeOuterRef = useRef<THREE.Group>(null);
  const plumeCoreRef = useRef<THREE.Group>(null);
  const rcsPuffRefs = useRef<(THREE.Mesh | null)[]>([]);
  const overlaysGroupRef = useRef<THREE.Group>(null);
  const surfaceGroupRef = useRef<THREE.Group>(null);
  const celestialGroupRef = useRef<THREE.Group>(null);
  const orbitalBeaconRef = useRef<THREE.Group>(null);
  const origMarkerRef = useRef<THREE.Group>(null);
  const safeTargetRef = useRef<THREE.Group>(null);
  const dustHaloRef = useRef<THREE.Mesh>(null);
  const padCamPosRef = useRef(new THREE.Vector3(21, 7, 21.5));
  const desiredPadPosScratch = useMemo(() => new THREE.Vector3(), []);

  const nadirSensor = useMemo(() => new NadirCameraSensor(), []);
  useEffect(() => () => nadirSensor.dispose(), [nadirSensor]);

  // Pre-allocated predicted trajectory arc (80 points, zero per-frame allocations)
  const TRAJ_POINTS = 80;
  const trajectoryLine = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(TRAJ_POINTS * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.85,
    });
    return new THREE.Line(geo, mat);
  }, []);

  // Pre-allocated terrain-following Reachability Landing Footprint Ellipse (64 segments closed loop)
  const REACH_POINTS = 65;
  const reachabilityLine = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(REACH_POINTS * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: '#22d3ee',
      transparent: true,
      opacity: 0.82,
    });
    return new THREE.Line(geo, mat);
  }, []);

  useEffect(() => {
    return () => {
      trajectoryLine.geometry.dispose();
      (trajectoryLine.material as THREE.Material).dispose();
      reachabilityLine.geometry.dispose();
      (reachabilityLine.material as THREE.Material).dispose();
    };
  }, [trajectoryLine, reachabilityLine]);

  // Register R3F invalidate callback for throttled Eco/Perf frame loop
  useEffect(() => {
    simTransientRef.current.invalidateScene = invalidate;
    return () => {
      if (simTransientRef.current.invalidateScene === invalidate) {
        simTransientRef.current.invalidateScene = null;
      }
    };
  }, [invalidate]);

  // Reset nadir capture throttle and force fresh initial frame on terrain change
  useEffect(() => {
    nadirSensor.resetThrottle();
    invalidate();
  }, [terrainVersion, nadirSensor, invalidate]);

  // Low-heat throttled tick for orbiting Sun in Full Moon globe mode (respects Eco 30 FPS / Perf 60 FPS)
  useEffect(() => {
    if (cameraMode !== 'globe' || !phaseOrbiting) return;
    let rafId = 0;
    let lastTick = performance.now();
    const minIntervalMs = ecoMode ? 1000 / 30 : 1000 / 60;
    const step = (now: number) => {
      if (now - lastTick >= minIntervalMs) {
        lastTick = now;
        invalidate();
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [cameraMode, phaseOrbiting, ecoMode, invalidate]);

  // Apply camera presets & dynamic FOV when user switches mode
  const prevLanderPosRef = useRef(new THREE.Vector3(280, 600, 0));
  const scratchOnboardQuat = useMemo(() => new THREE.Quaternion(), []);
  const scratchTiltDown = useMemo(
    () => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.36),
    [],
  );
  const scratchOffset = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const controls = controlsRef.current;
    const buf = simTransientRef.current;
    const landerPos = buf.lander.position;
    prevLanderPosRef.current.set(landerPos.x, landerPos.y, landerPos.z);

    const persp = camera as THREE.PerspectiveCamera;
    const targetFov = cameraMode === 'globe' ? 35 : 48;
    if (persp.isPerspectiveCamera && persp.fov !== targetFov) {
      persp.fov = targetFov;
      persp.updateProjectionMatrix();
    }

    if (cameraMode === 'chase') {
      camera.position.set(landerPos.x + 28, landerPos.y + 12, landerPos.z + 18);
      if (controls) {
        const groundY = buf.terrain.getElevation(landerPos.x, landerPos.z);
        controls.target.set(
          landerPos.x - 4,
          Math.max(groundY, landerPos.y - 6),
          landerPos.z,
        );
        controls.update();
      }
    } else if (cameraMode === 'overview') {
      camera.position.set(220, 275, 330);
      if (controls) {
        controls.target.set(20, 0, 0);
        controls.update();
      }
    } else if (cameraMode === 'globe') {
      camera.position.set(0, MOON_GLOBE_CENTER_Y + 13500, 46000);
      if (controls) {
        controls.target.set(0, MOON_GLOBE_CENTER_Y, 0);
        controls.update();
      }
    } else if (cameraMode === 'pad') {
      const padX = buf.gnc.target.x + 21;
      const padZ = buf.gnc.target.z + 21.5;
      const padY = buf.terrain.getElevation(padX, padZ) + 7;
      padCamPosRef.current.set(padX, padY, padZ);
      camera.position.copy(padCamPosRef.current);
      camera.lookAt(landerPos.x, landerPos.y + 1.2, landerPos.z);
    } else if (cameraMode === 'onboard') {
      scratchOnboardQuat.set(
        buf.lander.quaternion.x,
        buf.lander.quaternion.y,
        buf.lander.quaternion.z,
        buf.lander.quaternion.w,
      );
      scratchOffset.set(0, 0.45, 0.55).applyQuaternion(scratchOnboardQuat);
      camera.position.set(
        landerPos.x + scratchOffset.x,
        landerPos.y + scratchOffset.y,
        landerPos.z + scratchOffset.z,
      );
      camera.quaternion.copy(scratchOnboardQuat).multiply(scratchTiltDown);
    }
    invalidate();
  }, [cameraMode, camera, invalidate, scratchOnboardQuat, scratchTiltDown, scratchOffset]);

  // Transient scratch vectors
  const deltaVec = useMemo(() => new THREE.Vector3(), []);

  useFrame((_state, delta) => {
    const buf = simTransientRef.current;
    const lander = buf.lander;
    const gnc = buf.gnc;
    const terrain = buf.terrain;

    // Orbit solar DirectionalLight in Full Moon mode (0.1 rad/s matching MoonDemo)
    if (cameraMode === 'globe' && buf.phaseOrbiting && sunLightRef.current) {
      const dt = Math.min(delta, 0.1);
      buf.lunarPhaseDeg = (buf.lunarPhaseDeg + dt * ((0.1 * 180) / Math.PI)) % 360;
      const rad = (buf.lunarPhaseDeg * Math.PI) / 180;
      sunLightRef.current.position.set(
        -9000 * Math.sin(rad),
        900,
        9000 * Math.cos(rad),
      );
    }

    // 1. Update 3D Lander Pose (decoupled from React)
    const landerGroup = landerGroupRef.current;
    if (landerGroup) {
      landerGroup.position.set(lander.position.x, lander.position.y, lander.position.z);
      landerGroup.quaternion.set(
        lander.quaternion.x,
        lander.quaternion.y,
        lander.quaternion.z,
        lander.quaternion.w,
      );
    }

    // 2. Update TVC Gimbal Nozzle & Engine Exhaust Plume
    if (gimbalGroupRef.current) {
      gimbalGroupRef.current.rotation.set(lander.gimbal.x, 0, lander.gimbal.z);
    }

    const firing = lander.engineOn && lander.thrust > 1;
    if (plumeOuterRef.current && plumeCoreRef.current) {
      plumeOuterRef.current.visible = firing;
      plumeCoreRef.current.visible = firing;
      if (firing) {
        const t = lander.throttle;
        const lenScale = 0.5 + t * 2.8;
        const widthScale = 0.72 + t * 0.45;
        plumeOuterRef.current.scale.set(widthScale, lenScale, widthScale);
        plumeCoreRef.current.scale.set(
          widthScale * 0.65,
          lenScale * 0.7,
          widthScale * 0.65,
        );
      }
    }

    // 3. RCS Attitude Puff Visibility
    const rcsActive =
      !lander.landed &&
      (Math.abs(lander.angularVelocity.x) > 0.018 ||
        Math.abs(lander.angularVelocity.z) > 0.018 ||
        Math.abs(lander.angularVelocity.y) > 0.015);
    for (let i = 0; i < rcsPuffRefs.current.length; i++) {
      const puff = rcsPuffRefs.current[i];
      if (puff) {
        puff.visible = rcsActive;
      }
    }

    // 4. Update Target Markers (Red X original unsafe target, Emerald ring active safe target)
    if (origMarkerRef.current) {
      const oy = terrain.getElevation(gnc.originalTarget.x, gnc.originalTarget.z);
      origMarkerRef.current.position.set(
        gnc.originalTarget.x,
        oy + 0.35,
        gnc.originalTarget.z,
      );
      const origUnsafe =
        terrain.getSlopeDeg(gnc.originalTarget.x, gnc.originalTarget.z) > 10 ||
        terrain.getNearestBoulderDistance(gnc.originalTarget.x, gnc.originalTarget.z) < 4.5;
      origMarkerRef.current.visible = origUnsafe || gnc.divertCount > 0;
    }
    if (safeTargetRef.current) {
      const ty = terrain.getElevation(gnc.target.x, gnc.target.z);
      safeTargetRef.current.position.set(gnc.target.x, ty + 0.3, gnc.target.z);
      const targetSafe =
        terrain.getSlopeDeg(gnc.target.x, gnc.target.z) <= 10 &&
        terrain.getNearestBoulderDistance(gnc.target.x, gnc.target.z) >= 4.5;
      safeTargetRef.current.visible = targetSafe || gnc.divertCount > 0;
    }

    // 5. Update Predicted Flight Trajectory Arc
    const posAttr = trajectoryLine.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const p0x = lander.position.x;
    const p0y = lander.position.y + 0.8;
    const p0z = lander.position.z;
    const p3x = gnc.target.x;
    const p3y = terrain.getElevation(gnc.target.x, gnc.target.z) + 0.35;
    const p3z = gnc.target.z;
    const horizDist = Math.hypot(p3x - p0x, p3z - p0z);
    const estDuration = THREE.MathUtils.clamp(
      (Math.max(1, p0y - p3y) / Math.max(2.0, Math.abs(lander.velocity.y) + 2)) +
        horizDist / 12,
      2,
      48,
    );

    const p1x = p0x + lander.velocity.x * (estDuration * 0.28);
    const p1y = Math.max(p3y + 4, p0y + lander.velocity.y * (estDuration * 0.24));
    const p1z = p0z + lander.velocity.z * (estDuration * 0.28);

    const p2x = p3x;
    const p2y = p3y + Math.min(35, Math.max(4, (p0y - p3y) * 0.4));
    const p2z = p3z;

    for (let i = 0; i < TRAJ_POINTS; i++) {
      const u = i / (TRAJ_POINTS - 1);
      const inv = 1 - u;
      const b0 = inv * inv * inv;
      const b1 = 3 * inv * inv * u;
      const b2 = 3 * inv * u * u;
      const b3 = u * u * u;
      arr[i * 3] = b0 * p0x + b1 * p1x + b2 * p2x + b3 * p3x;
      arr[i * 3 + 1] = b0 * p0y + b1 * p1y + b2 * p2y + b3 * p3y;
      arr[i * 3 + 2] = b0 * p0z + b1 * p1z + b2 * p2z + b3 * p3z;
    }
    posAttr.needsUpdate = true;

    // 5b. Update Real-Time Propellant/ΔV Reachability Landing Footprint Ellipse & Dust Plume Halo
    const showReach =
      !lander.landed && gnc.controlMode !== 'ato' && cameraMode !== 'globe';
    reachabilityLine.visible = showReach;
    if (showReach) {
      const env = gnc.reachability;
      const rPosAttr = reachabilityLine.geometry.attributes.position as THREE.BufferAttribute;
      const rArr = rPosAttr.array as Float32Array;
      const cosH = Math.cos(env.headingRad);
      const sinH = Math.sin(env.headingRad);
      for (let i = 0; i < REACH_POINTS; i++) {
        const theta = (i / (REACH_POINTS - 1)) * Math.PI * 2;
        const lx = Math.cos(theta) * env.semiMajorM;
        const lz = Math.sin(theta) * env.semiMinorM;
        const wx = THREE.MathUtils.clamp(env.centerX + lx * cosH - lz * sinH, -390, 390);
        const wz = THREE.MathUtils.clamp(env.centerZ + lx * sinH + lz * cosH, -390, 390);
        const wy = terrain.getElevation(wx, wz) + 0.48;
        rArr[i * 3] = wx;
        rArr[i * 3 + 1] = wy;
        rArr[i * 3 + 2] = wz;
      }
      rPosAttr.needsUpdate = true;
      const rMat = reachabilityLine.material as THREE.LineBasicMaterial;
      if (!env.feasible || gnc.divertFeasible === false) {
        rMat.color.set('#fb7185');
      } else if (env.availDivertDv < 45) {
        rMat.color.set('#f59e0b');
      } else {
        rMat.color.set('#22d3ee');
      }
    }

    const localAgl = Math.max(
      0,
      lander.position.y - terrain.getElevation(lander.position.x, lander.position.z),
    );
    const dustFactor =
      buf.faults.plumeDustOcclusion && lander.engineOn && localAgl < 30
        ? THREE.MathUtils.clamp((30 - localAgl) / 26, 0, 1) *
          (0.45 + 0.55 * lander.throttle)
        : 0;

    if (dustHaloRef.current) {
      const showDust = dustFactor > 0.04 && cameraMode !== 'globe';
      dustHaloRef.current.visible = showDust;
      if (showDust) {
        const groundBelow = terrain.getElevation(lander.position.x, lander.position.z);
        const haloScale = 4.5 + dustFactor * 14.0;
        dustHaloRef.current.position.set(
          lander.position.x,
          groundBelow + 0.45,
          lander.position.z,
        );
        dustHaloRef.current.scale.set(haloScale, haloScale, 1);
        const haloMat = dustHaloRef.current.material as THREE.MeshBasicMaterial;
        haloMat.opacity = 0.16 + dustFactor * 0.28;
      }
    }

    // 6. Camera Tracking by View Mode
    if (cameraMode === 'chase' && controlsRef.current) {
      deltaVec.set(
        lander.position.x - prevLanderPosRef.current.x,
        lander.position.y - prevLanderPosRef.current.y,
        lander.position.z - prevLanderPosRef.current.z,
      );
      if (deltaVec.lengthSq() > 1e-8) {
        camera.position.add(deltaVec);
        controlsRef.current.target.add(deltaVec);
        const camGround = terrain.getElevation(camera.position.x, camera.position.z) + 3.5;
        if (camera.position.y < camGround) {
          camera.position.y = camGround;
        }
        controlsRef.current.update();
      }
      prevLanderPosRef.current.set(lander.position.x, lander.position.y, lander.position.z);
    } else if (cameraMode === 'pad') {
      // Anchor ~30m horizontally from active target at getElevation(x, z) + 7m, panning smoothly on divert
      const padX = gnc.target.x + 21;
      const padZ = gnc.target.z + 21.5;
      const padY = terrain.getElevation(padX, padZ) + 7;
      desiredPadPosScratch.set(padX, padY, padZ);
      padCamPosRef.current.lerp(desiredPadPosScratch, 0.08);
      camera.position.copy(padCamPosRef.current);
      camera.lookAt(lander.position.x, lander.position.y + 1.2, lander.position.z);
    } else if (cameraMode === 'onboard') {
      scratchOnboardQuat.set(
        lander.quaternion.x,
        lander.quaternion.y,
        lander.quaternion.z,
        lander.quaternion.w,
      );
      scratchOffset.set(0, 0.45, 0.55).applyQuaternion(scratchOnboardQuat);
      camera.position.set(
        lander.position.x + scratchOffset.x,
        lander.position.y + scratchOffset.y,
        lander.position.z + scratchOffset.z,
      );
      camera.quaternion.copy(scratchOnboardQuat).multiply(scratchTiltDown);
    }

    // Position orbital telemetry beacon when zoomed out to globe/overview
    if (orbitalBeaconRef.current) {
      orbitalBeaconRef.current.position.set(lander.position.x, lander.position.y, lander.position.z);
    }

    // 7. 5 Hz Offscreen Synthetic Nadir Camera + Flash LiDAR Capture (every 200 ms)
    const nowMs = performance.now();
    const forceCapture = buf.latestNadirFrame === null || buf.forceSensorRefresh;
    buf.forceSensorRefresh = false;
    const hidden: THREE.Object3D[] = [];
    if (landerGroupRef.current) hidden.push(landerGroupRef.current);
    if (overlaysGroupRef.current) hidden.push(overlaysGroupRef.current);
    if (celestialGroupRef.current) hidden.push(celestialGroupRef.current);

    // Ensure high-detail lunar plateau is visible and starfield skybox doesn't enter nadir frame
    const wasGlobeMode = cameraMode === 'globe';
    if (wasGlobeMode && surfaceGroupRef.current) {
      surfaceGroupRef.current.visible = true;
    }
    const prevBg = scene.background;
    scene.background = BLACK_VOID_COLOR;

    const noiseMultiplier = buf.faults.highSensorNoise ? 4.5 : 1.0;
    const frame = nadirSensor.captureIfDue(
      gl,
      scene,
      lander,
      terrain,
      nowMs,
      hidden,
      forceCapture,
      noiseMultiplier,
      dustFactor,
    );
    scene.background = prevBg;
    if (wasGlobeMode && surfaceGroupRef.current) {
      surfaceGroupRef.current.visible = false;
    }
    if (frame) {
      publishNadirFrame(frame);
    }
  });

  return (
    <>
      <color attach="background" args={['#02040a']} />

      {/* Starfield Cubemap Skybox & Distant Earthrise (hidden during nadir CV capture) */}
      <group ref={celestialGroupRef}>
        <StarfieldSkybox />
        <DeepSpaceStarfield />
        <CelestialEarthAndSun sunPosition={activeSunPos} />
      </group>

      {/* 4K Textured 3D Moon Globe rotated so selected (lat, lon) sits directly under the landing zone */}
      <FullMoonSphere
        isGlobeView={cameraMode === 'globe'}
        landingSiteLatDeg={landingSite.latDeg}
        landingSiteLonDeg={landingSite.lonDeg}
        onStatusChange={setMoonTextureStatus}
        onPickCoords={handlePickGlobeCoords}
      />

      {/* Subtle ambient fill (~0.085) keeping dark hemisphere visible like MoonDemo max(0.07, dot(...)) */}
      <ambientLight intensity={0.085} />

      {cameraMode !== 'globe' ? (
        <hemisphereLight
          args={[
            lightingMode === 'full_moon' ? '#e2e8f0' : '#94a3b8',
            lightingMode === 'full_moon' ? '#475569' : '#0f172a',
            lightingMode === 'full_moon' ? 0.65 : 0.16,
          ]}
        />
      ) : null}

      <directionalLight
        ref={sunLightRef}
        position={activeSunPos}
        intensity={cameraMode === 'globe' ? 3.1 : lightingMode === 'full_moon' ? 3.3 : 2.6}
        color={lightingMode === 'full_moon' || cameraMode === 'globe' ? '#fffdf5' : '#fff7e6'}
        castShadow={cameraMode !== 'globe'}
        shadow-mapSize-width={1536}
        shadow-mapSize-height={1536}
        shadow-camera-left={-220}
        shadow-camera-right={220}
        shadow-camera-top={220}
        shadow-camera-bottom={-220}
        shadow-camera-near={60}
        shadow-camera-far={1250}
        shadow-bias={-0.0005}
      />

      {/* Shadowless subtle bounce fill only on close landing views */}
      {cameraMode !== 'globe' ? (
        <directionalLight
          position={[-1800, -1200, 4800]}
          intensity={lightingMode === 'full_moon' ? 0.8 : 0.14}
          color="#cbd5e1"
        />
      ) : null}

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enabled={cameraMode === 'chase' || cameraMode === 'overview' || cameraMode === 'globe'}
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={cameraMode === 'globe' ? Math.PI : Math.PI * 0.495}
        minDistance={cameraMode === 'globe' ? MOON_GLOBE_RADIUS * 1.28 : 8}
        maxDistance={cameraMode === 'globe' ? 85000 : 3200}
      />

      {/* Lunar Surface & Instanced Boulders (hidden visually in Full Moon globe mode, restored for nadir CV) */}
      <group ref={surfaceGroupRef} visible={cameraMode !== 'globe'}>
        <LunarTerrainMesh
          terrain={activeTerrain}
          terrainVersion={terrainVersion}
          onPickLocalPoint={setLocalLandingTarget}
        />
        <InstancedBoulders terrain={activeTerrain} terrainVersion={terrainVersion} />
      </group>

      {/* Procedural Gold-Foil Lunar Lander (Footpad contact plane at local y = 0) */}
      <group ref={landerGroupRef} position={[280, 600, 0]}>
        {/* Gold MLI Octagonal Descent Stage */}
        <mesh position={[0, 1.55, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[1.25, 1.32, 1.15, 8]} />
          <meshStandardMaterial color="#d4a029" metalness={0.78} roughness={0.32} />
        </mesh>

        {/* Upper Avionics & Propellant Bay */}
        <mesh position={[0, 2.55, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.92, 1.12, 0.9, 8]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.35} roughness={0.5} />
        </mesh>

        {/* Thermal Blanket Collar & High-Gain Dish */}
        <mesh position={[0, 3.12, 0]} castShadow>
          <cylinderGeometry args={[0.35, 0.55, 0.28, 12]} />
          <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.6} />
        </mesh>
        <mesh position={[0.42, 3.35, 0]} rotation={[0.25, 0, -0.35]} castShadow>
          <cylinderGeometry args={[0.42, 0.06, 0.14, 16]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.4} roughness={0.35} />
        </mesh>

        {/* Nadir Optical/LiDAR Sensor Pod on Underside */}
        <mesh position={[0, 0.88, 0.65]} castShadow>
          <cylinderGeometry args={[0.22, 0.22, 0.24, 12]} />
          <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.3} />
        </mesh>

        {/* 4 Angled Landing Legs & Footpads spanning legSpan = 4.2 m (radius = 2.1 m) */}
        {LEG_ANGLES.map((angle, idx) => {
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const padR = 2.1;
          const hipR = 1.15;
          const midX = (cos * (padR + hipR)) * 0.5;
          const midZ = (sin * (padR + hipR)) * 0.5;
          return (
            <group key={idx}>
              {/* Primary angled leg strut from hull hip (r=1.15, y=1.42) to footpad (r=2.10, y=0.08) */}
              <mesh
                position={[midX, 0.75, midZ]}
                rotation={[0, -angle, 0.6]}
                castShadow
              >
                <cylinderGeometry args={[0.065, 0.055, 1.66, 8]} />
                <meshStandardMaterial color="#94a3b8" metalness={0.65} roughness={0.4} />
              </mesh>
              {/* Horizontal damper brace */}
              <mesh
                position={[cos * 1.48, 1.05, sin * 1.48]}
                rotation={[0, -angle, Math.PI * 0.5]}
                castShadow
              >
                <cylinderGeometry args={[0.04, 0.04, 0.72, 6]} />
                <meshStandardMaterial color="#64748b" metalness={0.6} roughness={0.45} />
              </mesh>
              {/* Circular footpad resting at y = 0.04 */}
              <mesh position={[cos * padR, 0.04, sin * padR]} castShadow receiveShadow>
                <cylinderGeometry args={[0.32, 0.38, 0.08, 12]} />
                <meshStandardMaterial color="#eab308" metalness={0.6} roughness={0.42} />
              </mesh>
            </group>
          );
        })}

        {/* 4 RCS Attitude Thruster Quads + Dynamic Puffs */}
        {LEG_ANGLES.map((angle, idx) => {
          const r = 1.18;
          const rx = Math.cos(angle) * r;
          const rz = Math.sin(angle) * r;
          return (
            <group key={`rcs-${idx}`} position={[rx, 2.75, rz]} rotation={[0, -angle, 0]}>
              <mesh>
                <boxGeometry args={[0.18, 0.16, 0.18]} />
                <meshStandardMaterial color="#475569" metalness={0.6} roughness={0.4} />
              </mesh>
              <mesh
                ref={(el) => {
                  rcsPuffRefs.current[idx] = el;
                }}
                position={[0.34, 0, 0]}
                rotation={[0, 0, -Math.PI / 2]}
                visible={false}
              >
                <coneGeometry args={[0.09, 0.5, 8]} />
                <meshBasicMaterial
                  color="#bae6fd"
                  transparent
                  opacity={0.55}
                  depthWrite={false}
                />
              </mesh>
            </group>
          );
        })}

        {/* Gimbaled Main Engine Bell + Throttle-Scaled Vacuum Exhaust Plume */}
        <group ref={gimbalGroupRef} position={[0, 0.98, 0]}>
          <mesh position={[0, -0.28, 0]} castShadow>
            <cylinderGeometry args={[0.24, 0.46, 0.56, 16, 1, true]} />
            <meshStandardMaterial
              color="#334155"
              metalness={0.8}
              roughness={0.3}
              side={THREE.DoubleSide}
            />
          </mesh>
          <group ref={plumeOuterRef} position={[0, -0.56, 0]} visible={false}>
            <mesh position={[0, -1.2, 0]}>
              <coneGeometry args={[0.68, 2.4, 16, 1, true]} />
              <meshBasicMaterial
                color="#7dd3fc"
                transparent
                opacity={0.32}
                depthWrite={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          </group>
          <group ref={plumeCoreRef} position={[0, -0.56, 0]} visible={false}>
            <mesh position={[0, -0.9, 0]}>
              <coneGeometry args={[0.32, 1.8, 12]} />
              <meshBasicMaterial
                color="#fef3c7"
                transparent
                opacity={0.78}
                depthWrite={false}
              />
            </mesh>
          </group>
        </group>
      </group>

      {/* Guidance Overlays (Hidden during nadir camera sensor capture) */}
      <group ref={overlaysGroupRef}>
        <primitive object={trajectoryLine} />
        <primitive object={reachabilityLine} />

        {/* Regolith Plume Blowback Dust Halo below 30 m AGL when fault injected */}
        <mesh ref={dustHaloRef} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
          <ringGeometry args={[0.35, 1.0, 28]} />
          <meshBasicMaterial
            color="#d6d3d1"
            transparent
            opacity={0.32}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Orbital Telemetry Beacon visible in Full Moon globe mode */}
        {cameraMode === 'globe' && (
          <group ref={orbitalBeaconRef}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[55, 80, 32]} />
              <meshBasicMaterial color="#38bdf8" transparent opacity={0.85} side={THREE.DoubleSide} />
            </mesh>
            <mesh position={[0, 180, 0]}>
              <cylinderGeometry args={[6, 6, 360, 8]} />
              <meshBasicMaterial color="#38bdf8" transparent opacity={0.45} />
            </mesh>
          </group>
        )}

        {/* Original Target Marker: Red X at nominal (0, 0) hazard zone */}
        <group ref={origMarkerRef}>
          <mesh rotation={[0, Math.PI * 0.25, 0]}>
            <boxGeometry args={[9.5, 0.22, 1.1]} />
            <meshBasicMaterial color="#ef4444" />
          </mesh>
          <mesh rotation={[0, -Math.PI * 0.25, 0]}>
            <boxGeometry args={[9.5, 0.22, 1.1]} />
            <meshBasicMaterial color="#ef4444" />
          </mesh>
        </group>

        {/* Active Safe Target Circle: Emerald Green ring + 8m clearance perimeter */}
        <group ref={safeTargetRef}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[3.4, 4.3, 36]} />
            <meshBasicMaterial color="#10b981" side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[7.7, 8.1, 48]} />
            <meshBasicMaterial
              color="#34d399"
              transparent
              opacity={0.55}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      </group>
    </>
  );
}

export function LunarScene() {
  const cameraMode = useSimStore((s) => s.cameraMode);
  const moonTextureStatus = useSimStore((s) => s.moonTextureStatus);
  const [dpr] = useState(() => getCappedPixelRatio());

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-950">
      <Canvas
        dpr={dpr}
        frameloop="demand"
        shadows
        camera={{ fov: 48, near: 0.5, far: 140000, position: [308, 612, 18] }}
        gl={{ antialias: true, powerPreference: 'low-power' }}
      >
        <SceneContent cameraMode={cameraMode} />
      </Canvas>
      {cameraMode === 'globe' && moonTextureStatus === 'loading' ? (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-lg border border-cyan-500/35 bg-slate-950/85 px-3 py-1 text-[11px] font-mono text-cyan-200 backdrop-blur">
          Loading 4K Lunar Maps...
        </div>
      ) : null}
    </div>
  );
}
