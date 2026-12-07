# Lunar-TRN — Autonomous Vision-Based Hazard Avoidance Lunar Lander Simulator

[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-blue)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-R3F-black)](https://docs.pmnd.rs/react-three-fiber)
[![Vitest](https://img.shields.io/badge/Tests-17%2F17%20Passing-brightgreen)](https://vitest.dev/)
[![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000)](https://vercel.com)

> **Live Demo:** [https://lunar-tan-lander.vercel.app](https://lunar-tan-lander.vercel.app)

**Lunar-TRN** is a browser-based, aerospace-grade closed-loop lunar powered descent simulator combining a **6-DOF RK4 flight dynamics engine**, **procedural South Pole terrain & synthetic nadir optical/LiDAR sensors**, a **non-blocking Web Worker Terrain Relative Navigation (TRN) / Hazard Detection & Avoidance (HDA) vision pipeline**, and a **4-phase autonomous GNC controller** inside a low-thermal Mission Control interface.

---

## System Architecture

Physics propagation (`100 Hz`), nadir optical/LiDAR capture (`5 Hz`), Web Worker computer vision (`5 Hz`), and React Mission Control HUD updates (`10 Hz`) are strictly decoupled via transient refs so UI rendering never stalls flight control or spikes CPU/GPU thermals.

```mermaid
flowchart LR
    P["6-DOF RK4 Physics Engine\n(dt = 0.01 s · Variable Mass)"] -->|"State (pos, vel, q, omega, fuel)"| S["Synthetic Nadir Sensor\n(128x128 Grayscale + LiDAR @ 5 Hz)"]
    P -->|"Feedback State @ 100 Hz"| GNC["4-Phase Autonomous GNC\n(BRAKING -> HAZARD -> DIVERT -> TERMINAL)"]
    S -->|"Image + Slant Range + Pose"| W["Web Worker Vision Pipeline\n(Shadow/Sobel -> Slope -> EDT -> Scoring)"]
    W -->|"Safe Coordinates (safeX, safeZ)\n+ 128x128 G/Y/R Costmap"| HYS["3-Frame Hysteresis & Lock\n(Locked < 45 m AGL)"]
    HYS -->|"Retarget Decision"| GNC
    GNC -->|"Throttle + Desired Attitude"| P
    P -->|"Transient Store @ 10 Hz"| UI["Mission Control HUD & 3D Scene\n(6 Sparklines · Costmap · Faults)"]
```

### Thermal & Performance Safeguards
- **Bounded WebGL Pixel Ratio:** `dpr = Math.min(window.devicePixelRatio, 1.5)`
- **Eco Mode Render Loop:** On-demand Three.js frame invalidation throttling between `30 FPS` (Eco) and `60 FPS` (Perf)
- **Rate-Decoupled Pipeline:** `100 Hz` RK4 dynamics, `5 Hz` offscreen `128×128` `WebGLRenderTarget` capture, `5 Hz` Web Worker CV inference, `10 Hz` Zustand telemetry flush
- **GPU Instancing:** Lunar surface boulders rendered via a single `InstancedMesh` with 12° low-angle South Pole directional lighting

---

## Governing 6-DOF Equations of Motion & Spacecraft Specs

All translational, rotational, actuator, and mass-depletion states are integrated in `src/sim/physics.ts` with a fixed-step **4th-order Runge-Kutta (RK4)** solver (`Δt = 0.01 s`, `Y` vertical up, `g_lunar = 1.62 m/s²`, `g_0 = 9.80665 m/s²`).

### Equations of Motion

- **Translational Dynamics:**

$$\dot{\mathbf{r}} = \mathbf{v}, \qquad \dot{\mathbf{v}} = \frac{1}{m(t)} \, \mathbf{q} \otimes \mathbf{F}_{\text{body}}(\delta_x, \delta_z, T) \otimes \mathbf{q}^* - \begin{bmatrix} 0 \\ g_{\text{lunar}} \\ 0 \end{bmatrix}$$

- **Thrust Vector Control (TVC) Body Force & Torque (nozzle moment arm $L = 1.35\text{ m}$):**

$$\mathbf{F}_{\text{body}} = T \begin{bmatrix} -\sin(\delta_z) \\ \sqrt{1 - \sin^2(\delta_z) - \sin^2(\delta_x)} \\ \sin(\delta_x) \end{bmatrix}, \qquad \boldsymbol{\tau}_{\text{TVC}} = \begin{bmatrix} -L F_z \\ \tau_{\text{RCS}, y} \\ L F_x \end{bmatrix}$$

- **Quaternion Kinematics & Rigid-Body Euler Dynamics:**

$$\dot{\mathbf{q}} = \frac{1}{2} \, \mathbf{q} \otimes \begin{bmatrix} \boldsymbol{\omega} \\ 0 \end{bmatrix}, \qquad \mathbf{I}\dot{\boldsymbol{\omega}} = \boldsymbol{\tau} - \boldsymbol{\omega} \times (\mathbf{I}\boldsymbol{\omega})$$

- **Variable-Mass Propellant Depletion & Gimbal Actuator Slew:**

$$\dot{m} = -\frac{T}{I_{\text{sp}} \, g_0}, \qquad \dot{\delta}_i = \operatorname{clamp}\!\left(\frac{\delta_{i,\text{cmd}} - \delta_i}{\tau_{\text{servo}}}, \; -\dot{\delta}_{\max}, \; \dot{\delta}_{\max}\right)$$

### Spacecraft & GNC Parameters

| Parameter | Value | Parameter | Value |
| --- | --- | --- | --- |
| Dry Mass ($m_{\text{dry}}$) | `1500 kg` | Initial Propellant | `300 kg` |
| Specific Impulse ($I_{\text{sp}}$) | `310 s` | Peak Engine Thrust ($T_{\max}$) | `9000 N` |
| Throttle Envelope | `20% – 100%` (cutoff on landing/abort) | Landing Leg Span | `4.2 m` |
| Inertia Tensor ($\mathbf{I}$) | `diag(1100, 900, 1100) kg·m²` | Max Tilt Command | `35°` |
| Gimbal Limits / Slew Rate | `±12°` / `25°/s` ($\tau = 0.04\text{ s}$) | RCS Max Torque | `180 N·m` |
| Phase 1: `BRAKING` | `600 m → 250 m` (bleed `-45 m/s` vx) | Phase 2: `HAZARD_DETECTION` | `250 m → 70 m` (tilt `< 16.5°` / `< 20°`) |
| Phase 3: `DIVERT_APPROACH` | `< 70 m` (target lock below `45 m`) | Phase 4: `TERMINAL_DESCENT` | `< 30 m` (`vy = -1.2 m/s`, tilt `< 1.4°`) |

---

## Computer Vision Hazard Detection Pipeline (TRN / HDA)

Implemented in pure TypeScript + TypedArrays inside `src/vision/hazardPipeline.ts` and executed off the UI thread in `src/workers/visionWorker.ts` at `5 Hz`:

1. **Optical Shadow & Boulder Segmentation:** Computes an integral image over the `128×128` nadir luminance frame to detect dark cast lunar shadows relative to a `15×15` local neighborhood, paired with a `3×3` Sobel gradient detector for bright sunlit boulder rims.
2. **LiDAR Slope, Roughness & Adaptive Noise Filtering:** Reprojects slanted `60° FOV` LiDAR ranges into 3D world coordinates, applies separable `[1, 2, 1]/4` smoothing (with automatic dual-pass smoothing and wider tangent baseline when `68th`-percentile residual estimates elevated sensor noise), and computes surface normals (`> 10°` hazard, `> 6.5°` marginal) plus `3×3` RMS height roughness.
3. **Physical Safety Footprint Erosion:** Runs an exact 2-pass $O(W \cdot H)$ 2D Euclidean Distance Transform (Felzenszwalb–Huttenlocher) and rejects pixels closer than $\text{legSpan}/2 + 2.5\text{ m} = 4.6\text{ m}$ (scaled to live meters-per-pixel and FOV margin).
4. **Multi-Criteria Safe-Site Scoring & Temporal Confirmation:** Ranks candidate pixels using weighted hazard clearance (`0.38`), flatness/smoothness (`0.30`), divert fuel cost (`0.22`), and $\Delta v$/altitude reachability (`0.10`). Targets commit only after **3 consecutive consistent cluster detections** and lock permanently below `45 m` AGL before plume dust obscures surface imagery.

---

## Verification & Monte Carlo Results

Headless physics, terrain, CV pipeline, and off-nominal fault tolerance are verified with Vitest (`src/sim/*.test.ts`, `src/vision/hazardPipeline.test.ts`), alongside an in-browser 50-mission Monte Carlo Web Worker runner (`src/workers/monteCarloWorker.ts`).

| Verification Check | Observed Result | Acceptance Criterion |
| --- | --- | --- |
| Full Unit & Closed-Loop Test Suite | `17 / 17` tests passing (`4` suites) | All assertions pass |
| 50-Mission Monte Carlo Success Rate | **`100.0%` (`50 / 50` safe landings)** | `>= 90%` |
| Monte Carlo Worker Execution Time | **`1.37 s` (`1369 ms`)** | `< 3000 ms` |
| Mean Propellant Remaining | **`127.0 kg`** (of `300 kg`) | `> 80 kg` |
| P95 Touchdown Vertical Speed (`\|Vy\|`) | **`1.20 m/s`** | `<= 2.0 m/s` |
| P95 Touchdown Attitude Tilt | **`0.00°`** | `<= 5.0°` |
| Mean Target Dispersion | **`0.00 m`** | `<= 3.0 m` |
| Off-Nominal Fault Tolerance | Verified in closed-loop tests & live UI | Surprise boulder re-divert, `20%` thrust loss, `4.5×` sensor noise |

### Feature Highlights
- **5 Camera Presets:** Chase Cam, Orbital Overview, Full Moon (4K NASA/LRO lunar albedo + tangent-space normal maps on `SphereGeometry(R, 96, 64)` with `MeshStandardMaterial`, 6-face starfield cubemap skybox, and `1024×512` low-res mobile fallback), Landing Pad Cam, Lander Onboard Cam
- **Lunar Phase & Solar Modes:** Orbiting Sun phase lighting (`0°–360°` phase control + subtle ambient dark-side earthshine in Full Moon mode) plus `12° South Pole` ↔ `Full Moon Sun` surface lighting toggle
- **Terrain & DEM Support:** Deterministic South Pole hazard terrain (`800m × 800m` physics landing zone seamlessly extending out to a `6,000m` planetary horizon) plus custom grayscale PNG DEM import (e.g., NASA LRO LOLA tiles)
- **Autonomy Toggle:** Compare closed-loop `TRN Enabled` safe divert vs. `Autonomy OFF (Blind Landing)` impact into `(0, 0)` boulders
- **Fault Injection Panel:** Mid-flight `Spawn Surprise Boulder at Target`, `20% Engine Thrust Loss`, and `High Sensor Noise (4.5× σ)` stress tests

---

## Local Development & Verification

```bash
# Install dependencies
npm install

# Run full Vitest suite (physics, terrain, vision pipeline, Monte Carlo & faults)
npm test

# Start development server with HMR
npm run dev

# Type-check & create production bundle
npm run build

# Preview production build locally
npm run preview
```

---

## Deployment on Vercel

This repository includes `vercel.json` preconfigured for Vite static SPA routing.

```bash
# Using Vercel CLI (from repository root)
npx vercel --prod
```

Or connect `https://github.com/Saish-patil03/lunar-tan-lander` in the [Vercel Dashboard](https://vercel.com/new) with framework **Vite**, build command `npm run build`, and output directory `dist`.
