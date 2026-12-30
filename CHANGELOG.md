# Changelog

## [1.0.0] — 2026-12-29 (Tauri 2 Low-Spec Final Architecture)
### Changed (Hardware Pivot: Intel Celeron N3050 / 2 GB RAM)
- Migrated desktop runtime from Electron to **Tauri 2 + Rust (`x86_64-pc-windows-gnu`)** using native WebView2, cutting installer size from **222.9 MB → 44.42 MB** (5× smaller) and native executable to **5.58 MB** with zero Node.js/Python runtime shipped.
- Implemented native **Windows DPAPI** (`CryptProtectData`/`CryptUnprotectData` via `windows-sys`) and **AES-256-GCM** envelope encryption in Rust with `zeroize` key wiping on drop.
- Implemented **Argon2id** tuned for 2-core Celeron N3050 (`32 MiB, t=2, p=1`), `rusqlite` bundled SQLite capped at `cache_size = -4000` (~4 MB page cache), pure-Rust PDF 1.4 table generator, and `rust_xlsxwriter` Excel export.
- Implemented **lazy-loaded, single-flight** `ort 2.0.0-rc.15` (`load-dynamic`) ONNX Runtime CPU engine (`intra_threads=1, inter_threads=1`) with reusable pre-allocated buffers and explicit `vision_unload_models()` RAM reclamation when leaving the camera screen.
- Benchmarked FP32 vs INT8 candidate models at 1 CPU thread and kept **YuNet FP32 (0.22 MB)** and **SFace FP32 (36.90 MB)** after measuring INT8 to be 8.4–9.3× slower on x86 CPUs lacking AVX-512 VNNI.
- Optimized React UI for low-spec PCs: disabled Recharts animations, removed `backdrop-blur`, `animate-ping`, and `animate-scanline`, capped webcam preview at 10–15 FPS (`640×480`), AI frames at `320×240`, default recognition interval `700 ms`.
- Added custom Tauri NSIS hooks (`src-tauri/installer-hooks.nsh`) creating `C:\ProgramData\WildanFaceAttendance\` with standard-user Modify ACLs, preserving data on upgrades, and prompting explicitly on uninstall (default: No).
