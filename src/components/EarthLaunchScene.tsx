import { MutableRefObject, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { EarthAscentState, R_Earth } from '../sim/missionMath';
import { getCappedPixelRatio } from '../state/simStore';

export type EarthCameraMode = 'chase' | 'pad' | 'horizon';

const EARTH_VIS_RADIUS = 10000;
const TOWER_CLEARANCE_ALT_M = 4000;
const DAY_SKY_COLOR = new THREE.Color('#275b9e');
const TWILIGHT_SKY_COLOR = new THREE.Color('#0c2246');
const SPACE_SKY_COLOR = new THREE.Color('#02040a');

/**
 * Generates a lightweight procedural Earth continents/ocean/cloud texture so
 * the curved planetary horizon renders crisply with zero external asset downloads.
 */
function createProceduralEarthTexture(): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Deep ocean base gradient across latitudes
    const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
    oceanGrad.addColorStop(0.0, '#dde9f4');
    oceanGrad.addColorStop(0.08, '#174878');
    oceanGrad.addColorStop(0.5, '#0b2f59');
    oceanGrad.addColorStop(0.92, '#174878');
    oceanGrad.addColorStop(1.0, '#dde9f4');
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(0, 0, width, height);

    // Deterministic continental landmasses + arid highlands
    let seed = 48271;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 65; i++) {
      const cx = rand() * width;
      const cy = height * (0.14 + rand() * 0.72);
      const rx = 24 + rand() * 90;
      const ry = 14 + rand() * 48;
      const rot = rand() * Math.PI;
      const grad = ctx.createRadialGradient(cx, cy, rx * 0.1, cx, cy, rx);
      grad.addColorStop(0, i % 3 === 0 ? 'rgba(138, 128, 96, 0.88)' : 'rgba(54, 102, 72, 0.92)');
      grad.addColorStop(0.65, 'rgba(42, 86, 62, 0.72)');
      grad.addColorStop(1, 'rgba(11, 47, 89, 0)');
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    // Soft atmospheric cloud wisps
    for (let i = 0; i < 110; i++) {
      const cx = rand() * width;
      const cy = height * (0.06 + rand() * 0.88);
      const rx = 30 + rand() * 120;
      const ry = 6 + rand() * 18;
      const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, rx);
      grad.addColorStop(0, 'rgba(244, 249, 255, 0.34)');
      grad.addColorStop(0.6, 'rgba(232, 243, 255, 0.14)');
      grad.addColorStop(1, 'rgba(232, 243, 255, 0)');
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((rand() - 0.5) * 0.35);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Computes visual Earth offset beneath the rocket:
 * 1 unit = 10 m right off the pad for clear tower clearance, then smoothly matches
 * exact curved-Earth angular dip ratio (h / R_Earth) up to 200 km orbital altitude.
 */
function computeVisualEarthOffset(altitudeM: number): number {
  const towerPhase = Math.min(altitudeM * 0.1, 18);
  const macroOffset =
    altitudeM > 180 ? EARTH_VIS_RADIUS * ((altitudeM - 180) / R_Earth) : 0;
  return towerPhase + macroOffset;
}

function EarthLaunchStarfield({
  opacityRef,
}: {
  opacityRef: MutableRefObject<number>;
}) {
  const matRef = useRef<THREE.PointsMaterial>(null);

  const geometry = useMemo(() => {
    const count = 1800;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    let seed = 918273;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const u = nextRand();
      const v = nextRand();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const r = 45000 + nextRand() * 15000;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const bright = 0.45 + nextRand() * 0.55;
      const tint = nextRand();
      colors[i * 3] = bright * (tint > 0.72 ? 1.0 : 0.86);
      colors[i * 3 + 1] = bright * (tint < 0.2 ? 0.92 : 0.96);
      colors[i * 3 + 2] = bright * (tint > 0.72 ? 0.88 : 1.0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }, []);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(() => {
    if (matRef.current) {
      matRef.current.opacity = opacityRef.current;
    }
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial
        ref={matRef}
        vertexColors
        transparent
        opacity={0}
        size={1.85}
        sizeAttenuation={false}
        depthWrite={false}
      />
    </points>
  );
}

function AtmosphereGlowShell() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uGlowColor: { value: new THREE.Color('#3b82f6') },
          uHorizonColor: { value: new THREE.Color('#93c5fd') },
        },
        vertexShader: `
          varying vec3 vNormalWorld;
          varying vec3 vViewDir;
          void main() {
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vNormalWorld = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - worldPos.xyz);
            gl_Position = projectionMatrix * viewMatrix * worldPos;
          }
        `,
        fragmentShader: `
          uniform vec3 uGlowColor;
          uniform vec3 uHorizonColor;
          varying vec3 vNormalWorld;
          varying vec3 vViewDir;
          void main() {
            float rim = 1.0 - max(0.0, dot(vNormalWorld, vViewDir));
            float glow = pow(rim, 4.2) * 0.95;
            vec3 col = mix(uGlowColor, uHorizonColor, pow(rim, 7.0));
            gl_FragColor = vec4(col, clamp(glow, 0.0, 0.85));
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => () => material.dispose(), [material]);

  return (
    <mesh material={material}>
      <sphereGeometry args={[EARTH_VIS_RADIUS * 1.018, 96, 64]} />
    </mesh>
  );
}

function EarthLaunchContent({
  ascentRef,
  cameraMode,
  onSceneReady,
}: {
  ascentRef: MutableRefObject<EarthAscentState>;
  cameraMode: EarthCameraMode;
  onSceneReady: (invalidateFn: () => void) => void;
}) {
  const { camera, scene, invalidate } = useThree();
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const planetGroupRef = useRef<THREE.Group>(null);
  const launchpadGroupRef = useRef<THREE.Group>(null);
  const rocketPivotRef = useRef<THREE.Group>(null);
  const stage1StackRef = useRef<THREE.Group>(null);
  const sideBoosterLeftRef = useRef<THREE.Group>(null);
  const sideBoosterRightRef = useRef<THREE.Group>(null);
  const fairingLeftRef = useRef<THREE.Group>(null);
  const fairingRightRef = useRef<THREE.Group>(null);
  const stage1PlumeRef = useRef<THREE.Group>(null);
  const stage2PlumeRef = useRef<THREE.Group>(null);
  const towerArmUpperRef = useRef<THREE.Mesh>(null);
  const towerArmLowerRef = useRef<THREE.Mesh>(null);
  const starOpacityRef = useRef(0);
  const skyColorScratch = useMemo(() => new THREE.Color('#1e4b85'), []);

  const earthTexture = useMemo(() => createProceduralEarthTexture(), []);

  useEffect(() => {
    scene.background = skyColorScratch;
    onSceneReady(invalidate);
    return () => {
      earthTexture.dispose();
    };
  }, [earthTexture, invalidate, onSceneReady, scene, skyColorScratch]);

  // Apply clean camera presets when cameraMode changes
  useEffect(() => {
    const controls = controlsRef.current;
    if (cameraMode === 'chase') {
      camera.position.set(10.5, 4.5, 16.5);
      controls?.target.set(0, 1.4, 0);
    } else if (cameraMode === 'pad') {
      camera.position.set(-12, 1.6, 13.5);
      controls?.target.set(0, 1.8, 0);
    } else {
      camera.position.set(-18, 8.5, 34);
      controls?.target.set(4, -2.5, 0);
    }
    controls?.update();
    invalidate();
  }, [cameraMode, camera, invalidate]);

  useFrame((clockState) => {
    const s = ascentRef.current;

    // 1. Continuous atmospheric fade from daylight blue at sea level -> space void above 50 km
    const atmFade = Math.exp(-Math.max(0, s.altitudeM) / 15000);
    const highAltFade = Math.exp(-Math.max(0, s.altitudeM - 18000) / 14000);
    if (s.altitudeM < 18000) {
      skyColorScratch.lerpColors(TWILIGHT_SKY_COLOR, DAY_SKY_COLOR, atmFade);
    } else {
      skyColorScratch.lerpColors(SPACE_SKY_COLOR, TWILIGHT_SKY_COLOR, highAltFade);
    }
    scene.background = skyColorScratch;
    starOpacityRef.current = THREE.MathUtils.clamp(
      (s.altitudeM - 12000) / 36000,
      0.08,
      1.0,
    );

    // 2. Curved Earth placement beneath rocket with exact orbital horizon dip
    const visualEarthDrop = computeVisualEarthOffset(s.altitudeM);
    if (planetGroupRef.current) {
      planetGroupRef.current.position.set(
        0,
        -(EARTH_VIS_RADIUS + 3.4 + visualEarthDrop),
        0,
      );
      planetGroupRef.current.rotation.z = s.downrangeAngleRad;
    }

    // 3. Launchpad & umbilical tower (stays welded to Earth near liftoff, drops away cleanly)
    if (launchpadGroupRef.current) {
      const visible = s.altitudeM < TOWER_CLEARANCE_ALT_M && s.downrangeM < 4000;
      launchpadGroupRef.current.visible = visible;
      if (visible) {
        launchpadGroupRef.current.position.set(
          -s.downrangeM * 0.1,
          -3.4 - s.altitudeM * 0.1,
          0,
        );
        const retract = THREE.MathUtils.clamp(s.altitudeM / 35, 0, 1);
        if (towerArmUpperRef.current) {
          towerArmUpperRef.current.rotation.y = retract * 1.15;
        }
        if (towerArmLowerRef.current) {
          towerArmLowerRef.current.rotation.y = retract * 1.15;
        }
      }
    }

    // 4. Rocket pitch orientation (90 deg vertical at liftoff -> 0 deg horizontal by 140 km)
    if (rocketPivotRef.current) {
      const rotZ = -((90 - s.pitchDeg) * Math.PI) / 180;
      rocketPivotRef.current.rotation.set(0, 0, rotZ);
    }

    // 5. Stage 1 core & twin boosters separation physics
    if (stage1StackRef.current) {
      if (!s.stage1Separated) {
        stage1StackRef.current.visible = true;
        stage1StackRef.current.position.set(0, 0, 0);
        stage1StackRef.current.rotation.set(0, 0, 0);
      } else {
        const sepT = s.stageSeparationElapsedSec;
        stage1StackRef.current.visible = sepT < 16;
        stage1StackRef.current.position.set(
          -sepT * 0.45,
          -sepT * (1.8 + 0.65 * sepT),
          0,
        );
        stage1StackRef.current.rotation.set(0, 0, sepT * 0.09);
      }
    }

    if (sideBoosterLeftRef.current && sideBoosterRightRef.current) {
      if (!s.stage1Separated) {
        sideBoosterLeftRef.current.position.set(-0.62, -1.65, 0);
        sideBoosterLeftRef.current.rotation.set(0, 0, 0);
        sideBoosterRightRef.current.position.set(0.62, -1.65, 0);
        sideBoosterRightRef.current.rotation.set(0, 0, 0);
      } else {
        const sepT = s.stageSeparationElapsedSec;
        const flare = Math.min(sepT * 0.65, 6);
        sideBoosterLeftRef.current.position.set(-0.62 - flare, -1.65 - sepT * 0.8, 0);
        sideBoosterLeftRef.current.rotation.set(0, 0, sepT * 0.14);
        sideBoosterRightRef.current.position.set(0.62 + flare, -1.65 - sepT * 0.8, 0);
        sideBoosterRightRef.current.rotation.set(0, 0, -sepT * 0.14);
      }
    }

    // 6. Fairing clamshell separation at 110 km
    if (fairingLeftRef.current && fairingRightRef.current) {
      if (!s.fairingJettisoned) {
        fairingLeftRef.current.visible = true;
        fairingRightRef.current.visible = true;
        fairingLeftRef.current.position.set(0, 2.38, 0);
        fairingLeftRef.current.rotation.set(0, 0, 0);
        fairingRightRef.current.position.set(0, 2.38, 0);
        fairingRightRef.current.rotation.set(0, 0, 0);
      } else {
        const ft = s.fairingJettisonElapsedSec;
        const showFairing = ft < 10;
        fairingLeftRef.current.visible = showFairing;
        fairingRightRef.current.visible = showFairing;
        fairingLeftRef.current.position.set(-ft * 1.4, 2.38 - ft * 1.6, 0);
        fairingLeftRef.current.rotation.set(0, 0, ft * 0.25);
        fairingRightRef.current.position.set(ft * 1.4, 2.38 - ft * 1.6, 0);
        fairingRightRef.current.rotation.set(0, 0, -ft * 0.25);
      }
    }

    // 7. Dynamic exhaust plumes (Mach expansion + flicker)
    const flicker = 0.94 + Math.sin(clockState.clock.elapsedTime * 42) * 0.06;
    const altExpansion = 1 + THREE.MathUtils.clamp(s.altitudeM / 65000, 0, 1.35);

    if (stage1PlumeRef.current) {
      const stage1Firing =
        s.phase === 'STAGE_1_ASCENT' && !s.stage1Separated && s.throttle > 0.05;
      stage1PlumeRef.current.visible = stage1Firing;
      if (stage1Firing) {
        const lenScale = (0.65 + s.throttle * 0.75) * flicker;
        stage1PlumeRef.current.scale.set(
          altExpansion * (0.85 + s.throttle * 0.2),
          lenScale,
          altExpansion * (0.85 + s.throttle * 0.2),
        );
      }
    }

    if (stage2PlumeRef.current) {
      const stage2Firing =
        s.phase === 'STAGE_2_BURN' && !s.leoAchieved && s.throttle > 0.05;
      stage2PlumeRef.current.visible = stage2Firing;
      if (stage2Firing) {
        const vacLength = (0.85 + s.throttle * 0.65) * flicker;
        stage2PlumeRef.current.scale.set(1.25, vacLength, 1.25);
      }
    }
  });

  return (
    <>
      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.08}
        minDistance={6}
        maxDistance={90}
        onChange={() => invalidate()}
      />

      <ambientLight intensity={0.28} />
      <directionalLight position={[1800, 1400, 1100]} intensity={2.2} color="#fff7ed" />
      <directionalLight position={[-800, -400, 600]} intensity={0.35} color="#60a5fa" />

      <EarthLaunchStarfield opacityRef={starOpacityRef} />

      {/* Curved Earth + Fresnel Rayleigh Atmospheric Halo */}
      <group ref={planetGroupRef} position={[0, -(EARTH_VIS_RADIUS + 3.4), 0]}>
        <mesh>
          <sphereGeometry args={[EARTH_VIS_RADIUS, 96, 64]} />
          <meshStandardMaterial
            map={earthTexture}
            roughness={0.85}
            metalness={0.05}
          />
        </mesh>
        <AtmosphereGlowShell />
      </group>

      {/* Launchpad Concrete Apron & Umbilical Lattice Tower */}
      <group ref={launchpadGroupRef} position={[0, -3.4, 0]}>
        <mesh position={[0, -0.25, 0]}>
          <boxGeometry args={[12, 0.5, 10]} />
          <meshStandardMaterial color="#334155" roughness={0.9} metalness={0.1} />
        </mesh>
        <mesh position={[0, 0.2, 0]}>
          <boxGeometry args={[3.8, 0.45, 3.8]} />
          <meshStandardMaterial color="#475569" roughness={0.8} metalness={0.2} />
        </mesh>
        {/* Strongback / Umbilical Service Tower */}
        <group position={[-2.35, 0, -0.25]}>
          <mesh position={[0, 3.4, 0]}>
            <boxGeometry args={[0.85, 6.8, 0.85]} />
            <meshStandardMaterial color="#4b5563" roughness={0.65} metalness={0.4} />
          </mesh>
          <mesh position={[0, 6.95, 0]}>
            <boxGeometry args={[1.1, 0.3, 1.1]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.5} metalness={0.5} />
          </mesh>
          <mesh ref={towerArmLowerRef} position={[1.0, 2.2, 0.1]}>
            <boxGeometry args={[1.5, 0.12, 0.18]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.5} metalness={0.5} />
          </mesh>
          <mesh ref={towerArmUpperRef} position={[1.0, 4.9, 0.1]}>
            <boxGeometry args={[1.5, 0.12, 0.18]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.5} metalness={0.5} />
          </mesh>
        </group>
      </group>

      {/* Ascending 2-Stage Launch Vehicle */}
      <group ref={rocketPivotRef}>
        {/* Stage 1 Core + Twin Side Boosters */}
        <group ref={stage1StackRef}>
          {/* Core Tank Cylinder */}
          <mesh position={[0, -1.3, 0]}>
            <cylinderGeometry args={[0.34, 0.34, 3.7, 24]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.25} />
          </mesh>
          {/* Carbon Interstage Ring */}
          <mesh position={[0, 0.45, 0]}>
            <cylinderGeometry args={[0.35, 0.35, 0.55, 24]} />
            <meshStandardMaterial color="#18181b" roughness={0.65} metalness={0.3} />
          </mesh>
          {/* Core Engine Skirt & Nozzles */}
          <mesh position={[0, -3.28, 0]}>
            <cylinderGeometry args={[0.26, 0.36, 0.28, 16]} />
            <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.7} />
          </mesh>

          {/* Left Side Booster */}
          <group ref={sideBoosterLeftRef} position={[-0.62, -1.65, 0]}>
            <mesh>
              <cylinderGeometry args={[0.23, 0.23, 3.0, 18]} />
              <meshStandardMaterial color="#f1f5f9" roughness={0.38} metalness={0.22} />
            </mesh>
            <mesh position={[0, 1.78, 0]}>
              <coneGeometry args={[0.23, 0.56, 18]} />
              <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.25} />
            </mesh>
            <mesh position={[0, -1.6, 0]}>
              <cylinderGeometry args={[0.16, 0.22, 0.2, 14]} />
              <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.7} />
            </mesh>
          </group>

          {/* Right Side Booster */}
          <group ref={sideBoosterRightRef} position={[0.62, -1.65, 0]}>
            <mesh>
              <cylinderGeometry args={[0.23, 0.23, 3.0, 18]} />
              <meshStandardMaterial color="#f1f5f9" roughness={0.38} metalness={0.22} />
            </mesh>
            <mesh position={[0, 1.78, 0]}>
              <coneGeometry args={[0.23, 0.56, 18]} />
              <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.25} />
            </mesh>
            <mesh position={[0, -1.6, 0]}>
              <cylinderGeometry args={[0.16, 0.22, 0.2, 14]} />
              <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.7} />
            </mesh>
          </group>

          {/* Stage 1 + Twin Booster Plumes */}
          <group ref={stage1PlumeRef} position={[0, -3.45, 0]} visible={false}>
            <mesh position={[0, -1.65, 0]}>
              <coneGeometry args={[0.48, 3.3, 18]} />
              <meshBasicMaterial color="#fb923c" transparent opacity={0.62} depthWrite={false} />
            </mesh>
            <mesh position={[0, -1.1, 0]}>
              <coneGeometry args={[0.24, 2.2, 14]} />
              <meshBasicMaterial color="#fef3c7" transparent opacity={0.9} depthWrite={false} />
            </mesh>
            <mesh position={[-0.62, -1.35, 0]}>
              <coneGeometry args={[0.3, 2.7, 14]} />
              <meshBasicMaterial color="#fb923c" transparent opacity={0.55} depthWrite={false} />
            </mesh>
            <mesh position={[0.62, -1.35, 0]}>
              <coneGeometry args={[0.3, 2.7, 14]} />
              <meshBasicMaterial color="#fb923c" transparent opacity={0.55} depthWrite={false} />
            </mesh>
          </group>
        </group>

        {/* Stage 2 Upper Stage */}
        <group>
          <mesh position={[0, 1.22, 0]}>
            <cylinderGeometry args={[0.33, 0.33, 1.15, 24]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.35} metalness={0.25} />
          </mesh>
          {/* Cryo Telemetry Stripe */}
          <mesh position={[0, 1.55, 0]}>
            <cylinderGeometry args={[0.335, 0.335, 0.14, 24]} />
            <meshStandardMaterial color="#0f172a" roughness={0.6} metalness={0.3} />
          </mesh>
          {/* Vacuum MVac Engine Bell */}
          <mesh position={[0, 0.45, 0]}>
            <cylinderGeometry args={[0.14, 0.27, 0.4, 18, 1, true]} />
            <meshStandardMaterial
              color="#475569"
              metalness={0.85}
              roughness={0.25}
              side={THREE.DoubleSide}
            />
          </mesh>

          {/* Stage 2 Vacuum Plume */}
          <group ref={stage2PlumeRef} position={[0, 0.26, 0]} visible={false}>
            <mesh position={[0, -1.4, 0]}>
              <coneGeometry args={[0.62, 2.8, 18]} />
              <meshBasicMaterial color="#60a5fa" transparent opacity={0.34} depthWrite={false} />
            </mesh>
            <mesh position={[0, -0.85, 0]}>
              <coneGeometry args={[0.26, 1.7, 14]} />
              <meshBasicMaterial color="#e0f2fe" transparent opacity={0.78} depthWrite={false} />
            </mesh>
          </group>
        </group>

        {/* Lunar-TRN Payload Lander (Exposed cleanly after 110 km Fairing Jettison) */}
        <group position={[0, 1.98, 0]}>
          <mesh position={[0, 0.18, 0]}>
            <cylinderGeometry args={[0.2, 0.24, 0.32, 8]} />
            <meshStandardMaterial color="#f59e0b" roughness={0.45} metalness={0.75} />
          </mesh>
          <mesh position={[0, 0.44, 0]}>
            <cylinderGeometry args={[0.16, 0.2, 0.22, 12]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.35} />
          </mesh>
        </group>

        {/* Split Clamshell Payload Fairing */}
        <group ref={fairingLeftRef} position={[0, 2.38, 0]}>
          <mesh>
            <cylinderGeometry args={[0.37, 0.34, 1.15, 20, 1, false, 0, Math.PI]} />
            <meshStandardMaterial
              color="#f8fafc"
              roughness={0.32}
              metalness={0.2}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh position={[0, 0.85, 0]}>
            <coneGeometry args={[0.37, 0.56, 20, 1, false, 0, Math.PI]} />
            <meshStandardMaterial
              color="#f8fafc"
              roughness={0.32}
              metalness={0.2}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>

        <group ref={fairingRightRef} position={[0, 2.38, 0]}>
          <mesh>
            <cylinderGeometry args={[0.37, 0.34, 1.15, 20, 1, false, Math.PI, Math.PI]} />
            <meshStandardMaterial
              color="#f8fafc"
              roughness={0.32}
              metalness={0.2}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh position={[0, 0.85, 0]}>
            <coneGeometry args={[0.37, 0.56, 20, 1, false, Math.PI, Math.PI]} />
            <meshStandardMaterial
              color="#f8fafc"
              roughness={0.32}
              metalness={0.2}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>
      </group>
    </>
  );
}

export function EarthLaunchScene({
  ascentRef,
  cameraMode,
  onSceneReady,
}: {
  ascentRef: MutableRefObject<EarthAscentState>;
  cameraMode: EarthCameraMode;
  onSceneReady: (invalidateFn: () => void) => void;
}) {
  const [dpr] = useState(() => getCappedPixelRatio());

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#02040a]">
      <Canvas
        dpr={dpr}
        frameloop="demand"
        camera={{ fov: 45, near: 0.2, far: 120000, position: [10.5, 4.5, 16.5] }}
        gl={{ antialias: true, powerPreference: 'low-power' }}
      >
        <EarthLaunchContent
          ascentRef={ascentRef}
          cameraMode={cameraMode}
          onSceneReady={onSceneReady}
        />
      </Canvas>
    </div>
  );
}
