use crate::crypto::KeyManager;
use crate::db::Database;
use crate::paths::{self, AppPaths};
use crate::services;
use crate::types::*;
use crate::vision::{self, CachedTemplate, QualityThresholds, VisionEngine, SFACE_MODEL_VERSION};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use parking_lot::Mutex;
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::State;

pub struct SessionState {
    pub admin_id: i64,
    pub username: String,
    pub expires_at: Instant,
}

pub struct AuthGuard {
    pub session: Option<SessionState>,
    pub failed_attempts: u32,
    pub locked_until: Option<Instant>,
}

pub struct AppState {
    pub paths: AppPaths,
    pub keys: Arc<KeyManager>,
    pub db: Mutex<Database>,
    pub auth: Mutex<AuthGuard>,
    pub vision: Mutex<VisionEngine>,
    /// Single-flight guard: guarantees at most ONE ONNX inference executes concurrently
    pub inference_busy: AtomicBool,
}

impl AppState {
    pub fn new(paths: AppPaths) -> Result<Self, String> {
        crate::logger::init(paths.logs_dir.clone());
        let keys = Arc::new(KeyManager::load_or_create(&paths.config_dir)?);
        let db = Database::open(&paths.database_path)?;
        let vision = VisionEngine::new(paths.models_dir.clone(), paths.runtime_dir.clone());
        let state = Self {
            paths,
            keys,
            db: Mutex::new(db),
            auth: Mutex::new(AuthGuard {
                session: None,
                failed_attempts: 0,
                locked_until: None,
            }),
            vision: Mutex::new(vision),
            inference_busy: AtomicBool::new(false),
        };
        state.refresh_template_cache();
        Ok(state)
    }

    pub fn refresh_template_cache(&self) {
        let blobs = self
            .db
            .lock()
            .list_active_face_template_blobs()
            .unwrap_or_default();
        let mut cached = Vec::with_capacity(blobs.len());
        for (emp_id, code, name, dept, pos, blob) in blobs {
            if let Ok(emb) = self.keys.decrypt_embedding(&blob) {
                cached.push(CachedTemplate {
                    employee_id: emp_id,
                    employee_code: code,
                    full_name: name,
                    department: dept,
                    position: pos,
                    embedding: emb,
                });
            }
        }
        self.vision.lock().set_templates(cached);
    }

    pub fn default_backup_dir(&self) -> String {
        self.paths.backups_dir.to_string_lossy().to_string()
    }

    pub fn current_settings(&self) -> AppSettings {
        self.db.lock().get_settings(&self.default_backup_dir())
    }

    pub fn build_auth_state(&self) -> AuthState {
        let mut auth = self.auth.lock();
        if let Some(ref s) = auth.session {
            if Instant::now() >= s.expires_at {
                let id = s.admin_id;
                auth.session = None;
                drop(auth);
                self.db.lock().log_audit(Some(id), "SESSION_EXPIRED", "admin", None, None, None);
                return self.build_auth_state();
            }
        }
        let db = self.db.lock();
        let needs_setup = db.count_admins() == 0;
        let (admin, expires_at) = if let Some(ref s) = auth.session {
            let info = db.find_admin_by_id(s.admin_id).ok().flatten().map(|(a, _)| a);
            let exp_iso = (chrono::Utc::now()
                + chrono::Duration::seconds(s.expires_at.saturating_duration_since(Instant::now()).as_secs() as i64))
            .to_rfc3339();
            (info, Some(exp_iso))
        } else {
            (None, None)
        };
        AuthState {
            needs_setup,
            authenticated: admin.is_some(),
            admin,
            session_expires_at: expires_at,
            dpapi_available: self.keys.dpapi_available,
            encryption_status: "AES256GCM_DPAPI".to_string(),
        }
    }

    pub fn require_admin(&self) -> Result<(i64, String), String> {
        let timeout_min = self.current_settings().session_timeout_minutes.max(5) as u64;
        let mut auth = self.auth.lock();
        if let Some(ref mut s) = auth.session {
            if Instant::now() >= s.expires_at {
                auth.session = None;
                return Err("UNAUTHORIZED: Sesi administrator telah berakhir.".to_string());
            }
            s.expires_at = Instant::now() + Duration::from_secs(timeout_min * 60);
            return Ok((s.admin_id, s.username.clone()));
        }
        Err("UNAUTHORIZED: Silakan login sebagai administrator terlebih dahulu.".to_string())
    }
}

// ==================== AUTH ====================
#[tauri::command]
pub fn auth_get_state(state: State<'_, AppState>) -> AuthState {
    state.build_auth_state()
}

