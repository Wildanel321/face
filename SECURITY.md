# Security Architecture — Wildan Face Attendance

## Authentication & Authorization
- **No default password**: First launch enforces the Administrator Setup Wizard.
- **Argon2id Password Hashing**: Implemented via `hash-wasm` (64 MiB memory, 3 iterations, parallelism 1, random 16-byte salt, constant-time `timingSafeEqual` verification).
- **Brute-force protection**: 5 consecutive failed logins trigger a 60-second lockout.
- **Session management**: Cryptographic 256-bit in-memory session token with configurable expiration timeout (default 30 min) and automatic activity renewal.
- **IPC authorization**: Every privileged IPC handler calls `auth.requireAdmin()`. Public endpoints are strictly limited to auth setup/login/logout, non-sensitive kiosk config, and attendance kiosk submission.

## Encryption at Rest
- **Database**: SQLCipher v4 AES-256 page encryption via `better-sqlite3-multiple-ciphers`. Verified zero plaintext leakage in automated integration tests.
- **Biometric Templates**: Additional AES-256-GCM envelope encryption per embedding (`[version=1][12B IV][16B Auth Tag][ciphertext]`). Tampering fails authentication.
- **Key Protection**: Random 256-bit keys (`dbKey`, `bioKey`, `backupKey`) generated on first run and sealed using **Windows DPAPI** (`electron.safeStorage`). Keys are zeroized in memory (`fill(0)`) on shutdown.

## Electron Hardening
- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`, `allowRunningInsecureContent: false`
- Strict `Content-Security-Policy` blocking remote scripts, frames, objects, and outbound network requests (`connect-src 'self'`).
- Navigation lockdown (`will-navigate`) and popup denial (`setWindowOpenHandler`).
- Camera permission handler grants only local `media` permission requests.
- Zod strict input validation on every IPC channel.
- Native file save/open dialogs owned by Main process — renderer cannot read or write arbitrary filesystem paths.
- CSV export neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`).

## Logging Hygiene
- Structured JSON logs (`C:\ProgramData\WildanFaceAttendance\logs\app.log`) with 5 MB rotation.
- Automatic redaction of sensitive keys (`password`, `passwordHash`, `embedding`, `encryptedEmbedding`, `dbKey`, `masterKey`, `token`, `pin`, `secret`, `photoDataUrl`) and long numeric vectors.

## Known Security Limitations
- **Unsigned Installer**: `WildanFaceAttendance-Setup.exe` is built without an Authenticode EV code-signing certificate; Windows SmartScreen may display an "Unknown publisher" warning until signed.
- **Liveness Scope**: Passive heuristics + active head-turn challenge reduce casual photo spoofing but are **not** spoof-proof against high-resolution replay attacks or deepfake/recorded videos.
- **DPAPI User Scope**: Windows DPAPI ties sealed keys to the Windows user/machine context. Always use a **custom backup password** (`WFABKP02`) for off-machine disaster recovery backups.
