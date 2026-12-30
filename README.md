# Wildan Face Attendance (v1.0.0 — Tauri 2 Low-Spec Final Architecture)

An offline-first, standalone Windows x64 employee attendance desktop application built with **Tauri 2 + Rust + React + TypeScript + Vite**, engineered specifically for low-spec hardware (**Intel Celeron N3050, 2 cores, 2 GB RAM, no dedicated GPU**).

No Node.js runtime, no Python runtime, no Docker, no cloud services, and no mandatory internet connection after installation.

## Installer Deliverable
- **`release/WildanFaceAttendance-Setup.exe`** (**44.42 MB** NSIS x64 installer)
  - SHA-256: `66367C5A55721F4A0AAEB2F2DB0B520C1D3F952773D21831EACC5B41442CB439`
  - Native executable size: **5.58 MB** (`wildan-face-attendance.exe`)
  - Includes bundled ONNX Runtime CPU (`onnxruntime.dll`), YuNet FP32 (MIT, 0.22 MB), and SFace FP32 (Apache-2.0, 36.90 MB).

## Architecture Highlights
- **Desktop & Backend**: Tauri 2.13.1 + Rust (`rustc 1.99.1`, `x86_64-pc-windows-gnu`) using Windows native WebView2.
- **Database**: Embedded SQLite (`rusqlite` bundled, `cache_size = -4000` / 4 MB cap, WAL, foreign keys, migrations, unique constraints).
- **Security**:
  - **Windows DPAPI** (`CryptProtectData` / `CryptUnprotectData` via `windows-sys`) sealing random 256-bit keys.
  - **AES-256-GCM** envelope encryption for biometric face templates and `.wfabak` backups (DPAPI or custom `scrypt` password).
  - **Argon2id** administrator password hashing (32 MiB, t=2, p=1 tuned for 2-core Celeron N3050).
  - First-run Setup Wizard (no default password), brute-force lockout, session expiry, and audit logs.
- **Low-Spec Computer Vision**:
  - Lazy-loaded ONNX Runtime CPU (`ort 2.0.0-rc.15`, `load-dynamic`, `intra_threads=1`, `inter_threads=1`).
  - **Single-flight** inference guard (never runs overlapping inferences).
  - Pre-allocated reusable float buffers (zero per-frame tensor allocation spikes).
  - Explicit `vision_unload_models()` when leaving the camera screen to reclaim RAM.
  - `640×480` preview (10–15 FPS cap), **`320×240` AI processing frame**, **`700 ms` default interval** (configurable 500–2500 ms), max 1 face at a time.
- **All Functional Modules Included**: Dashboard (animations disabled), Face Attendance & Standalone Kiosk (plus UU PDP non-biometric NIP fallback), Employees & Face Enrollment, Attendance History & Audited Corrections, Work Schedules & Holidays, Leave Management, Reports & Export (`.xlsx` via `rust_xlsxwriter`, `.csv`, pure-Rust `.pdf`), Settings, Backup/Restore, Audit Logs, and About/Licenses.

## Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [DATABASE.md](DATABASE.md)
- [SECURITY.md](SECURITY.md)
- [PRIVACY.md](PRIVACY.md)
- [INSTALLATION.md](INSTALLATION.md)
- [BUILD.md](BUILD.md)
- [TESTING.md](TESTING.md)
- [CHANGELOG.md](CHANGELOG.md)