#[tauri::command]
pub fn auth_setup(state: State<'_, AppState>, username: String, password: String) -> Result<AuthState, String> {
    let user = username.trim();
    if user.len() < 3 || user.len() > 40 || !user.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) {
        return Err("Username harus 3-40 karakter (huruf, angka, titik, garis bawah, atau hubung).".to_string());
    }
    if state.db.lock().count_admins() > 0 {
        return Err("Administrator awal sudah dikonfigurasi.".to_string());
    }
    let hash = services::hash_admin_pw(&password)?;
    let admin = state.db.lock().create_admin(user, &hash)?;
    state.db.lock().log_audit(Some(admin.id), "ADMIN_SETUP", "admin", Some(&admin.id.to_string()), None, Some(format!("{{\"username\":\"{}\"}}", admin.username)));
    let timeout = state.current_settings().session_timeout_minutes.max(5) as u64;
    state.auth.lock().session = Some(SessionState {
        admin_id: admin.id,
        username: admin.username,
        expires_at: Instant::now() + Duration::from_secs(timeout * 60),
    });
    Ok(state.build_auth_state())
}

#[tauri::command]
pub fn auth_login(state: State<'_, AppState>, username: String, password: String) -> Result<AuthState, String> {
    {
        let auth = state.auth.lock();
        if let Some(until) = auth.locked_until {
            if Instant::now() < until {
                let sec = until.saturating_duration_since(Instant::now()).as_secs() + 1;
                return Err(format!("Terlalu banyak percobaan gagal. Coba lagi dalam {sec} detik."));
            }
        }
    }
    let found = state.db.lock().find_admin_by_username(&username)?;
    let valid = found
        .as_ref()
        .map(|(_, hash)| services::verify_admin_pw(&password, hash))
        .unwrap_or(false);

    if !valid || found.is_none() {
        let mut auth = state.auth.lock();
        auth.failed_attempts += 1;
        if auth.failed_attempts >= 5 {
            auth.locked_until = Some(Instant::now() + Duration::from_secs(60));
            auth.failed_attempts = 0;
        }
        drop(auth);
        state.db.lock().log_audit(None, "LOGIN_FAILED", "admin", Some(username.trim()), None, None);
        return Err("Username atau kata sandi tidak valid.".to_string());
    }

    let (admin, _) = found.unwrap();
    let timeout = state.current_settings().session_timeout_minutes.max(5) as u64;
    {
        let mut auth = state.auth.lock();
        auth.failed_attempts = 0;
        auth.locked_until = None;
        auth.session = Some(SessionState {
            admin_id: admin.id,
            username: admin.username.clone(),
            expires_at: Instant::now() + Duration::from_secs(timeout * 60),
        });
    }
    state.db.lock().log_audit(Some(admin.id), "LOGIN_SUCCESS", "admin", Some(&admin.id.to_string()), None, None);
    Ok(state.build_auth_state())
}

#[tauri::command]
pub fn auth_logout(state: State<'_, AppState>) -> AuthState {
    if let Some(s) = state.auth.lock().session.take() {
        state.db.lock().log_audit(Some(s.admin_id), "LOGOUT", "admin", Some(&s.admin_id.to_string()), None, None);
    }
    state.build_auth_state()
}

#[tauri::command]
pub fn auth_change_password(state: State<'_, AppState>, current_password: String, new_password: String) -> Result<bool, String> {
    let (admin_id, _) = state.require_admin()?;
    let hash = state
        .db
        .lock()
        .find_admin_by_id(admin_id)?
        .ok_or("Akun administrator tidak ditemukan.")?
        .1;
    if !services::verify_admin_pw(&current_password, &hash) {
        return Err("Kata sandi saat ini tidak sesuai.".to_string());
    }
    let new_hash = services::hash_admin_pw(&new_password)?;
    state.db.lock().update_admin_password(admin_id, &new_hash)?;
    state.db.lock().log_audit(Some(admin_id), "PASSWORD_CHANGED", "admin", Some(&admin_id.to_string()), None, None);
    Ok(true)
}

#[tauri::command]
pub fn auth_touch_session(state: State<'_, AppState>) -> AuthState {
    let _ = state.require_admin();
    state.build_auth_state()
}

