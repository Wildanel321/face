use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminInfo {
    pub id: i64,
    pub username: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthState {
    pub needs_setup: bool,
    pub authenticated: bool,
    pub admin: Option<AdminInfo>,
    pub session_expires_at: Option<String>,
    pub dpapi_available: bool,
    pub encryption_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Employee {
    pub id: i64,
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub position: String,
    pub phone: String,
    pub email: String,
    pub employment_status: String,
    pub joined_at: String,
    pub photo_data_url: Option<String>,
    pub has_face_template: bool,
    pub face_template_count: i64,
    pub face_model_version: Option<String>,
    pub consent_granted_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmployeeInput {
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub position: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub employment_status: Option<String>,
    pub joined_at: String,
    pub photo_data_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EmployeeFilter {
    pub search: Option<String>,
    pub department: Option<String>,
    pub status: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Point2D {
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaceBoundingBox {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub score: f32,
    pub landmarks: Vec<Point2D>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaceQualityMetrics {
    pub brightness: f32,
    pub blur_score: f32,
    pub face_width_ratio: f32,
    pub yaw_ratio: f32,
    pub ok: bool,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivenessResult {
    pub passed: bool,
    pub mode: String,
    pub passive_score: f32,
    pub motion_delta: f32,
    pub challenge_type: Option<String>,
    pub challenge_completed: Option<bool>,
    pub reason: String,
    pub limitation_notice: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameAnalyzeResult {
    pub state: String,
    pub face_count: usize,
    pub bbox: Option<FaceBoundingBox>,
    pub quality: Option<FaceQualityMetrics>,
    pub liveness: Option<LivenessResult>,
    pub embedding: Option<Vec<f32>>,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchedEmployeeSummary {
    pub id: i64,
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub position: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionResult {
    pub state: String,
    pub face_count: usize,
    pub bbox: Option<FaceBoundingBox>,
    pub quality: Option<FaceQualityMetrics>,
    pub liveness: Option<LivenessResult>,
    pub matched_employee: Option<MatchedEmployeeSummary>,
    pub similarity: Option<f32>,
    pub threshold: f32,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceRecord {
    pub id: i64,
    pub employee_id: i64,
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub position: String,
    pub work_date: String,
    pub check_in: Option<String>,
    pub check_out: Option<String>,
    pub status: String,
    pub late_minutes: i64,
    pub verification_method: String,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceActionResult {
    pub success: bool,
    pub action: String,
    pub code: String,
    pub message: String,
    pub employee: Option<MatchedEmployeeSummary>,
    pub record: Option<AttendanceRecord>,
    pub similarity: Option<f32>,
    pub time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkSchedule {
    pub id: i64,
    pub name: String,
    pub start_time: String,
    pub end_time: String,
    pub break_start: Option<String>,
    pub break_end: Option<String>,
    pub late_tolerance: i64,
    pub working_days: Vec<i64>,
    pub is_default: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmployeeScheduleAssignment {
    pub id: i64,
    pub employee_id: i64,
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub schedule_id: i64,
    pub schedule_name: String,
    pub effective_from: String,
    pub effective_until: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Holiday {
    pub id: i64,
    pub holiday_date: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaveRequest {
    pub id: i64,
    pub employee_id: i64,
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub leave_type: String,
    pub start_date: String,
    pub end_date: String,
    pub reason: String,
    pub approval_status: String,
    pub approved_by: Option<i64>,
    pub approved_by_username: Option<String>,
    pub admin_notes: Option<String>,
    pub attachment_name: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogEntry {
    pub id: i64,
    pub admin_id: Option<i64>,
    pub admin_username: Option<String>,
    pub action: String,
    pub entity_type: String,
    pub entity_id: Option<String>,
    pub old_value: Option<String>,
    pub new_value: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub id: i64,
    pub file_path: String,
    pub file_size_bytes: i64,
    pub sha256: Option<String>,
    pub encrypted: bool,
    pub backup_status: String,
    pub notes: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub app_name: String,
    pub language: String,
    pub date_format: String,
    pub time_format: String,
    pub theme: String,
    pub camera_device_id: String,
    pub camera_resolution: String,
    pub camera_mirror: bool,
    pub recognition_threshold: f32,
    pub min_face_width_ratio: f32,
    pub min_blur_score: f32,
    pub min_brightness: f32,
    pub max_brightness: f32,
    pub liveness_mode: String,
    pub inference_interval_ms: i64,
    pub check_in_early_minutes: i64,
    pub check_out_late_minutes: i64,
    pub duplicate_cooldown_seconds: i64,
    pub session_timeout_minutes: i64,
    pub biometric_retention_days: i64,
    pub backup_dir: String,
    pub auto_backup_enabled: bool,
    pub auto_backup_interval_hours: i64,
    pub non_biometric_pin_enabled: bool,
}

impl AppSettings {
    pub fn default_with_backup(backup_dir: String) -> Self {
        Self {
            app_name: "Wildan Face Attendance".to_string(),
            language: "id".to_string(),
            date_format: "DD/MM/YYYY".to_string(),
            time_format: "24h".to_string(),
            theme: "dark".to_string(),
            camera_device_id: String::new(),
            // Low-spec default tuned for Celeron N3050 / 2 GB RAM
            camera_resolution: "640x480".to_string(),
            camera_mirror: true,
            recognition_threshold: 0.363,
            min_face_width_ratio: 0.12,
            min_blur_score: 20.0,
            min_brightness: 38.0,
            max_brightness: 238.0,
            liveness_mode: "COMBINED".to_string(),
            inference_interval_ms: 700,
            check_in_early_minutes: 120,
            check_out_late_minutes: 240,
            duplicate_cooldown_seconds: 60,
            session_timeout_minutes: 30,
            biometric_retention_days: 365,
            backup_dir,
            auto_backup_enabled: true,
            auto_backup_interval_hours: 24,
            non_biometric_pin_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelMeta {
    pub name: String,
    pub license: String,
    pub loaded: bool,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub app_version: String,
    pub build_number: String,
    pub runtime: String,
    pub platform: String,
    pub arch: String,
    pub data_dir: String,
    pub database_path: String,
    pub database_size_bytes: u64,
    pub backup_dir: String,
    pub logs_dir: String,
    pub models_dir: String,
    pub models_loaded: bool,
    pub detector_model: ModelMeta,
    pub recognizer_model: ModelMeta,
    pub encryption_status: String,
    pub dpapi_available: bool,
    pub last_backup_at: Option<String>,
    pub total_disk_free_bytes: Option<u64>,
    pub storage_usage_bytes: u64,
    pub process_ram_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartPoint {
    pub label: String,
    pub present: i64,
    pub late: i64,
    pub absent: i64,
    pub leave: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DistPoint {
    pub name: String,
    pub value: i64,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardStats {
    pub total_employees: i64,
    pub active_employees: i64,
    pub enrolled_employees: i64,
    pub present_today: i64,
    pub late_today: i64,
    pub absent_today: i64,
    pub on_leave_today: i64,
    pub checked_out_today: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSystem {
    pub database_status: String,
    pub models_loaded: bool,
    pub active_templates: i64,
    pub last_backup_at: Option<String>,
    pub app_version: String,
    pub encryption_status: String,
    pub process_ram_mb: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardData {
    pub today: String,
    pub stats: DashboardStats,
    pub daily_chart: Vec<ChartPoint>,
    pub weekly_chart: Vec<ChartPoint>,
    pub monthly_chart: Vec<ChartPoint>,
    pub distribution: Vec<DistPoint>,
    pub recent_activity: Vec<AttendanceRecord>,
    pub system: DashboardSystem,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportFilter {
    #[serde(rename = "type")]
    pub report_type: String,
    pub start_date: String,
    pub end_date: String,
    pub employee_id: Option<i64>,
    pub department: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportColumn {
    pub key: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportResult {
    #[serde(rename = "type")]
    pub report_type: String,
    pub title: String,
    pub generated_at: String,
    pub columns: Vec<ReportColumn>,
    pub rows: Vec<serde_json::Map<String, serde_json::Value>>,
    pub summary: serde_json::Map<String, serde_json::Value>,
}

pub const LIVENESS_LIMITATION_NOTICE: &str = "Pemberitahuan Transparansi: Verifikasi liveness pasif dan tantangan aktif membantu menyaring foto statis dasar, namun TIDAK menjamin perlindungan penuh terhadap serangan spoofing tingkat lanjut (layar beresolusi tinggi atau video). Gunakan pengawasan operasional yang sesuai.";
