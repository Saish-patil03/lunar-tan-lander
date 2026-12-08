import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { ArrowRight, Play, RotateCcw } from 'lucide-react';
import {
  D_EarthMoon,
  DEFAULT_LAUNCH_VEHICLE,
  LLO_TARGET_ALTITUDE_M,
  R_Earth,
  R_Moon,
  calcDeltaV,
  calcHohmannTLI,
  calcLoiDetails,
  calcPropellantRequired,
} from '../sim/missionMath';
import {
  LunarBiome,
  LunarLandingSite,
  PRESET_LUNAR_SITES,
  SampledAlbedoColor,
  formatLatLon,
  latLonToLocalUnitVec,
  loadLunarAlbedoSampler,
  resolveLunarSiteFromCoords,
  uvToLatLon,
} from '../sim/lunarSites';
import {
  TERRAIN_GRID_SIZE,
  TERRAIN_WORLD_SIZE,
  generateLunarTerrain,
} from '../sim/terrain';
import { getCappedPixelRatio, useSimStore } from '../state/simStore';
import { DeepSpaceStarfield, StarfieldSkybox, useLunarMaps } from './FullMoonBackdrop';

const MOON_PICKER_RADIUS = 10;
const LLO_RING_RADIUS = MOON_PICKER_RADIUS * ((R_Moon + LLO_TARGET_ALTITUDE_M) / R_Moon);

const BIOME_LABEL: Record<LunarBiome, string> = {
  maria: 'Mare Basalt',
  highlands: 'Highlands',
  polar: 'Polar Cratered',
  ejecta: 'Impact Ejecta',
  basin: 'Impact Basin',
};