// ==================== KIOSK & VISION ====================
#[tauri::command]
pub fn kiosk_get_config(state: State<'_, AppState>) -> serde_json::Value {
    let s = state.current_settings();
    let loaded = state.vision.lock().is_loaded();
    serde_json::json!({
        "appName": s.app_name,
        "language": s.language,
        "dateFormat": s.date_format,
        "timeFormat": s.time_format,
        "theme": s.theme,
        "cameraDeviceId": s.camera_device_id,
        "cameraResolution": s.camera_resolution,
        "cameraMirror": s.camera_mirror,
        "livenessMode": s.liveness_mode,
        "inferenceIntervalMs": s.inference_interval_ms,
        "nonBiometricPinEnabled": s.non_biometric_pin_enabled,
        "modelsLoaded": loaded
    })
}

#[tauri::command]
pub fn vision_get_status(state: State<'_, AppState>) -> serde_json::Value {
    let v = state.vision.lock();
    serde_json::json!({
        "loaded": v.is_loaded(),
        "error": v.last_error,
        "templateCount": v.template_count()
    })
}

#[tauri::command]
pub fn vision_reset_liveness(state: State<'_, AppState>) -> bool {
    state.vision.lock().reset_liveness();
    true
}

#[tauri::command]
pub fn vision_unload_models(state: State<'_, AppState>) -> bool {
    state.vision.lock().unload();
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChallengePayload {
    #[serde(rename = "type")]
    pub challenge_type: String,
    pub completed: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FramePayload {
    pub rgba: Vec<u8>,
    pub width: usize,
    pub height: usize,
    pub challenge: Option<ChallengePayload>,
}

#[tauri::command]
pub fn vision_recognize_and_attend(state: State<'_, AppState>, payload: FramePayload) -> Result<serde_json::Value, String> {
    // Single-flight policy: drop frame gracefully if an inference is already active
    if state.inference_busy.compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed).is_err() {
        return Ok(serde_json::json!({
            "recognition": {
                "state": "IDLE",
                "faceCount": 0,
                "bbox": null,
                "quality": null,
                "liveness": null,
                "matchedEmployee": null,
                "similarity": null,
                "threshold": state.current_settings().recognition_threshold,
                "latencyMs": 0,
                "message": "Menunggu inferensi sebelumnya selesai..."
            },
            "attendance": null
        }));
    }

    let result = (|| -> Result<serde_json::Value, String> {
        let s = state.current_settings();
        if payload.width < 64 || payload.height < 64 || payload.rgba.len() != payload.width * payload.height * 4 {
            return Err("Ukuran buffer gambar kamera tidak valid.".to_string());
        }
        let q = QualityThresholds {
            min_face_width_ratio: s.min_face_width_ratio,
            min_blur_score: s.min_blur_score,
            min_brightness: s.min_brightness,
            max_brightness: s.max_brightness,
        };
        let c_type = payload.challenge.as_ref().map(|c| c.challenge_type.as_str());
        let c_done = payload.challenge.as_ref().and_then(|c| c.completed).unwrap_or(false);

        let rec = state.vision.lock().recognize_frame(
            &payload.rgba,
            payload.width,
            payload.height,
            s.recognition_threshold,
            &s.liveness_mode,
            &q,
            c_type,
            c_done,
        );

        let att = if rec.state == "MATCH_FOUND" {
            if let Some(ref emp) = rec.matched_employee {
                let db = state.db.lock();
                Some(services::record_attendance_now(&db, &s, emp.id, "FACE", rec.similarity)?)
            } else {
                None
            }
        } else {
            None
        };

        Ok(serde_json::json!({ "recognition": rec, "attendance": att }))
    })();

    state.inference_busy.store(false, Ordering::Release);
    result
}

#[tauri::command]
pub fn attendance_manual_code(state: State<'_, AppState>, employee_code: String) -> Result<AttendanceActionResult, String> {
    let s = state.current_settings();
    if !s.non_biometric_pin_enabled {
        return Err("Absensi kode non-biometrik sedang dinonaktifkan oleh administrator.".to_string());
    }
    let db = state.db.lock();
    let Some(emp) = db.get_employee_by_code(&employee_code)? else {
        return Ok(AttendanceActionResult {
            success: false,
            action: "NONE".to_string(),
            code: "UNKNOWN_PERSON".to_string(),
            message: format!("Kode karyawan \"{employee_code}\" tidak ditemukan."),
            employee: None,
            record: None,
            similarity: None,
            time: None,
        });
    };
    let res = services::record_attendance_now(&db, &s, emp.id, "MANUAL_CODE", None)?;
    db.log_audit(None, "NON_BIOMETRIC_ATTENDANCE", "attendance", Some(&emp.id.to_string()), None, Some(format!("{{\"code\":\"{}\"}}", res.code)));
    Ok(res)
}

// ==================== DASHBOARD ====================
#[tauri::command]
pub fn dashboard_get_data(state: State<'_, AppState>) -> Result<DashboardData, String> {
    state.require_admin()?;
    let loaded = state.vision.lock().is_loaded();
    services::build_dashboard(&state.db.lock(), loaded, env!("CARGO_PKG_VERSION"), None)
}

// ==================== EMPLOYEES ====================
#[tauri::command]
pub fn employees_list(state: State<'_, AppState>, filter: Option<EmployeeFilter>) -> Result<Vec<Employee>, String> {
    state.require_admin()?;
    state.db.lock().list_employees(filter.as_ref())
}

#[tauri::command]
pub fn employees_departments(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.require_admin()?;
    state.db.lock().list_departments()
}

#[tauri::command]
pub fn employees_create(state: State<'_, AppState>, data: EmployeeInput) -> Result<Employee, String> {
    let (admin_id, _) = state.require_admin()?;
    let emp = state.db.lock().create_employee(&data)?;
    state.db.lock().log_audit(Some(admin_id), "EMPLOYEE_CREATED", "employee", Some(&emp.id.to_string()), None, Some(serde_json::json!({ "employeeCode": emp.employee_code, "fullName": emp.full_name }).to_string()));
    Ok(emp)
}

#[tauri::command]
pub fn employees_update(state: State<'_, AppState>, id: i64, data: serde_json::Value) -> Result<Employee, String> {
    let (admin_id, _) = state.require_admin()?;
    let updated = state.db.lock().update_employee(id, &data)?;
    state.refresh_template_cache();
    state.db.lock().log_audit(Some(admin_id), "EMPLOYEE_UPDATED", "employee", Some(&id.to_string()), None, Some(data.to_string()));
    Ok(updated)
}

#[tauri::command]
pub fn employees_delete(state: State<'_, AppState>, id: i64) -> Result<bool, String> {
    let (admin_id, _) = state.require_admin()?;
    state.db.lock().delete_employee(id)?;
    state.refresh_template_cache();
    state.db.lock().log_audit(Some(admin_id), "EMPLOYEE_DELETED", "employee", Some(&id.to_string()), None, None);
    Ok(true)
}

// ==================== ENROLLMENT ====================
#[tauri::command]
pub fn enrollment_analyze_frame(state: State<'_, AppState>, payload: FramePayload) -> Result<FrameAnalyzeResult, String> {
    state.require_admin()?;
    if state.inference_busy.compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed).is_err() {
        return Err("Mesin pengenalan sedang sibuk memproses frame sebelumnya.".to_string());
    }
    let s = state.current_settings();
    let q = QualityThresholds {
        min_face_width_ratio: s.min_face_width_ratio,
        min_blur_score: s.min_blur_score,
        min_brightness: s.min_brightness,
        max_brightness: s.max_brightness,
    };
    let res = state.vision.lock().analyze_for_enrollment(&payload.rgba, payload.width, payload.height, &q);
    state.inference_busy.store(false, Ordering::Release);
    Ok(res)
}

