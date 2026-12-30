use std::fs;
use std::path::PathBuf;
use std::time::Instant;
use wildan_face_attendance_lib::crypto::{self, KeyManager};
use wildan_face_attendance_lib::db::Database;
use wildan_face_attendance_lib::paths;
use wildan_face_attendance_lib::services;
use wildan_face_attendance_lib::types::{EmployeeInput, ReportFilter};
use wildan_face_attendance_lib::vision::{
    cosine_similarity, l2_normalize, CachedTemplate, QualityThresholds, VisionEngine,
    SFACE_REF_LANDMARKS,
};

fn tmp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("wfa-rust-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn dpapi_aes_gcm_and_argon2id_round_trip() {
    let dir = tmp_dir("crypto");
    let km = KeyManager::load_or_create(&dir).expect("KeyManager create");
    assert!(km.dpapi_available || !cfg!(windows));

    // Biometric embedding AES-256-GCM encryption + tamper detection
    let vec: Vec<f32> = (0..128).map(|i| (i as f32 * 0.1).sin()).collect();
    let mut enc = km.encrypt_embedding(&vec).unwrap();
    let dec = km.decrypt_embedding(&enc).unwrap();
    assert_eq!(dec.len(), 128);
    assert!((dec[7] - vec[7]).abs() < 1e-5);
    let last = enc.len() - 1;
    enc[last] ^= 0xff;
    assert!(km.decrypt_embedding(&enc).is_err(), "Tampered template must fail GCM");

    // Reopen vault from disk using Windows DPAPI
    drop(km);
    let km2 = KeyManager::load_or_create(&dir).expect("KeyManager reload via DPAPI");
    let payload = b"SQLITE_BACKUP_TEST_PAYLOAD_2026";
    let b1 = km2.encrypt_backup(payload, None).unwrap();
    assert_eq!(km2.decrypt_backup(&b1, None).unwrap(), payload);
    let b2 = km2.encrypt_backup(payload, Some("BackupPass99")).unwrap();
    assert_eq!(km2.decrypt_backup(&b2, Some("BackupPass99")).unwrap(), payload);
    assert!(km2.decrypt_backup(&b2, Some("WrongPass")).is_err());

    // Argon2id
    let hash = crypto::hash_password("WildanLowSpec2026").unwrap();
    assert!(hash.starts_with("$argon2id$"));
    assert!(crypto::verify_password("WildanLowSpec2026", &hash));
    assert!(!crypto::verify_password("WrongPassword1", &hash));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn full_sqlite_attendance_report_backup_and_restore_flow() {
    let dir = tmp_dir("db");
    let db_path = dir.join("database").join("attendance.db");
    let bkp_dir = dir.join("backups");
    let exp_dir = dir.join("exports");

    let km = KeyManager::load_or_create(&dir.join("config")).unwrap();
    let db = Database::open(&db_path).unwrap();

    // All 11 tables present
    let tables: Vec<String> = db
        .conn
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .flatten()
        .collect();
    for req in [
        "admins",
        "employees",
        "face_templates",
        "attendance",
        "work_schedules",
        "employee_schedules",
        "holidays",
        "leave_requests",
        "app_settings",
        "audit_logs",
        "backup_history",
    ] {
        assert!(tables.contains(&req.to_string()), "Missing table: {req}");
    }

    // Create admin & employees (plus SQLi probe)
    let admin = db.create_admin("admin_rust", &crypto::hash_password("AdminPass2026").unwrap()).unwrap();
    let emp1 = db.create_employee(&EmployeeInput {
        employee_code: "EMP-001".into(),
        full_name: "Budi Santoso".into(),
        department: "IT".into(),
        position: "Engineer".into(),
        phone: Some("08123456".into()),
        email: Some("budi@local.test".into()),
        employment_status: Some("ACTIVE".into()),
        joined_at: "2026-01-10".into(),
        photo_data_url: None,
    }).unwrap();
    let emp2 = db.create_employee(&EmployeeInput {
        employee_code: "EMP-002".into(),
        full_name: "Siti Rahayu".into(),
        department: "HR".into(),
        position: "Staff".into(),
        phone: None,
        email: None,
        employment_status: Some("ACTIVE".into()),
        joined_at: "2026-02-01".into(),
        photo_data_url: None,
    }).unwrap();
    assert!(db.create_employee(&EmployeeInput {
        employee_code: "EMP-001".into(),
        full_name: "Duplicate".into(),
        department: "X".into(),
        position: "Y".into(),
        phone: None,
        email: None,
        employment_status: None,
        joined_at: "2026-01-01".into(),
        photo_data_url: None,
    }).is_err());

    let sqli_filter = wildan_face_attendance_lib::types::EmployeeFilter {
        search: Some("' OR '1'='1' --".into()),
        ..Default::default()
    };
    assert_eq!(db.list_employees(Some(&sqli_filter)).unwrap().len(), 0);

    // Enroll encrypted biometric template
    let tpl_blob = km.encrypt_embedding(&vec![0.1_f32; 128]).unwrap();
    db.replace_face_templates(emp1.id, &[tpl_blob], "sface-2021dec-v1").unwrap();
    assert_eq!(db.count_active_face_templates(), 1);

    // Attendance rules (Mon 2026-12-28)
    let settings = db.get_settings(&bkp_dir.to_string_lossy());
    let r1 = services::record_attendance_at(&db, &settings, emp1.id, "FACE", Some(0.72), "2026-12-28", "07:55:20", 475, 475 * 60 + 20, 1).unwrap();
    assert!(r1.success && r1.action == "CHECK_IN" && r1.record.unwrap().status == "PRESENT");

    let r_dup = services::record_attendance_at(&db, &settings, emp1.id, "FACE", Some(0.72), "2026-12-28", "07:55:35", 475, 475 * 60 + 35, 1).unwrap();
    assert!(!r_dup.success && r_dup.code == "ALREADY_CHECKED_IN");

    let r_out = services::record_attendance_at(&db, &settings, emp1.id, "FACE", Some(0.72), "2026-12-28", "17:05:00", 1025, 1025 * 60, 1).unwrap();
    assert!(r_out.success && r_out.action == "CHECK_OUT");

    let r_late = services::record_attendance_at(&db, &settings, emp2.id, "FACE", Some(0.66), "2026-12-28", "08:30:00", 510, 510 * 60, 1).unwrap();
    assert!(r_late.success && r_late.record.unwrap().status == "LATE");

    // Sunday off-day
    let r_sun = services::record_attendance_at(&db, &settings, emp1.id, "FACE", Some(0.8), "2026-12-27", "08:00:00", 480, 480 * 60, 7).unwrap();
    assert_eq!(r_sun.code, "OFF_DAY");

    // Dashboard check
    let dash = services::build_dashboard(&db, false, "1.0.0", Some("2026-12-28")).unwrap();
    assert_eq!(dash.stats.total_employees, 2);
    assert_eq!(dash.stats.present_today, 2);
    assert_eq!(dash.stats.late_today, 1);
    assert_eq!(dash.stats.checked_out_today, 1);

    // Exports: CSV, XLSX, PDF
    let rep = services::build_report(&db, &ReportFilter {
        report_type: "monthly".into(),
        start_date: "2026-12-01".into(),
        end_date: "2026-12-31".into(),
        employee_id: None,
        department: None,
    }).unwrap();
    assert_eq!(rep.rows.len(), 2);

    let csv_p = exp_dir.join("out.csv");
    let xlsx_p = exp_dir.join("out.xlsx");
    let pdf_p = exp_dir.join("out.pdf");
    services::export_csv(&rep, &csv_p).unwrap();
    services::export_xlsx(&rep, &xlsx_p).unwrap();
    services::export_pdf(&rep, &pdf_p).unwrap();
    assert!(fs::read_to_string(&csv_p).unwrap().contains("Budi Santoso"));
    assert!(fs::metadata(&xlsx_p).unwrap().len() > 1500);
    assert!(fs::read(&pdf_p).unwrap().starts_with(b"%PDF-1.4"));

    // Encrypted Backup + Validate
    let bkp = services::create_encrypted_backup(&db, &km, &bkp_dir, Some(admin.id), Some("SafeBackup1"), None).unwrap();
    assert_eq!(bkp.backup_status, "SUCCESS");
    assert!(services::validate_backup_file(&km, &PathBuf::from(&bkp.file_path), Some("Wrong")).is_err());
    let (tbl_cnt, _) = services::validate_backup_file(&km, &PathBuf::from(&bkp.file_path), Some("SafeBackup1")).unwrap();
    assert!(tbl_cnt >= 11);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn onnx_runtime_lazy_load_inference_and_matching_benchmark() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let models_dir = manifest_dir.join("resources").join("models");
    let runtime_dir = manifest_dir.join("resources").join("runtime");

    let ram_idle_mb = paths::current_process_ram_bytes() as f64 / (1024.0 * 1024.0);
    let mut engine = VisionEngine::new(models_dir, runtime_dir);
    assert!(!engine.is_loaded(), "Models MUST be lazy-loaded, not loaded on construction!");

    let t_load = Instant::now();
    engine.ensure_loaded().expect("ORT DLL + YuNet + SFace should load");
    let load_ms = t_load.elapsed().as_millis();
    assert!(engine.is_loaded());

    // Benchmark YuNet detection on 320x240 RGBA frame (low-spec AI resolution)
    let w = 320usize;
    let h = 240usize;
    let mut rgba = vec![0u8; w * h * 4];
    for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
        px[0] = ((i * 17) & 255) as u8;
        px[1] = ((i * 31) & 255) as u8;
        px[2] = ((i * 53) & 255) as u8;
        px[3] = 255;
    }

    // Warmup
    let _ = engine.detect_faces(&rgba, w, h, 0.7).unwrap();
    let t_det = Instant::now();
    for _ in 0..5 {
        let _ = engine.detect_faces(&rgba, w, h, 0.7).unwrap();
    }
    let avg_det_ms = t_det.elapsed().as_secs_f64() * 1000.0 / 5.0;

    // Benchmark SFace embedding
    let fake_face = wildan_face_attendance_lib::types::FaceBoundingBox {
        x: 60.0,
        y: 40.0,
        width: 120.0,
        height: 150.0,
        score: 0.99,
        landmarks: SFACE_REF_LANDMARKS
            .iter()
            .map(|(x, y)| wildan_face_attendance_lib::types::Point2D { x: *x, y: *y })
            .collect(),
    };
    let emb = engine.extract_embedding(&rgba, w, h, &fake_face).unwrap();
    assert_eq!(emb.len(), 128);
    let norm: f32 = emb.iter().map(|v| v * v).sum::<f32>().sqrt();
    assert!((norm - 1.0).abs() < 1e-4);

    let t_rec = Instant::now();
    for _ in 0..5 {
        let _ = engine.extract_embedding(&rgba, w, h, &fake_face).unwrap();
    }
    let avg_rec_ms = t_rec.elapsed().as_secs_f64() * 1000.0 / 5.0;

    // Matching latency across 1, 10, 50, 100 enrolled templates
    for count in [1usize, 10, 50, 100] {
        let tpls: Vec<CachedTemplate> = (0..count)
            .map(|i| CachedTemplate {
                employee_id: i as i64 + 1,
                employee_code: format!("EMP-{i:03}"),
                full_name: format!("Employee {i}"),
                department: "Ops".into(),
                position: "Staff".into(),
                embedding: l2_normalize(&(0..128).map(|j| ((i * 7 + j * 13) as f32).sin()).collect::<Vec<_>>()),
            })
            .collect();
        engine.set_templates(tpls);
        let t_m = Instant::now();
        for _ in 0..1000 {
            let _ = engine.match_embedding(&emb, 0.363, None);
        }
        let us_per_match = t_m.elapsed().as_secs_f64() * 1_000_000.0 / 1000.0;
        println!("  [MATCH] N={count:3} templates -> {us_per_match:.2} us/match");
    }

    let ram_loaded_mb = paths::current_process_ram_bytes() as f64 / (1024.0 * 1024.0);
    let q = QualityThresholds {
        min_face_width_ratio: 0.12,
        min_blur_score: 20.0,
        min_brightness: 38.0,
        max_brightness: 238.0,
    };
    let neg = engine.recognize_frame(&rgba, w, h, 0.363, "PASSIVE", &q, None, false);
    assert_eq!(neg.state, "NO_FACE");
    assert!((cosine_similarity(&emb, &emb) - 1.0).abs() < 1e-4);

    engine.unload();
    assert!(!engine.is_loaded());
    println!(
        "  [BENCH DEV i5-12400F, NOT N3050] load={load_ms} ms | YuNet(320x240->640)={avg_det_ms:.1} ms | SFace={avg_rec_ms:.1} ms | RAM idle={ram_idle_mb:.1} MB | loaded={ram_loaded_mb:.1} MB"
    );
}