export function TliTransferPhase({
  onProceedToLlo,
}: {
  onProceedToLlo: () => void;
}) {
  const [leoAltKm, setLeoAltKm] = useState(200);
  const [burnTriggered, setBurnTriggered] = useState(false);
  const [transferProgress, setTransferProgress] = useState(0);

  const tli = useMemo(
    () => calcHohmannTLI(R_Earth + leoAltKm * 1000, D_EarthMoon),
    [leoAltKm],
  );

  const initialMassKg = DEFAULT_LAUNCH_VEHICLE.payloadMassKg;
  const tliIsp = 382;
  const propConsumedKg = useMemo(
    () => calcPropellantRequired(tliIsp, initialMassKg, tli.deltaV_TLI),
    [initialMassKg, tli.deltaV_TLI],
  );
  const finalMassKg = Math.max(1000, initialMassKg - propConsumedKg);
  const verifiedDv = useMemo(
    () => calcDeltaV(tliIsp, initialMassKg, finalMassKg),
    [initialMassKg, finalMassKg],
  );

  useEffect(() => {
    if (!burnTriggered || transferProgress >= 1) return;
    let rafId = 0;
    let lastMs = performance.now();
    const tick = (nowMs: number) => {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.1);
      lastMs = nowMs;
      setTransferProgress((p) => Math.min(1, p + dt * 0.28));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [burnTriggered, transferProgress]);

  const earthX = -135;
  const leoR = 22;
  const moonOrbitR = 315;
  const trueAnomaly = transferProgress * Math.PI;
  const rx = 168.5;
  const ry = 83.2;
  const cx = 11.5;
  const scX = cx - rx * Math.cos(trueAnomaly);
  const scY = -ry * Math.sin(trueAnomaly);
  const elapsedHours = transferProgress * tli.timeOfFlightHours;

  return (
    <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
      <section className="relative flex-1 lg:w-[70%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-white/[0.06] bg-[#04060a] flex flex-col items-center justify-center p-6">
        <svg
          viewBox="-230 -150 490 300"
          className="w-full max-w-[780px] h-auto select-none"
          role="img"
          aria-label="Hohmann Trans-Lunar Injection Trajectory"
        >
          <circle
            cx={earthX}
            cy={0}
            r={moonOrbitR}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeDasharray="3 5"
          />
          <circle
            cx={earthX}
            cy={0}
            r={leoR}
            fill="none"
            stroke="rgba(56,189,248,0.45)"
            strokeWidth={1.2}
          />
          <ellipse
            cx={cx}
            cy={0}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="rgba(255,255,255,0.09)"
            strokeWidth={1}
            strokeDasharray="2 4"
          />
          <path
            d={`M ${cx - rx},0 A ${rx} ${ry} 0 0 1 ${cx + rx},0`}
            fill="none"
            stroke="rgba(56,189,248,0.65)"
            strokeWidth={1.8}
          />

          <circle cx={earthX} cy={0} r={14} fill="#1d4ed8" />
          <circle
            cx={earthX}
            cy={0}
            r={16.5}
            fill="none"
            stroke="rgba(96,165,250,0.45)"
            strokeWidth={1.5}
          />
          <text
            x={earthX}
            y={38}
            textAnchor="middle"
            fill="rgba(255,255,255,0.6)"
            fontSize="9"
            fontFamily="IBM Plex Mono, monospace"
          >
            Earth ({leoAltKm} km LEO)
          </text>

          <circle cx={cx - rx} cy={0} r={3.2} fill="#f59e0b" />
          <text
            x={cx - rx - 4}
            y={18}
            textAnchor="middle"
            fill="rgba(251,191,36,0.9)"
            fontSize="8.5"
            fontFamily="IBM Plex Mono, monospace"
          >
            TLI Burn +{Math.round(tli.deltaV_TLI)} m/s
          </text>

          <circle cx={cx + rx} cy={0} r={8.5} fill="#cbd5e1" />
          <circle
            cx={cx + rx}
            cy={0}
            r={15}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeDasharray="2 2"
          />
          <text
            x={cx + rx}
            y={28}
            textAnchor="middle"
            fill="rgba(255,255,255,0.65)"
            fontSize="9"
            fontFamily="IBM Plex Mono, monospace"
          >
            Moon SOI (384,400 km)
          </text>

          <circle cx={scX} cy={scY} r={4.5} fill="#ffffff" />
          <circle
            cx={scX}
            cy={scY}
            r={9}
            fill="none"
            stroke="rgba(56,189,248,0.65)"
            strokeWidth={1}
          />
          <text
            x={scX}
            y={scY - 12}
            textAnchor="middle"
            fill="rgba(255,255,255,0.85)"
            fontSize="8.5"
            fontFamily="IBM Plex Mono, monospace"
          >
            T+{elapsedHours.toFixed(1)} h
          </text>
        </svg>

        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-1 rounded-full bg-black/60 p-1 backdrop-blur-md ring-1 ring-white/[0.09] mt-4">
          <button
            type="button"
            onClick={() => {
              if (transferProgress >= 1) setTransferProgress(0);
              setBurnTriggered((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1 text-[11px] font-semibold text-black hover:bg-white/90 transition whitespace-nowrap"
          >
            <Play className="w-3 h-3" />
            {transferProgress >= 1
              ? 'Replay Transfer'
              : burnTriggered
                ? 'Pause Coast'
                : 'Ignite TLI Burn'}
          </button>

          <button
            type="button"
            onClick={() => {
              setBurnTriggered(false);
              setTransferProgress(0);
            }}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-white/70 hover:text-white transition"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>

          <span className="h-3 w-px bg-white/15 mx-1" />

          <button
            type="button"
            onClick={onProceedToLlo}
            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/90 px-3 py-1 text-[11px] font-semibold text-black hover:bg-emerald-300 transition whitespace-nowrap"
          >
            3. Lunar Orbit Insertion
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      <aside className="flex-1 lg:w-[30%] lg:flex-none bg-[#07080b] px-5 py-4 overflow-y-auto flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Trans-Lunar Injection
            </h2>
            <span className="font-mono text-[11px] text-sky-300">Hohmann</span>
          </div>

          <label className="flex flex-col gap-1.5 text-[11px] text-white/60">
            <div className="flex justify-between font-mono">
              <span>Parking Orbit Altitude</span>
              <span className="text-white/90">{leoAltKm} km</span>
            </div>
            <input
              type="range"
              min={160}
              max={400}
              step={10}
              value={leoAltKm}
              onChange={(e) => setLeoAltKm(Number(e.target.value))}
              className="minimal-slider"
            />
          </label>

          <div className="grid grid-cols-2 gap-x-4 gap-y-3 pt-1">
            <Metric label="Δv TLI Burn" value={`${tli.deltaV_TLI.toFixed(1)} m/s`} />
            <Metric
              label="Time of Flight"
              value={`${tli.timeOfFlightHours.toFixed(1)} h`}
            />
            <Metric
              label="Semi-Major Axis (a)"
              value={`${(tli.semiMajorAxis / 1000).toFixed(0)} km`}
            />
            <Metric label="Eccentricity (e)" value={tli.eccentricity.toFixed(4)} />
            <Metric label="LEO Velocity" value={`${tli.vLeo.toFixed(0)} m/s`} />
            <Metric
              label="Transfer Perigee v"
              value={`${tli.vTransferPerigee.toFixed(0)} m/s`}
            />
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        <section className="flex flex-col gap-3">
          <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
            Tsiolkovsky Burn Budget
          </h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Metric label="Stage Stack Mass" value={`${(initialMassKg / 1000).toFixed(1)} t`} />
            <Metric label="Propellant Used" value={`${(propConsumedKg / 1000).toFixed(2)} t`} />
            <Metric label="Post-Burn Mass" value={`${(finalMassKg / 1000).toFixed(2)} t`} />
            <Metric label="Verified Δv" value={`${verifiedDv.toFixed(1)} m/s`} />
          </div>
        </section>

        <div className="mt-auto pt-2">
          <button
            type="button"
            onClick={onProceedToLlo}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-white py-2 px-4 text-[12px] font-semibold text-black hover:bg-white/90 transition"
          >
            Commit to 3. Lunar Orbit & Pick Site
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    </main>
  );
}

function surfaceMarkerTransform(latDeg: number, lonDeg: number, radius: number) {
  const [ux, uy, uz] = latLonToLocalUnitVec(latDeg, lonDeg);
  const normal = new THREE.Vector3(ux, uy, uz);
  const pos = normal.clone().multiplyScalar(radius);
  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    normal,
  );
  const stalkQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    normal,
  );
  return { pos, quat, stalkQuat, normal };
}

function InteractiveMoonContent({
  selectedSite,
  surveyLighting,
  cameraFocusTarget,
  onPickCoords,
  onHoverCoords,
}: {
  selectedSite: LunarLandingSite;
  surveyLighting: boolean;
  cameraFocusTarget: { latDeg: number; lonDeg: number; seq: number } | null;
  onPickCoords: (latDeg: number, lonDeg: number) => void;
  onHoverCoords: (coords: { latDeg: number; lonDeg: number } | null) => void;
}) {
  const { gl, camera, invalidate } = useThree();
  const maps = useLunarMaps(gl, invalidate);
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const animatingCamRef = useRef<THREE.Vector3 | null>(null);

  const sphereGeo = useMemo(
    () => new THREE.SphereGeometry(MOON_PICKER_RADIUS, 128, 128, 0),
    [],
  );
  const normalScale = useMemo(() => new THREE.Vector2(1.4, 1.4), []);
  const zAxisVec = useMemo(() => new THREE.Vector3(0, 0, 1), []);
  const yAxisVec = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const activeMarkerQuat = useMemo(() => {
    const [ux, uy, uz] = latLonToLocalUnitVec(selectedSite.latDeg, selectedSite.lonDeg);
    return new THREE.Quaternion().setFromUnitVectors(zAxisVec, new THREE.Vector3(ux, uy, uz));
  }, [selectedSite.latDeg, selectedSite.lonDeg, zAxisVec]);
  const activeStalkQuat = useMemo(() => {
    const [ux, uy, uz] = latLonToLocalUnitVec(selectedSite.latDeg, selectedSite.lonDeg);
    return new THREE.Quaternion().setFromUnitVectors(yAxisVec, new THREE.Vector3(ux, uy, uz));
  }, [selectedSite.latDeg, selectedSite.lonDeg, yAxisVec]);

  const activeMarkerPos = useMemo<[number, number, number]>(() => {
    const [ux, uy, uz] = latLonToLocalUnitVec(selectedSite.latDeg, selectedSite.lonDeg);
    const r = MOON_PICKER_RADIUS + 0.04;
    return [ux * r, uy * r, uz * r];
  }, [selectedSite.latDeg, selectedSite.lonDeg]);

  const activeStalkPos = useMemo<[number, number, number]>(() => {
    const [ux, uy, uz] = latLonToLocalUnitVec(selectedSite.latDeg, selectedSite.lonDeg);
    const r = MOON_PICKER_RADIUS + 0.6;
    return [ux * r, uy * r, uz * r];
  }, [selectedSite.latDeg, selectedSite.lonDeg]);

  const presetMarkers = useMemo(
    () =>
      PRESET_LUNAR_SITES.map((site) => ({
        site,
        ...surfaceMarkerTransform(site.latDeg, site.lonDeg, MOON_PICKER_RADIUS + 0.03),
      })),
    [],
  );

  useEffect(() => () => sphereGeo.dispose(), [sphereGeo]);

  // Swing orbital camera cleanly toward a preset or view orientation
  useEffect(() => {
    if (!cameraFocusTarget) return;
    const [ux, uy, uz] = latLonToLocalUnitVec(
      cameraFocusTarget.latDeg,
      cameraFocusTarget.lonDeg,
    );
    const curDist = Math.max(18, Math.min(34, camera.position.length() || 27));
    animatingCamRef.current = new THREE.Vector3(ux, uy, uz).multiplyScalar(curDist);
    invalidate();
  }, [cameraFocusTarget, camera, invalidate]);

  useFrame((_, delta) => {
    const targetPos = animatingCamRef.current;
    if (targetPos && controlsRef.current) {
      const alpha = Math.min(1, delta * 6.5);
      camera.position.lerp(targetPos, alpha);
      camera.position.setLength(targetPos.length());
      controlsRef.current.update();
      if (camera.position.distanceToSquared(targetPos) < 0.02) {
        camera.position.copy(targetPos);
        controlsRef.current.update();
        animatingCamRef.current = null;
      } else {
        invalidate();
      }
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    downPosRef.current = { x: e.clientX, y: e.clientY };
    animatingCamRef.current = null;
  };

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!downPosRef.current) return;
    const dist = Math.hypot(
      e.clientX - downPosRef.current.x,
      e.clientY - downPosRef.current.y,
    );
    downPosRef.current = null;
    if (dist > 6 || !e.uv) return;
    e.stopPropagation();
    const { latDeg, lonDeg } = uvToLatLon(e.uv.x, e.uv.y);
    onPickCoords(latDeg, lonDeg);
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!e.uv) return;
    onHoverCoords(uvToLatLon(e.uv.x, e.uv.y));
  };

  return (
    <>
      <color attach="background" args={['#02040a']} />
      <StarfieldSkybox />
      <DeepSpaceStarfield />

      <ambientLight intensity={surveyLighting ? 0.58 : 0.1} />
      <directionalLight
        position={[42, 14, 32]}
        intensity={surveyLighting ? 2.1 : 3.2}
        color="#fffdf7"
      />
      {surveyLighting ? (
        <directionalLight position={[-38, -16, -28]} intensity={1.1} color="#dbeafe" />
      ) : null}

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        enablePan={false}
        minDistance={14.5}
        maxDistance={46}
        onChange={() => invalidate()}
      />

      {/* Interactive 4K LRO Moon Sphere */}
      <mesh
        geometry={sphereGeo}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerMove={handlePointerMove}
        onPointerOut={() => onHoverCoords(null)}
      >
        <meshStandardMaterial
          color={maps.colorMap ? '#ffffff' : '#8e8a84'}
          map={maps.colorMap}
          normalMap={maps.normalMap}
          normalScale={normalScale}
          roughness={1.0}
          metalness={0.0}
        />
      </mesh>

      {/* 100 km Low Lunar Orbit Track */}
      <mesh rotation={[Math.PI * 0.36, 0.28, 0.15]}>
        <torusGeometry args={[LLO_RING_RADIUS, 0.028, 8, 128]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.35} />
      </mesh>

      {/* Iconic Lunar Landing Site Beacons */}
      {presetMarkers.map(({ site, pos, quat }) => {
        const isSelected = site.id === selectedSite.id;
        return (
          <mesh
            key={site.id}
            position={pos}
            quaternion={quat}
            onClick={(e) => {
              e.stopPropagation();
              onPickCoords(site.latDeg, site.lonDeg);
            }}
          >
            <ringGeometry args={[isSelected ? 0.18 : 0.1, isSelected ? 0.3 : 0.18, 20]} />
            <meshBasicMaterial
              color={isSelected ? '#10b981' : '#fbbf24'}
              side={THREE.DoubleSide}
              transparent
              opacity={isSelected ? 0.95 : 0.78}
            />
          </mesh>
        );
      })}

      {/* Active Selected Site Target Reticle & Beacon */}
      <group>
        <mesh position={activeMarkerPos} quaternion={activeMarkerQuat}>
          <ringGeometry args={[0.26, 0.42, 32]} />
          <meshBasicMaterial color="#34d399" side={THREE.DoubleSide} />
        </mesh>
        <mesh position={activeStalkPos} quaternion={activeStalkQuat}>
          <cylinderGeometry args={[0.03, 0.03, 1.15, 8]} />
          <meshBasicMaterial color="#34d399" transparent opacity={0.85} />
        </mesh>
      </group>
    </>
  );
}

export function LunarOrbitSitePhase({
  onProceedToLanding,
}: {
  onProceedToLanding: () => void;
}) {
  const landingSite = useSimStore((s) => s.landingSite);
  const terrainSeed = useSimStore((s) => s.telemetry.terrainSeed);
  const selectLandingSite = useSimStore((s) => s.selectLandingSite);
  const randomizeTerrainSeed = useSimStore((s) => s.randomizeTerrainSeed);

  const [vInfMs, setVInfMs] = useState(910);
  const [loiCaptured, setLoiCaptured] = useState(false);
  const [surveyLighting, setSurveyLighting] = useState(true);
  const [hoverCoords, setHoverCoords] = useState<{ latDeg: number; lonDeg: number } | null>(
    null,
  );
  const [dpr] = useState(() => getCappedPixelRatio());
  const [cameraFocusTarget, setCameraFocusTarget] = useState<{
    latDeg: number;
    lonDeg: number;
    seq: number;
  }>({ latDeg: landingSite.latDeg, lonDeg: landingSite.lonDeg, seq: 0 });

  const samplerRef = useRef<
    ((latDeg: number, lonDeg: number) => SampledAlbedoColor) | null
  >(null);
  const reconCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    loadLunarAlbedoSampler().then((fn) => {
      if (alive && fn) {
        samplerRef.current = fn;
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const pickCoordinates = useCallback(
    (latDeg: number, lonDeg: number, focusCamera = false) => {
      const sample = samplerRef.current ? samplerRef.current(latDeg, lonDeg) : null;
      const site = resolveLunarSiteFromCoords(latDeg, lonDeg, sample);
      selectLandingSite(site);
      if (focusCamera) {
        setCameraFocusTarget((prev) => ({
          latDeg: site.latDeg,
          lonDeg: site.lonDeg,
          seq: prev.seq + 1,
        }));
      }
    },
    [selectLandingSite],
  );

  const selectPresetSite = useCallback(
    (site: LunarLandingSite) => {
      selectLandingSite(site);
      setCameraFocusTarget((prev) => ({
        latDeg: site.latDeg,
        lonDeg: site.lonDeg,
        seq: prev.seq + 1,
      }));
    },
    [selectLandingSite],
  );

  const focusHemisphere = useCallback((latDeg: number, lonDeg: number) => {
    setCameraFocusTarget((prev) => ({ latDeg, lonDeg, seq: prev.seq + 1 }));
  }, []);

  const loi = useMemo(
    () => calcLoiDetails(vInfMs, R_Moon + LLO_TARGET_ALTITUDE_M),
    [vInfMs],
  );

  const reconStats = useMemo(() => {
    const terrain = generateLunarTerrain(terrainSeed, TERRAIN_GRID_SIZE, {
      biome: landingSite.biome,
      roughnessScale: landingSite.roughnessScale,
      craterCount: landingSite.craterCount,
      boulderCount: landingSite.boulderCount,
      regolithRgb: landingSite.regolithRgb,
    });
    const centerElev = terrain.getElevation(0, 0);
    const centerSlope = terrain.getSlopeDeg(0, 0);
    const boulderDist = terrain.getNearestBoulderDistance(0, 0);
    return { terrain, centerElev, centerSlope, boulderDist };
  }, [terrainSeed, landingSite]);

  useEffect(() => {
    const canvas = reconCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { terrain } = reconStats;
    const size = TERRAIN_GRID_SIZE;
    const img = ctx.createImageData(size, size);
    const span = Math.max(1, terrain.maxElevation - terrain.minElevation);

    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const idx = z * size + x;
        const hNorm = (terrain.heights[idx] - terrain.minElevation) / span;
        const worldX = (x / (size - 1) - 0.5) * TERRAIN_WORLD_SIZE;
        const worldZ = (z / (size - 1) - 0.5) * TERRAIN_WORLD_SIZE;
        const slope = terrain.getSlopeDeg(worldX, worldZ);

        const base = 42 + hNorm * 135;
        const r = slope > 14 ? Math.min(255, base * 1.18 + 30) : base;
        const g = slope > 14 ? base * 0.78 : slope < 7 ? Math.min(255, base * 1.05 + 10) : base;
        const b = slope > 14 ? base * 0.72 : base * 0.98;

        const out = idx * 4;
        img.data[out] = Math.round(r);
        img.data[out + 1] = Math.round(g);
        img.data[out + 2] = Math.round(b);
        img.data[out + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [reconStats]);

  const [initCamX, initCamY, initCamZ] = useMemo(() => {
    const [ux, uy, uz] = latLonToLocalUnitVec(landingSite.latDeg, landingSite.lonDeg);
    return [ux * 27, uy * 27, uz * 27] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
      {/* Left 70%: True 3D Click-Anywhere LRO Moon Surface Picker */}
      <section className="relative flex-1 lg:w-[70%] lg:flex-none min-h-[380px] border-b lg:border-b-0 lg:border-r border-white/[0.06] bg-[#02040a]">
        <div
          className="h-full w-full"
          style={{ cursor: hoverCoords ? 'crosshair' : 'grab' }}
        >
          <Canvas
            dpr={dpr}
            frameloop="demand"
            camera={{
              fov: 36,
              near: 0.2,
              far: 120000,
              position: [initCamX, initCamY, initCamZ],
            }}
            gl={{ antialias: true, powerPreference: 'low-power' }}
          >
            <InteractiveMoonContent
              selectedSite={landingSite}
              surveyLighting={surveyLighting}
              cameraFocusTarget={cameraFocusTarget}
              onPickCoords={(lat, lon) => pickCoordinates(lat, lon, false)}
              onHoverCoords={setHoverCoords}
            />
          </Canvas>
        </div>

        {/* Top Floating Controls: Quick Hemisphere Views & Survey Lighting Toggle */}
        <div className="pointer-events-none absolute top-3.5 left-4 right-4 flex flex-wrap items-start justify-between gap-2">
          <div className="pointer-events-auto inline-flex items-center rounded-full bg-black/55 p-0.5 backdrop-blur-md ring-1 ring-white/[0.09] text-[11px]">
            <button
              type="button"
              onClick={() => focusHemisphere(0, 0)}
              className="rounded-full px-2.5 py-1 text-white/70 hover:text-white transition"
            >
              Nearside
            </button>
            <button
              type="button"
              onClick={() => focusHemisphere(-20, 178)}
              className="rounded-full px-2.5 py-1 text-white/70 hover:text-white transition"
            >
              Farside
            </button>
            <button
              type="button"
              onClick={() => focusHemisphere(88, 0)}
              className="rounded-full px-2.5 py-1 text-white/70 hover:text-white transition"
            >
              North Pole
            </button>
            <button
              type="button"
              onClick={() => focusHemisphere(-88, 0)}
              className="rounded-full px-2.5 py-1 text-white/70 hover:text-white transition"
            >
              South Pole
            </button>
            <button
              type="button"
              onClick={() => focusHemisphere(landingSite.latDeg, landingSite.lonDeg)}
              className="rounded-full bg-white/[0.14] px-2.5 py-1 font-medium text-white transition"
            >
              Target
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSurveyLighting((s) => !s)}
            className="pointer-events-auto rounded-full bg-black/55 px-3 py-1 text-[11px] font-medium text-white/80 backdrop-blur-md ring-1 ring-white/[0.09] hover:text-white transition"
          >
            {surveyLighting ? 'Survey Light (All Surface)' : 'Solar Terminator'}
          </button>
        </div>

        {/* Bottom Floating Cursor / Selected Coordinate Banner */}
        <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2">
          <div className="rounded-full bg-black/65 px-3 py-1.5 font-mono text-[11px] text-white/85 backdrop-blur-md ring-1 ring-white/[0.1]">
            {hoverCoords
              ? `Click Moon to Target · ${formatLatLon(hoverCoords.latDeg, hoverCoords.lonDeg)}`
              : `Drag to Orbit Moon · Click Any Surface or Pin to Land There`}
          </div>

          <div className="rounded-full bg-emerald-500/15 px-3 py-1.5 font-mono text-[11px] text-emerald-300 backdrop-blur-md ring-1 ring-emerald-500/30">
            Locked: {landingSite.name} · {formatLatLon(landingSite.latDeg, landingSite.lonDeg)}
          </div>
        </div>
      </section>

      {/* Right 30%: Global Lunar Surface Catalog, Lat/Lon Picker & LOI */}
      <aside className="flex-1 lg:w-[30%] lg:flex-none bg-[#07080b] px-5 py-4 overflow-y-auto flex flex-col gap-4">
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Selected Surface
            </h2>
            <span className="font-mono text-[10.5px] text-emerald-300">
              {BIOME_LABEL[landingSite.biome]}
            </span>
          </div>

          <div>
            <div className="text-[14px] font-semibold text-white">
              {landingSite.name}
            </div>
            <div className="text-[11px] text-white/55">{landingSite.subtitle}</div>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1">
            <label className="flex flex-col gap-1 text-[10.5px] text-white/55">
              <div className="flex justify-between font-mono">
                <span>Latitude</span>
                <span className="text-white/90">{landingSite.latDeg.toFixed(1)}°</span>
              </div>
              <input
                type="range"
                min={-89.5}
                max={89.5}
                step={0.5}
                value={landingSite.latDeg}
                onChange={(e) =>
                  pickCoordinates(Number(e.target.value), landingSite.lonDeg, true)
                }
                className="minimal-slider"
              />
            </label>

            <label className="flex flex-col gap-1 text-[10.5px] text-white/55">
              <div className="flex justify-between font-mono">
                <span>Longitude</span>
                <span className="text-white/90">{landingSite.lonDeg.toFixed(1)}°</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={0.5}
                value={landingSite.lonDeg}
                onChange={(e) =>
                  pickCoordinates(landingSite.latDeg, Number(e.target.value), true)
                }
                className="minimal-slider"
              />
            </label>
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        {/* All Real Lunar Surface Presets */}
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Lunar Surface Catalog
            </h2>
            <span className="font-mono text-[10.5px] text-white/45">
              {PRESET_LUNAR_SITES.length} regions
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
            {PRESET_LUNAR_SITES.map((site) => {
              const active = site.id === landingSite.id;
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => selectPresetSite(site)}
                  className={`rounded-md px-2.5 py-1.5 text-left transition ring-1 ${
                    active
                      ? 'bg-white/[0.14] text-white ring-emerald-400/50'
                      : 'bg-white/[0.03] text-white/75 ring-white/[0.08] hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <div className="text-[11px] font-medium truncate">{site.name}</div>
                  <div className="font-mono text-[9.5px] text-white/45 truncate">
                    {BIOME_LABEL[site.biome]} · {site.latDeg.toFixed(1)}°
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        {/* Local 800m DEM Preview & Biome Terrain Stats */}
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              800m Surface Patch
            </h2>
            <button
              type="button"
              onClick={randomizeTerrainSeed}
              className="font-mono text-[10.5px] text-white/60 hover:text-white transition"
            >
              Vary Local Relief
            </button>
          </div>

          <div className="flex items-center gap-3">
            <canvas
              ref={reconCanvasRef}
              width={TERRAIN_GRID_SIZE}
              height={TERRAIN_GRID_SIZE}
              className="h-24 w-24 shrink-0 rounded-md ring-1 ring-white/[0.12] bg-black"
            />
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 flex-1">
              <Metric label="Solar Elev" value={`${landingSite.solarElevDeg.toFixed(1)} °`} />
              <Metric label="Gravity" value={`${landingSite.gravityMs2.toFixed(3)} m/s²`} />
              <Metric
                label="Craters"
                value={`${reconStats.terrain.craters.length}`}
              />
              <Metric
                label="Boulders"
                value={`${reconStats.terrain.boulders.length}`}
              />
            </div>
          </div>
        </section>

        <div className="h-px bg-white/[0.07]" />

        {/* LOI Capture Burn */}
        <section className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[11px] font-medium uppercase tracking-[0.09em] text-white/50">
              Lunar Orbit Capture
            </h2>
            <span
              className={`font-mono text-[10.5px] ${
                loiCaptured ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {loiCaptured ? '100 km LLO' : `Δv ${loi.deltaV_LOI.toFixed(0)} m/s`}
            </span>
          </div>

          <label className="flex flex-col gap-1 text-[10.5px] text-white/55">
            <div className="flex justify-between font-mono">
              <span>Approach v_∞</span>
              <span className="text-white/90">{vInfMs} m/s</span>
            </div>
            <input
              type="range"
              min={750}
              max={1150}
              step={10}
              value={vInfMs}
              onChange={(e) => setVInfMs(Number(e.target.value))}
              className="minimal-slider"
            />
          </label>

          <button
            type="button"
            onClick={() => setLoiCaptured(true)}
            disabled={loiCaptured}
            className="rounded-full bg-white/[0.08] py-1 px-3 text-[11px] font-medium text-white/85 ring-1 ring-white/[0.12] hover:bg-white/[0.14] disabled:bg-emerald-500/15 disabled:text-emerald-300 disabled:ring-emerald-500/30 transition"
          >
            {loiCaptured
              ? `LOI Complete · ${loi.vCircular.toFixed(0)} m/s Orbit`
              : `Execute LOI Burn (−${loi.deltaV_LOI.toFixed(0)} m/s)`}
          </button>
        </section>

        <div className="mt-auto pt-1">
          <button
            type="button"
            onClick={onProceedToLanding}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-white py-2 px-4 text-[12px] font-semibold text-black hover:bg-white/90 transition"
          >
            Commit De-Orbit → Land Here
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10.5px] text-white/50">{label}</span>
      <span className="font-mono text-[13px] font-medium text-white/95">
        {value}
      </span>
    </div>
  );
}