#[tauri::command]
pub fn enrollment_check_duplicate(state: State<'_, AppState>, embedding: Vec<f32>, exclude_employee_id: Option<i64>) -> Result<serde_json::Value, String> {
    state.require_admin()?;
    let s = state.current_settings();
    let (emp, sim) = state.vision.lock().match_embedding(&embedding, s.recognition_threshold, exclude_employee_id);
    Ok(serde_json::json!({
        "employee": emp.map(|e| serde_json::json!({
            "employeeId": e.id,
            "employeeCode": e.employee_code,
            "fullName": e.full_name
        })),
        "similarity": sim
    }))
}

#[tauri::command]
pub fn enrollment_save(state: State<'_, AppState>, employee_id: i64, embeddings: Vec<Vec<f32>>, consent_confirmed: bool, force_replace: Option<bool>) -> Result<Employee, String> {
    let (admin_id, _) = state.require_admin()?;
    if !consent_confirmed {
        return Err("Persetujuan terinformasi karyawan wajib dikonfirmasi.".to_string());
    }
    if embeddings.is_empty() {
        return Err("Minimal satu sampel wajah valid diperlukan.".to_string());
    }
    if !force_replace.unwrap_or(false) {
        let s = state.current_settings();
        let dup_thresh = s.recognition_threshold.max(0.45);
        let vision = state.vision.lock();
        for emb in &embeddings {
            let (emp, sim) = vision.match_embedding(emb, dup_thresh, Some(employee_id));
            if let Some(m) = emp {
                return Err(format!("DUPLICATE_FACE: Wajah sangat mirip ({:.1}%) dengan {} ({}).", sim * 100.0, m.full_name, m.employee_code));
            }
        }
    }
    let mut blobs = Vec::with_capacity(embeddings.len());
    for emb in &embeddings {
        blobs.push(state.keys.encrypt_embedding(emb)?);
    }
    state.db.lock().replace_face_templates(employee_id, &blobs, SFACE_MODEL_VERSION)?;
    state.refresh_template_cache();
    let emp = state.db.lock().get_employee_by_id(employee_id)?.ok_or("Karyawan tidak ditemukan.")?;
    state.db.lock().log_audit(Some(admin_id), "BIOMETRIC_ENROLLED", "face_template", Some(&employee_id.to_string()), None, Some(serde_json::json!({ "sampleCount": blobs.len(), "model": SFACE_MODEL_VERSION }).to_string()));
    Ok(emp)
}

