# Installation Guide — Wildan Face Attendance

## System Requirements
- **OS**: Windows 10 or Windows 11, **64-bit (x64)**.
- **CPU**: Dual-core x64 processor or better (no GPU required; CPU inference averages ~18 ms/frame).
- **RAM**: 4 GB minimum (8 GB recommended).
- **Disk**: 600 MB free space for application & local models + space for encrypted backups.
- **Hardware**: USB or integrated webcam (640×480 minimum; 720p recommended).
- **Network**: None required after installation.

## Installing
1. Run `WildanFaceAttendance-Setup.exe` (Administrator elevation will be requested to install per-machine and configure `ProgramData` ACLs).
   - *Note*: The v1.0.0 installer is unsigned. If Windows SmartScreen warns about an unknown publisher, click **More info > Run anyway** after verifying the file source.
2. Select the installation folder (default: `C:\Program Files\Wildan Face Attendance\`).
3. Complete installation. Desktop and Start Menu shortcuts are created automatically.
4. Launch **Wildan Face Attendance** and complete the first-run **Administrator Setup Wizard** (no default password exists).

## Windows Camera Permission Setup
If the application shows a camera permission error:
1. Open **Windows Settings > Privacy & security > Camera**.
2. Turn ON **Camera access**.
3. Turn ON **Let desktop apps access your camera**.
4. Ensure no other app (Zoom, Teams, Camera app) is holding the webcam, then click **Coba Sambungkan Ulang Kamera**.

## Upgrades & Uninstallation
- **Upgrading**: Running a newer `WildanFaceAttendance-Setup.exe` replaces application binaries while **preserving** `C:\ProgramData\WildanFaceAttendance\`.
- **Uninstalling**: During uninstall, you will be prompted whether to delete `C:\ProgramData\WildanFaceAttendance\`. The default button is **No**, preserving employee records and encrypted biometric templates.

## Backup & Recovery
- Backups are stored as encrypted `.wfabak` files under **Pengaturan > Penyimpanan & Backup**.
- When moving to a new Windows PC, create backups with a **custom backup password** (`WFABKP02`) because DPAPI-sealed keys are bound to the original Windows installation.
