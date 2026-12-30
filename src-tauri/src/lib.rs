pub mod commands;
pub mod crypto;
pub mod db;
pub mod logger;
pub mod paths;
pub mod pdf;
pub mod services;
pub mod types;
pub mod vision;

use commands::AppState;

pub fn run() {
    let app_paths = paths::resolve_paths(None);
    let state = AppState::new(app_paths.clone()).expect("Gagal menginisialisasi state aplikasi Wildan Face Attendance");
    logger::info(
        "App",
        "Wildan Face Attendance (Tauri 2 Low-Spec) started",
        Some(serde_json::json!({
            "version": env!("CARGO_PKG_VERSION"),
            "dataDir": app_paths.data_dir.to_string_lossy(),
            "usingFallback": app_paths.using_fallback,
            "dpapi": state.keys.dpapi_available
        })),
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::auth_get_state,
            commands::auth_setup,
            commands::auth_login,
            commands::auth_logout,
            commands::auth_change_password,
            commands::auth_touch_session,
            commands::kiosk_get_config,
            commands::vision_get_status,
            commands::vision_reset_liveness,
            commands::vision_unload_models,
            commands::vision_recognize_and_attend,
            commands::attendance_manual_code,
            commands::dashboard_get_data,
            commands::employees_list,
            commands::employees_departments,
            commands::employees_create,
            commands::employees_update,
            commands::employees_delete,
            commands::enrollment_analyze_frame,
            commands::enrollment_check_duplicate,
            commands::enrollment_save,
            commands::enrollment_revoke,
            commands::attendance_list,
            commands::attendance_correct,
            commands::schedules_list,
            commands::schedules_create,
            commands::schedules_delete,
            commands::schedules_list_assignments,
            commands::schedules_assign,
            commands::schedules_delete_assignment,
            commands::holidays_list,
            commands::holidays_create,
            commands::holidays_delete,
            commands::leave_list,
            commands::leave_create,
            commands::leave_update_status,
            commands::leave_delete,
            commands::reports_preview,
            commands::reports_export_to,
            commands::settings_get,
            commands::settings_update,
            commands::audit_list,
            commands::system_get_info,
            commands::backup_list,
            commands::backup_create,
            commands::backup_validate,
            commands::backup_restore,
            commands::privacy_run_retention_cleanup,
        ])
        .run(tauri::generate_context!())
        .expect("Gagal menjalankan aplikasi Wildan Face Attendance");
}