#[tauri::command]
pub fn enrollment_revoke(state: State<'_, AppState>, employee_id: i64) -> Result<serde_json::Value, String> {
    let (admin_id, _) = state.require_admin()?;
    let deleted = state.db.lock().revoke_face_templates(employee_id)?;
    state.refresh_template_cache();
    state.db.lock().log_audit(Some(admin_id), "BIOMETRIC_REVOKED", "face_template", Some(&employee_id.to_string()), None, Some(format!("{{\"deleted\":{deleted}}}")));
    Ok(serde_json::json!({ "deleted": deleted }))
}

// ==================== ATTENDANCE HISTORY ====================
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceFilter {
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub employee_id: Option<i64>,
    pub department: Option<String>,
    pub status: Option<String>,
    pub search: Option<String>,
    pub limit: Option<i64>,
}

#[tauri::command]
pub fn attendance_list(state: State<'_, AppState>, filter: Option<AttendanceFilter>) -> Result<Vec<AttendanceRecord>, String> {
    state.require_admin()?;
    let f = filter.unwrap_or_default();
    state.db.lock().list_attendance(
        f.start_date.as_deref(),
        f.end_date.as_deref(),
        f.employee_id,
        f.department.as_deref(),
        f.status.as_deref(),
        f.search.as_deref(),
        f.limit,
    )
}

#[tauri::command]
pub fn attendance_correct(
    state: State<'_, AppState>,
    id: i64,
    check_in: Option<String>,
    check_out: Option<String>,
    status: String,
    late_minutes: i64,
    reason: String,
) -> Result<AttendanceRecord, String> {
    let (admin_id, _) = state.require_admin()?;
    if reason.trim().len() < 5 {
        return Err("Alasan koreksi minimal 5 karakter.".to_string());
    }
    let db = state.db.lock();
    let old = db.get_attendance_by_id(id)?.ok_or("Data absensi tidak ditemukan.")?;
    let updated = db.correct_attendance(id, check_in.as_deref(), check_out.as_deref(), &status, late_minutes, reason.trim())?;
    db.log_audit(
        Some(admin_id),
        "ATTENDANCE_CORRECTION",
        "attendance",
        Some(&id.to_string()),
        Some(serde_json::json!({ "status": old.status, "checkIn": old.check_in, "checkOut": old.check_out }).to_string()),
        Some(serde_json::json!({ "status": updated.status, "checkIn": updated.check_in, "checkOut": updated.check_out, "reason": reason.trim() }).to_string()),
    );
    Ok(updated)
}

// ==================== SCHEDULES & HOLIDAYS ====================
#[tauri::command]
pub fn schedules_list(state: State<'_, AppState>) -> Result<Vec<WorkSchedule>, String> {
    state.require_admin()?;
    state.db.lock().list_schedules()
}

#[tauri::command]
pub fn schedules_create(state: State<'_, AppState>, data: serde_json::Value) -> Result<WorkSchedule, String> {
    let (admin_id, _) = state.require_admin()?;
    let name = data.get("name").and_then(|v| v.as_str()).ok_or("Nama jadwal wajib diisi.")?;
    let start_time = data.get("startTime").and_then(|v| v.as_str()).unwrap_or("08:00");
    let end_time = data.get("endTime").and_then(|v| v.as_str()).unwrap_or("17:00");
    let break_start = data.get("breakStart").and_then(|v| v.as_str());
    let break_end = data.get("breakEnd").and_then(|v| v.as_str());
    let late_tolerance = data.get("lateTolerance").and_then(|v| v.as_i64()).unwrap_or(15);
    let working_days: Vec<i64> = data
        .get("workingDays")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
        .unwrap_or_else(|| vec![1, 2, 3, 4, 5]);
    let is_default = data.get("isDefault").and_then(|v| v.as_bool()).unwrap_or(false);
    let sc = state.db.lock().create_schedule(name, start_time, end_time, break_start, break_end, late_tolerance, &working_days, is_default)?;
    state.db.lock().log_audit(Some(admin_id), "SCHEDULE_CREATED", "work_schedule", Some(&sc.id.to_string()), None, Some(sc.name.clone()));
    Ok(sc)
}

