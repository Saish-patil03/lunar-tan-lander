import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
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

const HORIZON_CURVATURE_RADIUS = 95000;
const HORIZON_RING_RADII = [640, 1000, 1500, 2200, 3100, 4100, 5100, 6000];
const DISTANT_CRATERS: ReadonlyArray<{ x: number; z: number; r: number; depth: number }> = [
  { x: -1350, z: -1150, r: 290, depth: 24 },
  { x: 1450, z: -1650, r: 360, depth: 30 },
  { x: -2450, z: 980, r: 420, depth: 34 },
  { x: 2250, z: 1420, r: 340, depth: 26 },
  { x: -820, z: 1850, r: 260, depth: 22 },
  { x: 960, z: -980, r: 190, depth: 18 },
  { x: -3400, z: -2600, r: 510, depth: 40 },
  { x: 3600, z: -2800, r: 480, depth: 36 },
  { x: 3900, z: 2400, r: 520, depth: 38 },
  { x: -3950, z: 2700, r: 490, depth: 35 },
  { x: 110, z: -3100, r: 440, depth: 32 },
  { x: -220, z: 3400, r: 460, depth: 34 },
  { x: -4900, z: -650, r: 540, depth: 42 },
  { x: 4850, z: 320, r: 500, depth: 38 },
  { x: 2100, z: -4300, r: 470, depth: 35 },
  { x: -2150, z: 4250, r: 450, depth: 33 },
];

function computeSunPosition(elevDeg: number, azDeg: number, dist: number): [number, number, number] {
  const el = (elevDeg * Math.PI) / 180;
  const az = (azDeg * Math.PI) / 180;
  return [
    dist * Math.cos(el) * Math.cos(az),
    dist * Math.sin(el),
    dist * Math.cos(el) * Math.sin(az),
  ];
}

// 12 deg low-angle lunar south pole sunlight vs Full Moon sunlit phase
const SOUTH_POLE_SUN = computeSunPosition(12, -35, 420);
const FULL_MOON_SUN = computeSunPosition(52, 56, 820);

