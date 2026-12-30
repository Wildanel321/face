# Build Guide — Wildan Face Attendance (Tauri 2 Low-Spec)

## Prerequisites
- Windows 10/11 x64
- Rust toolchain (`stable-x86_64-pc-windows-gnu` tested on `rustc 1.99.1`) + MinGW64 GCC (`16.2.0` UCRT)
  - Note: No Visual Studio MSVC Build Tools or Python runtime required!
- Node.js 20+ (only for building the Vite React frontend; **not** shipped in the installer)
- WebView2 Runtime (preinstalled on Windows 11 and modern Windows 10)

## Bundled Native Resources
Ensure these files are present in `src-tauri/resources/` before building:
- `src-tauri/resources/runtime/onnxruntime.dll` (official Microsoft ONNX Runtime x64 DLL, loaded dynamically via `ort::init_from`)
- `src-tauri/resources/models/face_detection_yunet_2023mar.onnx` (MIT)
- `src-tauri/resources/models/face_recognition_sface_2021dec.onnx` (Apache-2.0)
- `src-tauri/resources/models/LICENSE-YUNET.txt`
- `src-tauri/resources/models/LICENSE-SFACE.txt`
- `src-tauri/resources/models/MODEL_MANIFEST.json`

## Build & Test Commands
```powershell
# Typecheck and build React frontend
npm run typecheck
npm run build:renderer

# Run Rust integration, DPAPI, SQLite, export, and ONNX CPU tests (release profile)
cargo test --release --manifest-path src-tauri/Cargo.toml -- --nocapture

# Build optimized standalone Tauri 2 Windows NSIS installer
npx tauri build --bundles nsis

# Stage required installer path
Copy-Item "src-tauri\target\release\bundle\nsis\Wildan Face Attendance_1.0.0_x64-setup.exe" "release\WildanFaceAttendance-Setup.exe" -Force
```

## Notes
- `src-tauri/Cargo.toml` sets `crate-type = ["rlib"]` to avoid MinGW PE/COFF `cdylib` export ordinal limits.
- Release profile uses `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, and `strip = true` for minimal binary size (**5.58 MB**) and low RAM usage.