#[tauri::command]
pub fn schedules_delete(state: State<'_, AppState>, id: i64) -> Result<bool, String> {
    let (admin_id, _) = state.require_admin()?;
    state.db.lock().delete_schedule(id)?;
    state.db.lock().log_audit(Some(admin_id), "SCHEDULE_DELETED", "work_schedule", Some(&id.to_string()), None, None);
    Ok(true)
}

#[tauri::command]
pub fn schedules_list_assignments(state: State<'_, AppState>) -> Result<Vec<EmployeeScheduleAssignment>, String> {
    state.require_admin()?;
    state.db.lock().list_schedule_assignments()
}

#[tauri::command]
pub fn schedules_assign(state: State<'_, AppState>, employee_id: i64, schedule_id: i64, effective_from: String, effective_until: Option<String>) -> Result<i64, String> {
    let (admin_id, _) = state.require_admin()?;
    let id = state.db.lock().assign_schedule(employee_id, schedule_id, &effective_from, effective_until.as_deref())?;
    state.db.lock().log_audit(Some(admin_id), "SCHEDULE_ASSIGNED", "employee_schedule", Some(&id.to_string()), None, None);
    Ok(id)
}

#[tauri::command]
pub fn schedules_delete_assignment(state: State<'_, AppState>, id: i64) -> Result<bool, String> {
    state.require_admin()?;
    state.db.lock().delete_schedule_assignment(id)?;
    Ok(true)
}

#[tauri::command]
pub fn holidays_list(state: State<'_, AppState>) -> Result<Vec<Holiday>, String> {
    state.require_admin()?;
    state.db.lock().list_holidays()
}

#[tauri::command]
pub fn holidays_create(state: State<'_, AppState>, holiday_date: String, name: String, description: Option<String>) -> Result<Holiday, String> {
    let (admin_id, _) = state.require_admin()?;
    let h = state.db.lock().create_holiday(&holiday_date, &name, description.as_deref())?;
    state.db.lock().log_audit(Some(admin_id), "HOLIDAY_CREATED", "holiday", Some(&h.id.to_string()), None, Some(h.name.clone()));
    Ok(h)
}

#[tauri::command]
pub fn holidays_delete(state: State<'_, AppState>, id: i64) -> Result<bool, String> {
    state.require_admin()?;
    state.db.lock().delete_holiday(id)?;
    Ok(true)
}

// ==================== LEAVE ====================
#[tauri::command]
pub fn leave_list(state: State<'_, AppState>) -> Result<Vec<LeaveRequest>, String> {
    state.require_admin()?;
    state.db.lock().list_leave_requests(None, None, None, None)
}

#[tauri::command]
pub fn leave_create(
    state: State<'_, AppState>,
    employee_id: i64,
    leave_type: String,
    start_date: String,
    end_date: String,
    reason: String,
    admin_notes: Option<String>,
    attachment_name: Option<String>,
    attachment_base64: Option<String>,
) -> Result<LeaveRequest, String> {
    let (admin_id, _) = state.require_admin()?;
    let mut safe_name: Option<String> = None;
    let mut attach_path: Option<String> = None;
    if let (Some(name), Some(b64)) = (attachment_name, attachment_base64) {
        let cleaned: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c)).collect();
        let bytes = B64.decode(&b64).map_err(|e| e.to_string())?;
        let target = state.paths.attachments_dir.join(format!("{}-{cleaned}", chrono::Utc::now().timestamp_millis()));
        fs::write(&target, bytes).map_err(|e| e.to_string())?;
        safe_name = Some(cleaned);
        attach_path = Some(target.to_string_lossy().to_string());
    }
    let lv = state.db.lock().create_leave_request(
        employee_id,
        &leave_type,
        &start_date,
        &end_date,
        &reason,
        admin_notes.as_deref(),
        safe_name.as_deref(),
        attach_path.as_deref(),
    )?;
    state.db.lock().log_audit(Some(admin_id), "LEAVE_CREATED", "leave_request", Some(&lv.id.to_string()), None, None);
    Ok(lv)
}