function LunarTerrainMesh({
  terrain,
  terrainVersion,
}: {
  terrain: LunarTerrainData;
  terrainVersion: number;
}) {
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

    for (let i = 0; i < vertexCount; i++) {
      const h = terrain.heights[i];
      posAttr.setY(i, h);

      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const normH = (h - terrain.minElevation) / elevSpan;
      // Subtle deterministic micro-albedo variation for lunar regolith texture
      const grain =
        Math.sin(x * 0.37 + z * 0.29) * Math.cos(x * 0.19 - z * 0.43) * 0.035;
      const shade = THREE.MathUtils.clamp(0.32 + normH * 0.28 + grain, 0.22, 0.68);
      colors[i * 3] = shade * 0.99;
      colors[i * 3 + 1] = shade * 1.0;
      colors[i * 3 + 2] = shade * 1.03;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrain, terrainVersion]);

  const skirtGeometry = useMemo(() => {
    // Indexed 8-ring planetary horizon skirt extending seamlessly from the 800m x 800m
    // crater/boulder plateau out to a 6,000m radius with subtle lunar relief & planetary curvature.
    const N = TERRAIN_GRID_SIZE;
    const half = TERRAIN_WORLD_SIZE * 0.5;
    const cell = TERRAIN_WORLD_SIZE / (N - 1);

    const ring: { ix: number; iz: number }[] = [];
    for (let ix = 0; ix < N; ix++) ring.push({ ix, iz: 0 });
    for (let iz = 1; iz < N; iz++) ring.push({ ix: N - 1, iz });
    for (let ix = N - 2; ix >= 0; ix--) ring.push({ ix, iz: N - 1 });
    for (let iz = N - 2; iz >= 1; iz--) ring.push({ ix: 0, iz });

    const count = ring.length;
    const ringTotal = 1 + HORIZON_RING_RADII.length;
    const vertCount = count * ringTotal;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices = new Uint32Array(count * (ringTotal - 1) * 6);

    const elevSpan = Math.max(1, terrain.maxElevation - terrain.minElevation);
    const edgeColor = (h: number) => {
      const normH = (h - terrain.minElevation) / elevSpan;
      return THREE.MathUtils.clamp(0.32 + normH * 0.28, 0.24, 0.58);
    };

    const sampleDistantHorizon = (px: number, pz: number, rad: number, baseH: number, baseShade: number) => {
      const dBeyond = Math.max(0, rad - 620);
      const reliefBlend = THREE.MathUtils.clamp(dBeyond / 750, 0, 1);

      // Gentle rolling maria & distant highlands
      const hills =
        Math.sin(px * 0.0026 + pz * 0.0019) * 18 +
        Math.cos(px * 0.0054 - pz * 0.0048) * 9 +
        Math.sin(px * 0.0115 - pz * 0.0092) * 3.5;

      let craterDisp = 0;
      let craterShadeOffset = 0;
      for (let ci = 0; ci < DISTANT_CRATERS.length; ci++) {
        const c = DISTANT_CRATERS[ci];
        const d = Math.hypot(px - c.x, pz - c.z);
        const u = d / c.r;
        if (u < 1.35) {
          if (u < 0.85) {
            const t = u / 0.85;
            craterDisp -= c.depth * (1 - t * t);
            craterShadeOffset -= 0.045 * (1 - t);
          } else {
            const t = (u - 0.85) / 0.5;
            const rim = Math.sin((1 - t) * Math.PI);
            craterDisp += c.depth * 0.25 * rim;
            craterShadeOffset += 0.065 * rim;
          }
        }
      }

      // Realistic gentle downward planetary curvature (~2.8 deg drop across 6,000m limb)
      const curvDrop = -(dBeyond * dBeyond) / (2 * HORIZON_CURVATURE_RADIUS);
      const innerApronY = -2.2 + Math.sin(px * 0.011 + pz * 0.008) * 1.1;
      const anchorY = THREE.MathUtils.lerp(baseH * 0.65 - 1.5, innerApronY, 0.72);
      const y = anchorY * (1 - reliefBlend) + (-3 + hills + craterDisp) * reliefBlend + curvDrop;

      const mareWave = Math.sin(px * 0.0014 - pz * 0.0011) * 0.055;
      const fine = Math.sin(px * 0.032 + pz * 0.027) * 0.02;
      const limbDarken =
        rad > 5100 ? THREE.MathUtils.lerp(1, 0.78, (rad - 5100) / 900) : 1;
      const rawShade =
        THREE.MathUtils.lerp(baseShade, 0.35 + mareWave + craterShadeOffset + fine, 0.3 + 0.7 * reliefBlend) *
        limbDarken;

      return { y, shade: THREE.MathUtils.clamp(rawShade, 0.18, 0.62) };
    };

    for (let i = 0; i < count; i++) {
      const curr = ring[i];
      const x0 = -half + curr.ix * cell;
      const z0 = -half + curr.iz * cell;
      const h0 = terrain.heights[curr.iz * N + curr.ix];
      const s0 = edgeColor(h0);
      const len = Math.hypot(x0, z0) || 1;
      const ux = x0 / len;
      const uz = z0 / len;

      // Ring 0: exact perimeter match with 800x800 terrain
      positions[i * 3] = x0;
      positions[i * 3 + 1] = h0;
      positions[i * 3 + 2] = z0;
      colors[i * 3] = s0 * 0.99;
      colors[i * 3 + 1] = s0;
      colors[i * 3 + 2] = s0 * 1.03;

      // Rings 1..8: seamless extension out to 6,000m planetary horizon
      for (let r = 0; r < HORIZON_RING_RADII.length; r++) {
        const rad = HORIZON_RING_RADII[r];
        const px = ux * rad;
        const pz = uz * rad;
        const pt = sampleDistantHorizon(px, pz, rad, h0, s0);
        const vIdx = (r + 1) * count + i;
        positions[vIdx * 3] = px;
        positions[vIdx * 3 + 1] = pt.y;
        positions[vIdx * 3 + 2] = pz;
        colors[vIdx * 3] = pt.shade * 0.99;
        colors[vIdx * 3 + 1] = pt.shade;
        colors[vIdx * 3 + 2] = pt.shade * 1.03;
      }
    }

    let idxPtr = 0;
    for (let r = 0; r < HORIZON_RING_RADII.length; r++) {
      const innerBase = r * count;
      const outerBase = (r + 1) * count;
      for (let i = 0; i < count; i++) {
        const next = (i + 1) % count;
        const v00 = innerBase + i;
        const v01 = innerBase + next;
        const v10 = outerBase + i;
        const v11 = outerBase + next;

        indices[idxPtr++] = v00;
        indices[idxPtr++] = v01;
        indices[idxPtr++] = v10;

        indices[idxPtr++] = v01;
        indices[idxPtr++] = v11;
        indices[idxPtr++] = v10;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrain, terrainVersion]);

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => skirtGeometry.dispose(), [skirtGeometry]);

  return (
    <group>
      <mesh geometry={geometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.94}
          metalness={0.04}
          flatShading={false}
        />
      </mesh>
      <mesh geometry={skirtGeometry}>
        <meshStandardMaterial
          vertexColors
          roughness={0.95}
          metalness={0.03}
        />
      </mesh>
    </group>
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
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(b.rotationX, b.rotationY, 0);
      dummy.scale.set(
        b.radius * b.scaleX,
        b.radius * b.scaleY,
        b.radius * b.scaleZ,
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [terrain, terrainVersion]);

  if (terrain.boulders.length === 0) return null;

  return (
    <instancedMesh
      ref={meshRef}
      key={`boulders-${terrainVersion}-${terrain.boulders.length}`}
      args={[rockGeometry, undefined, terrain.boulders.length]}
      castShadow
      receiveShadow
    >
      <meshStandardMaterial color="#585d66" roughness={0.96} metalness={0.05} />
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
  const setMoonTextureStatus = useSimStore((s) => s.setMoonTextureStatus);
  const activeTerrain = simTransientRef.current.terrain;
  const activeSunPos: [number, number, number] =
    cameraMode === 'globe'
      ? computeGlobeSunPosition(lunarPhaseDeg)
      : lightingMode === 'full_moon'
        ? FULL_MOON_SUN
        : SOUTH_POLE_SUN;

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

  useEffect(() => {
    return () => {
      trajectoryLine.geometry.dispose();
      (trajectoryLine.material as THREE.Material).dispose();
    };
  }, [trajectoryLine]);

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
      camera.position.set(185, 225, 275);
      if (controls) {
        controls.target.set(35, 20, 0);
        controls.update();
      }
    } else if (cameraMode === 'globe') {
      camera.position.set(0, MOON_GLOBE_CENTER_Y + 420, 12200);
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

      {/* Modernized Starfield Cubemap Skybox, 4K Textured Moon Sphere (globe only) & Earthrise */}
      <group ref={celestialGroupRef}>
        <StarfieldSkybox />
        <DeepSpaceStarfield />
        {cameraMode === 'globe' ? (
          <FullMoonSphere onStatusChange={setMoonTextureStatus} />
        ) : null}
        <CelestialEarthAndSun sunPosition={activeSunPos} />
      </group>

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
        minDistance={cameraMode === 'globe' ? MOON_GLOBE_RADIUS * 1.32 : 8}
        maxDistance={cameraMode === 'globe' ? 24000 : 2400}
      />

      {/* Lunar Surface & Instanced Boulders (hidden visually in Full Moon globe mode, restored for nadir CV) */}
      <group ref={surfaceGroupRef} visible={cameraMode !== 'globe'}>
        <LunarTerrainMesh terrain={activeTerrain} terrainVersion={terrainVersion} />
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
        camera={{ fov: 48, near: 0.5, far: 45000, position: [308, 612, 18] }}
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
