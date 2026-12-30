# Privacy & Data Protection — Wildan Face Attendance

Designed with Indonesia's Personal Data Protection Law (**UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi / UU PDP**) in mind. Biometric facial data is classified as **Data Pribadi Spesifik** (specific personal data).

## Data Minimization & Local Processing
- All face detection, alignment, liveness verification, and embedding comparison run **100% locally** on the installed Windows PC.
- **Zero network upload**: No images, video frames, embeddings, or attendance records are transmitted externally.
- **No permanent raw enrollment photos**: Enrollment extracts 3 aligned 128-d mathematical templates in memory, encrypts them with AES-256-GCM, and discards raw capture frames immediately.

## Consent, Revocation & Alternatives
- The Face Enrollment workflow blocks camera activation until the administrator confirms the employee's informed consent (`consent_granted_at` timestamp persisted).
- Administrators can **replace** or **revoke** biometric templates at any time (hard `DELETE` from `face_templates` + audit log entry + immediate in-memory worker cache refresh).
- **Non-Biometric Alternative**: A configurable NIP/Employee Code check-in option is available directly on the Attendance Kiosk screen for employees who decline or cannot use facial recognition.

## Retention & Deletion
- Configurable `biometricRetentionDays` (default 365 days) with a manual retention cleanup control under **Pengaturan > Keamanan**.
- Deleting an employee cascades deletion of associated biometric templates and attendance records after explicit confirmation and writes an audit record.
- Uninstalling the application **preserves** `C:\ProgramData\WildanFaceAttendance\` by default and prompts explicitly before deleting any employee data.

## AI Model Licensing & Provenance
1. **YuNet Face Detector (`face_detection_yunet_2023mar.onnx`)**
   - Source: `opencv/opencv_zoo`
   - License: **MIT License** (`resources/models/LICENSE-YUNET.txt`), Copyright © 2020 Shiqi Yu.
   - SHA-256: `8F2383E4DD3CFBB4553EA8718107FC0423210DC964F9F4280604804ED2552FA4`
2. **SFace Face Recognizer (`face_recognition_sface_2021dec.onnx`)**
   - Source: `opencv/opencv_zoo`
   - License: **Apache License 2.0** (`resources/models/LICENSE-SFACE.txt`).
   - SHA-256: `0BA9FBFA01B5270C96627C4EF784DA859931E02F04419C829E83484087C34E79`
   - **Provenance Note**: While model weights in `opencv_zoo` are distributed under Apache-2.0, enterprises operating in regulated commercial contexts should independently review upstream academic training dataset provenance (e.g., CASIA-WebFace / MS1MV2) with legal counsel.