#[tauri::command]
pub fn leave_update_status(state: State<'_, AppState>, id: i64, approval_status: String) -> Result<LeaveRequest, String> {
    let (admin_id, _) = state.require_admin()?;
    let lv = state.db.lock().update_leave_status(id, &approval_status, admin_id)?;
    state.db.lock().log_audit(Some(admin_id), "LEAVE_UPDATED", "leave_request", Some(&id.to_string()), None, Some(approval_status));
    Ok(lv)
}

#[tauri::command]
pub fn leave_delete(state: State<'_, AppState>, id: i64) -> Result<bool, String> {
    state.require_admin()?;
    state.db.lock().delete_leave_request(id)?;
    Ok(true)
}

// ==================== REPORTS ====================
#[tauri::command]
pub fn reports_preview(state: State<'_, AppState>, filter: ReportFilter) -> Result<ReportResult, String> {
    state.require_admin()?;
    services::build_report(&state.db.lock(), &filter)
}

#[tauri::command]
pub fn reports_export_to(state: State<'_, AppState>, filter: ReportFilter, format: String, file_path: String) -> Result<usize, String> {
    let (admin_id, _) = state.require_admin()?;
    let report = services::build_report(&state.db.lock(), &filter)?;
    let path = PathBuf::from(&file_path);
    match format.as_str() {
        "csv" => services::export_csv(&report, &path)?,
        "xlsx" => services::export_xlsx(&report, &path)?,
        "pdf" => services::export_pdf(&report, &path)?,
        _ => return Err("Format ekspor tidak didukung.".to_string()),
    }
    state.db.lock().log_audit(
        Some(admin_id),
        "REPORT_EXPORTED",
        "report",
        Some(&filter.report_type),
        None,
        Some(serde_json::json!({ "format": format, "rows": report.rows.len() }).to_string()),
    );
    Ok(report.rows.len())
}

// ==================== SETTINGS, AUDIT, SYSTEM, BACKUP ====================
#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.require_admin()?;
    Ok(state.current_settings())
}

#[tauri::command]
pub fn settings_update(state: State<'_, AppState>, patch: serde_json::Value) -> Result<AppSettings, String> {
    let (admin_id, _) = state.require_admin()?;
    let old = state.current_settings();
    let updated = state.db.lock().update_settings(&patch, &state.default_backup_dir())?;
    if (updated.recognition_threshold - old.recognition_threshold).abs() > 1e-6 {
        state.db.lock().log_audit(
            Some(admin_id),
            "THRESHOLD_CHANGED",
            "settings",
            Some("recognitionThreshold"),
            Some(old.recognition_threshold.to_string()),
            Some(updated.recognition_threshold.to_string()),
        );
    } else {
        state.db.lock().log_audit(Some(admin_id), "SETTINGS_UPDATED", "settings", None, None, Some(patch.to_string()));
    }
    Ok(updated)
}

#[tauri::command]
pub fn audit_list(state: State<'_, AppState>) -> Result<Vec<AuditLogEntry>, String> {
    state.require_admin()?;
    state.db.lock().list_audit_logs(150)
}

#[tauri::command]
pub fn system_get_info(state: State<'_, AppState>) -> Result<SystemInfo, String> {
    state.require_admin()?;
    let s = state.current_settings();
    let db_size = fs::metadata(&state.paths.database_path).map(|m| m.len()).unwrap_or(0);
    let loaded = state.vision.lock().is_loaded();
    let last_backup = state.db.lock().last_successful_backup().map(|b| b.created_at);
    Ok(SystemInfo {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        build_number: "20261229.2-tauri-lowspec".to_string(),
        runtime: "Tauri 2 + Rust (Native WebView2, No Node.js)".to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        data_dir: state.paths.data_dir.to_string_lossy().to_string(),
        database_path: state.paths.database_path.to_string_lossy().to_string(),
        database_size_bytes: db_size,
        backup_dir: s.backup_dir,
        logs_dir: state.paths.logs_dir.to_string_lossy().to_string(),
        models_dir: state.paths.models_dir.to_string_lossy().to_string(),
        models_loaded: loaded,
        detector_model: ModelMeta {
            name: "YuNet Face Detector (2023mar FP32 — 0.22 MB)".to_string(),
            license: "MIT".to_string(),
            loaded,
            sha256: "8F2383E4DD3CFBB4553EA8718107FC0423210DC964F9F4280604804ED2552FA4".to_string(),
        },
        recognizer_model: ModelMeta {
            name: "SFace Face Recognizer (2021dec FP32 — 36.90 MB)".to_string(),
            license: "Apache-2.0".to_string(),
            loaded,
            sha256: "0BA9FBFA01B5270C96627C4EF784DA859931E02F04419C829E83484087C34E79".to_string(),
        },
        encryption_status: "AES-256-GCM (Biometrik & Backup) + SQLite".to_string(),
        dpapi_available: state.keys.dpapi_available,
        last_backup_at: last_backup,
        total_disk_free_bytes: paths::free_disk_bytes(&state.paths.data_dir),
        storage_usage_bytes: paths::dir_size_bytes(&state.paths.data_dir),
        process_ram_bytes: paths::current_process_ram_bytes(),
    })
}

