# Architecture — Wildan Face Attendance

## Process Model (Electron Security Architecture)
- **Main Process** (`electron/main/`)
  - Owns application lifecycle, single-instance lock, Content Security Policy, window creation, SQLCipher database access, Windows DPAPI (`safeStorage`) key management, backup/restore, exports, and strict allow-listed IPC handlers.
- **Vision Worker Thread** (`electron/main/vision/worker.ts`)
  - Dedicated Node `worker_threads` worker hosting `onnxruntime-node` inference sessions for YuNet and SFace.
  - Prevents blocking Electron's main thread or React's UI thread during live webcam processing.
  - Keeps decrypted active embeddings solely in worker memory; cleared on dispose/revocation.
- **Preload Bridge** (`electron/preload/index.ts`)
  - Runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
  - Exposes strictly typed methods under `window.wfaAPI`; NO generic `ipcRenderer.invoke` or Node.js modules are exposed.
- **Renderer Process** (`src/`)
  - React 18 + TypeScript + Vite + Tailwind CSS + React Router (HashRouter) + Zustand + Recharts + Lucide icons.
  - Manages webcam capture via `MediaDevices.getUserMedia`, draws bounding box/landmark overlays on `<canvas>`, sends raw RGBA buffers to main process for local inference, and stops camera streams automatically on unmount/window close.

## Computer Vision Pipeline
1. Capture webcam frame to RGBA `Uint8Array` (max 640px wide).
2. **YuNet Detection** (`640×640` letterbox BGR float32 NCHW, strides `{8, 16, 32}`, `sqrt(cls * obj)` score, NMS `IoU=0.3`).
3. Reject `NO_FACE`, `MULTIPLE_FACES`, `FACE_TOO_SMALL`, clipped boxes, dark/overexposed ROI, and low Laplacian blur score.
4. **Liveness Verification**: Passive cues (RGB chroma variance, high-frequency gradient energy, inter-frame micro-motion) and optional active head-turn challenge (`TURN_LEFT` / `TURN_RIGHT` via 5-point landmark yaw ratio).
5. **5-Point Similarity Alignment (Umeyama)**: Bilinear inverse warp to `112×112` BGR NCHW using standard ArcFace/SFace reference landmarks.
6. **SFace Embedding**: 128-dimensional float32 vector, L2-normalized.
7. **Matching**: Cosine similarity (dot product) against active employee templates, configurable threshold (default `0.363`, official OpenCV Zoo SFace threshold), audited on change.
8. **Attendance Transaction**: SQLite `IMMEDIATE` transaction validates active status, holiday calendar, approved leave, working days, allowed window, cooldown, and unique `(employee_id, work_date)` constraint.

## Directory Layout
```text
electron/
  main/
    crypto/       # KeyManager (DPAPI + AES-256-GCM), Argon2id password hashing
    db/           # EncryptedDatabase (SQLCipher v4), migrations, repositories
    ipc/          # Zod schemas and guarded IPC handlers
    services/     # Auth, Attendance, Dashboard, Backup, Export
    vision/       # math, yunet, sface, liveness, engine, worker, workerClient
    paths.ts      # ProgramData layout & fallback handling
    logger.ts     # Structured JSON logger with secret/biometric redaction
    index.ts      # Main process bootstrap & CSP/permission lockdown
  preload/        # Strictly typed contextBridge API
  shared/         # Shared TypeScript DTOs and ID/EN labels & notices
resources/models/ # Bundled YuNet & SFace ONNX weights, licenses, SHA-256 manifest
src/              # React enterprise UI (8 modules + Setup Wizard + Login + Kiosk)
build/            # Generated icon.ico/icon.png and custom NSIS hooks
tests/            # Unit (Vitest), Integration/Security (Electron ABI), Model Eval
```
