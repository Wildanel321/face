# Testing & Benchmarks — Wildan Face Attendance (Tauri 2 Low-Spec)

## Automated Test Results

### 1. Rust Core, Security, Export & Vision Suite (`cargo test --release`)
- **3/3 PASSED in 0.53s** (`src-tauri/tests/core_tests.rs`):
  - `dpapi_aes_gcm_and_argon2id_round_trip`: Native Windows DPAPI key sealing/reload, AES-256-GCM biometric template encryption + tamper rejection, DPAPI & custom-password backup encryption, Argon2id hashing/verification.
  - `full_sqlite_attendance_report_backup_and_restore_flow`: All 11 core tables + `schema_migrations`, SQL injection defense, unique NIP constraint, encrypted template storage, transactional check-in/late/cooldown/check-out/off-day, Dashboard aggregation, CSV (UTF-8 BOM + formula injection guard), Excel (`.xlsx`), pure-Rust PDF 1.4 export, encrypted `VACUUM INTO` + AES-256-GCM backup validation.
  - `onnx_runtime_lazy_load_inference_and_matching_benchmark`: Verifies lazy loading, dynamic `onnxruntime.dll` loading, YuNet + SFace inference, L2 unit norm, negative noise rejection (`NO_FACE`), template matching across 1/10/50/100 employees, and `unload()` RAM reclamation.

### 2. Frontend Unit Tests (`npm run test:unit`)
- **16/16 PASSED** (Vitest: attendance calculation, Zod schemas, Umeyama alignment, bilinear warp, quality evaluation, crypto helpers).

## Measured Benchmarks (DEV Machine — NOT Celeron N3050)
> **IMPORTANT**: The numbers below were measured on the **development machine (Intel Core i5-12400F, 6 cores, 15.86 GB RAM)**. They are **NOT** Intel Celeron N3050 / 2 GB RAM measurements.

### Candidate ONNX Model Comparison (`CPU, intra_threads=1, inter_threads=1`, dev i5-12400F)
| Candidate | Disk Size | Load Time | Avg Inference Latency | Selection |
|---|---|---|---|---|
| **YuNet FP32 (`face_detection_yunet_2023mar.onnx`, MIT)** | **0.22 MB** | 70 ms | **10.2 ms** | **Selected** |
| YuNet INT8 (`face_detection_yunet_2023mar_int8.onnx`, MIT) | 0.10 MB | 15 ms | 94.8 ms | Rejected (9.3× slower without AVX-512 VNNI) |
| **SFace FP32 (`face_recognition_sface_2021dec.onnx`, Apache-2.0)** | 36.90 MB | 43 ms | **19.9 ms** | **Selected** |
| SFace INT8 (`face_recognition_sface_2021dec_int8.onnx`, Apache-2.0) | 9.44 MB | 29 ms | 166.8 ms | Rejected (8.4× slower without AVX-512 VNNI) |

*Rationale*: Intel Celeron N3050 (Braswell) lacks AVX/AVX2/VNNI instructions, so unaccelerated INT8 QDQ software kernels are dramatically slower than FP32 on x86 CPUs without VNNI.

### Tauri 2 Release Build Measurements (`opt-level="s", lto=true`, dev i5-12400F)
- **Installer size (`release/WildanFaceAttendance-Setup.exe`)**: **44.42 MB** (down from 222.9 MB Electron).
- **Native executable (`wildan-face-attendance.exe`)**: **5.58 MB**.
- **Packaged App Idle RAM (Windows Working Set)**:
  - Rust backend main process: **31.25 MB**
  - WebView2 child (`msedgewebview2.exe`): **107.16 MB**
  - **Total idle**: **138.41 MB** (meets `< 200 MB` target on dev machine).
- **Rust Vision Engine (standalone release test binary)**:
  - Idle RAM (lazy-unloaded): **5.9 MB**
  - Loaded RAM (ORT DLL + YuNet + SFace + pre-allocated buffers): **126.0 MB**
  - Model lazy-load time: **298 ms**
  - YuNet (`320×240` → `640×640`, 1 thread): **13.9 ms**
  - SFace (`112×112` aligned, 1 thread): **18.5 ms**
  - Cosine matching (`128-d` L2-normalized):
    - `N = 1`: **0.07 µs/match**
    - `N = 10`: **0.71 µs/match**
    - `N = 50`: **3.51 µs/match**
    - `N = 100`: **7.17 µs/match**

## Pending Hardware Validation (Target Intel Celeron N3050 / 2 GB RAM)
The following MUST be measured on an actual **Intel Celeron N3050 / 2 GB RAM** Windows machine with a physical webcam before enterprise rollout:
- Idle RAM, camera-active RAM, and recognition-active RAM (with 1, 10, 50, 100 enrolled employees).
- CPU utilization, model loading time, and single-frame inference latency on Celeron N3050 (SSE4.2 only).
- Long-running stability (multi-hour shift operation) and memory leak verification.
- Real-subject **FAR/FRR** calibration, webcam disconnect/permission recovery, and spoofing checks (printed photo, phone screen, recorded video).
- Clean-machine Windows 10/11 NSIS install, upgrade data preservation, and uninstall retention prompt.