#[tauri::command]
pub fn backup_list(state: State<'_, AppState>) -> Result<Vec<BackupEntry>, String> {
    state.require_admin()?;
    state.db.lock().list_backups(50)
}

#[tauri::command]
pub fn backup_create(state: State<'_, AppState>, custom_password: Option<String>, notes: Option<String>) -> Result<BackupEntry, String> {
    let (admin_id, _) = state.require_admin()?;
    let bkp_dir = PathBuf::from(state.current_settings().backup_dir);
    let pw = custom_password.as_deref().filter(|s| s.len() >= 6);
    services::create_encrypted_backup(&state.db.lock(), &state.keys, &bkp_dir, Some(admin_id), pw, notes.as_deref())
}

#[tauri::command]
pub fn backup_validate(state: State<'_, AppState>, file_path: String, custom_password: Option<String>) -> Result<serde_json::Value, String> {
    state.require_admin()?;
    let pw = custom_password.as_deref().filter(|s| s.len() >= 6);
    match services::validate_backup_file(&state.keys, &PathBuf::from(&file_path), pw) {
        Ok((tables, sha)) => Ok(serde_json::json!({ "ok": true, "tableCount": tables, "sha256": sha })),
        Err(e) => Ok(serde_json::json!({ "ok": false, "error": e })),
    }
}

#[tauri::command]
pub fn backup_restore(state: State<'_, AppState>, file_path: String, custom_password: Option<String>) -> Result<bool, String> {
    let (admin_id, _) = state.require_admin()?;
    let path = PathBuf::from(&file_path);
    let pw = custom_password.as_deref().filter(|s| s.len() >= 6);
    let (_, sha) = services::validate_backup_file(&state.keys, &path, pw)?;

    let raw = fs::read(&path).map_err(|e| e.to_string())?;
    let dec = state.keys.decrypt_backup(&raw, pw)?;

    let mut db_guard = state.db.lock();
    let safety = state.paths.database_dir.join(format!("pre-restore-{}.db.bak", chrono::Utc::now().timestamp()));
    db_guard.vacuum_into(&safety)?;

    let db_path = db_guard.path.clone();
    // Replace live DB atomically via closing & reopening
    let dummy = Database::open(&state.paths.database_dir.join(".tmp-swap.db"))?;
    let old = std::mem::replace(&mut *db_guard, dummy);
    drop(old);
    for suffix in ["-wal", "-shm"] {
        let sc = PathBuf::from(format!("{}{suffix}", db_path.to_string_lossy()));
        let _ = fs::remove_file(sc);
    }
    let tmp_restore = db_path.with_extension("restore.tmp");
    fs::write(&tmp_restore, &dec).map_err(|e| e.to_string())?;
    fs::rename(&tmp_restore, &db_path).map_err(|e| e.to_string())?;
    let reopened = Database::open(&db_path)?;
    *db_guard = reopened;
    let _ = fs::remove_file(state.paths.database_dir.join(".tmp-swap.db"));
    db_guard.log_audit(Some(admin_id), "BACKUP_RESTORED", "backup", path.file_name().and_then(|s| s.to_str()), None, Some(serde_json::json!({ "sha256": sha }).to_string()));
    drop(db_guard);

    state.refresh_template_cache();
    Ok(true)
}

#[tauri::command]
pub fn privacy_run_retention_cleanup(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let (admin_id, _) = state.require_admin()?;
    let days = state.current_settings().biometric_retention_days;
    let removed = state.db.lock().delete_expired_face_templates(days)?;
    state.refresh_template_cache();
    state.db.lock().log_audit(Some(admin_id), "RETENTION_CLEANUP", "face_template", None, None, Some(format!("{{\"removed\":{removed},\"days\":{days}}}")));
    Ok(serde_json::json!({ "removed": removed }))
}

#[allow(dead_code)]
fn _unused_check() {
    let _ = vision::SFACE_MODEL_VERSION;
}
