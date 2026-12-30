use crate::crypto::{self, KeyManager};
use crate::db::Database;
use crate::pdf;
use crate::types::*;
use chrono::{Datelike, Duration, Local, NaiveDate, Timelike};
use rust_xlsxwriter::{Color, Format, Workbook};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

pub fn parse_hhmm(hhmm: &str) -> i64 {
    let mut it = hhmm.split(':');
    let h: i64 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let m: i64 = it.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    h * 60 + m
}

pub fn calc_check_in_status(now_minutes: i64, schedule: &WorkSchedule) -> (&'static str, i64) {
    let start_min = parse_hhmm(&schedule.start_time);
    let grace = start_min + schedule.late_tolerance;
    if now_minutes > grace {
        ("LATE", (now_minutes - start_min).max(0))
    } else {
        ("PRESENT", 0)
    }
}

pub fn record_attendance_at(
    db: &Database,
    settings: &AppSettings,
    employee_id: i64,
    method: &str,
    similarity: Option<f32>,
    work_date: &str,
    time_str: &str,
    now_minutes: i64,
    now_seconds: i64,
    iso_weekday: i64,
) -> Result<AttendanceActionResult, String> {
    let emp = match db.get_employee_by_id(employee_id)? {
        Some(e) => e,
        None => {
            return Ok(AttendanceActionResult {
                success: false,
                action: "NONE".to_string(),
                code: "UNKNOWN_PERSON".to_string(),
                message: "Data karyawan tidak ditemukan.".to_string(),
                employee: None,
                record: None,
                similarity,
                time: None,
            })
        }
    };

    let summary = MatchedEmployeeSummary {
        id: emp.id,
        employee_code: emp.employee_code.clone(),
        full_name: emp.full_name.clone(),
        department: emp.department.clone(),
        position: emp.position.clone(),
    };

    if emp.employment_status != "ACTIVE" {
        return Ok(AttendanceActionResult {
            success: false,
            action: "NONE".to_string(),
            code: "INACTIVE_EMPLOYEE".to_string(),
            message: format!("Karyawan {} berstatus tidak aktif.", emp.full_name),
            employee: Some(summary),
            record: None,
            similarity,
            time: None,
        });
    }

    if let Some(h) = db.get_holiday_by_date(work_date)? {
        return Ok(AttendanceActionResult {
            success: false,
            action: "NONE".to_string(),
            code: "HOLIDAY".to_string(),
            message: format!("Hari ini adalah hari libur: {}.", h.name),
            employee: Some(summary),
            record: None,
            similarity,
            time: None,
        });
    }

    if let Some(lv) = db.get_approved_leave_on_date(emp.id, work_date)? {
        return Ok(AttendanceActionResult {
            success: false,
            action: "NONE".to_string(),
            code: "ON_LEAVE".to_string(),
            message: format!("{} sedang cuti/izin disetujui ({} s.d. {}).", emp.full_name, lv.start_date, lv.end_date),
            employee: Some(summary),
            record: None,
            similarity,
            time: None,
        });
    }

    let schedule = db.get_schedule_for_employee(emp.id, work_date)?;
    if !schedule.working_days.contains(&iso_weekday) {
        return Ok(AttendanceActionResult {
            success: false,
            action: "NONE".to_string(),
            code: "OFF_DAY".to_string(),
            message: format!("Hari ini bukan hari kerja terjadwal untuk {} ({}).", emp.full_name, schedule.name),
            employee: Some(summary),
            record: None,
            similarity,
            time: None,
        });
    }

    let start_min = parse_hhmm(&schedule.start_time);
    let end_min = parse_hhmm(&schedule.end_time);
    let earliest = start_min - settings.check_in_early_minutes;
    let latest = end_min + settings.check_out_late_minutes;
    if now_minutes < earliest || now_minutes > latest {
        return Ok(AttendanceActionResult {
            success: false,
            action: "NONE".to_string(),
            code: "OUTSIDE_HOURS".to_string(),
            message: format!("Absensi di luar jam yang diizinkan untuk jadwal {} ({}-{}).", schedule.name, schedule.start_time, schedule.end_time),
            employee: Some(summary),
            record: None,
            similarity,
            time: None,
        });
    }

    let existing = db.get_attendance_by_emp_date(emp.id, work_date)?;
    if let Some(rec) = existing {
        if let Some(co) = &rec.check_out {
            return Ok(AttendanceActionResult {
                success: false,
                action: "NONE".to_string(),
                code: "ALREADY_CHECKED_OUT".to_string(),
                message: format!("{} sudah menyelesaikan absensi masuk dan pulang hari ini.", emp.full_name),
                employee: Some(summary),
                time: Some(co.clone()),
                record: Some(rec),
                similarity,
            });
        }
        if let Some(ci) = &rec.check_in {
            let parts: Vec<i64> = ci.split(':').filter_map(|p| p.parse().ok()).collect();
            let ci_sec = parts.first().copied().unwrap_or(0) * 3600
                + parts.get(1).copied().unwrap_or(0) * 60
                + parts.get(2).copied().unwrap_or(0);
            let elapsed = now_seconds - ci_sec;
            if elapsed >= 0 && elapsed < settings.duplicate_cooldown_seconds {
                let remain = settings.duplicate_cooldown_seconds - elapsed;
                return Ok(AttendanceActionResult {
                    success: false,
                    action: "NONE".to_string(),
                    code: "ALREADY_CHECKED_IN".to_string(),
                    message: format!("{} baru absen masuk pukul {}. Tunggu {} detik sebelum absen pulang.", emp.full_name, ci, remain),
                    employee: Some(summary),
                    time: Some(ci.clone()),
                    record: Some(rec),
                    similarity,
                });
            }
        }
        let updated = db.update_check_out(rec.id, time_str)?;
        return Ok(AttendanceActionResult {
            success: true,
            action: "CHECK_OUT".to_string(),
            code: "CHECK_OUT_SUCCESS".to_string(),
            message: "ABSENSI PULANG BERHASIL".to_string(),
            employee: Some(summary),
            record: Some(updated),
            similarity,
            time: Some(time_str.to_string()),
        });
    }

    let (status, late_minutes) = calc_check_in_status(now_minutes, &schedule);
    let notes = if late_minutes > 0 {
        Some(format!("Terlambat {late_minutes} menit ({})", schedule.name))
    } else {
        None
    };
    let rec = db.insert_check_in(
        emp.id,
        work_date,
        time_str,
        status,
        late_minutes,
        method,
        notes.as_deref(),
    )?;
    let status_label = if status == "LATE" { "TERLAMBAT" } else { "HADIR" };
    Ok(AttendanceActionResult {
        success: true,
        action: "CHECK_IN".to_string(),
        code: "CHECK_IN_SUCCESS".to_string(),
        message: format!("ABSENSI BERHASIL — {status_label}"),
        employee: Some(summary),
        record: Some(rec),
        similarity,
        time: Some(time_str.to_string()),
    })
}

pub fn record_attendance_now(
    db: &Database,
    settings: &AppSettings,
    employee_id: i64,
    method: &str,
    similarity: Option<f32>,
) -> Result<AttendanceActionResult, String> {
    let now = Local::now();
    let work_date = now.format("%Y-%m-%d").to_string();
    let time_str = now.format("%H:%M:%S").to_string();
    let now_minutes = (now.hour() * 60 + now.minute()) as i64;
    let now_seconds = (now.hour() * 3600 + now.minute() * 60 + now.second()) as i64;
    let iso_day = now.weekday().number_from_monday() as i64;
    record_attendance_at(db, settings, employee_id, method, similarity, &work_date, &time_str, now_minutes, now_seconds, iso_day)
}

pub fn build_dashboard(db: &Database, models_loaded: bool, app_version: &str, today_override: Option<&str>) -> Result<DashboardData, String> {
    let today_date = match today_override {
        Some(s) => NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap_or_else(|_| Local::now().date_naive()),
        None => Local::now().date_naive(),
    };
    let today = today_date.format("%Y-%m-%d").to_string();
    let employees = db.list_employees(None)?;
    let active_emps: Vec<&Employee> = employees.iter().filter(|e| e.employment_status == "ACTIVE").collect();
    let enrolled_count = active_emps.iter().filter(|e| e.has_face_template).count() as i64;
    let total_active = active_emps.len() as i64;

    let today_recs = db.list_attendance(Some(&today), Some(&today), None, None, None, None, None)?;
    let present_only = today_recs.iter().filter(|r| r.status == "PRESENT").count() as i64;
    let late_today = today_recs.iter().filter(|r| r.status == "LATE").count() as i64;
    let checked_out = today_recs.iter().filter(|r| r.check_out.is_some()).count() as i64;

    let leaves_today = db.list_leave_requests(Some(&today), Some(&today), Some("APPROVED"), None)?;
    let leave_ids: HashSet<i64> = leaves_today.iter().map(|l| l.employee_id).collect();
    let attended_ids: HashSet<i64> = today_recs.iter().map(|r| r.employee_id).collect();

    let mut absent_today = 0i64;
    if db.get_holiday_by_date(&today)?.is_none() {
        let iso = today_date.weekday().number_from_monday() as i64;
        for emp in &active_emps {
            if attended_ids.contains(&emp.id) || leave_ids.contains(&emp.id) {
                continue;
            }
            if let Ok(sc) = db.get_schedule_for_employee(emp.id, &today) {
                if sc.working_days.contains(&iso) {
                    absent_today += 1;
                }
            }
        }
    }

    let mut daily_chart = Vec::new();
    for i in (0..7).rev() {
        let d = (today_date - Duration::days(i)).format("%Y-%m-%d").to_string();
        let recs = db.list_attendance(Some(&d), Some(&d), None, None, None, None, None)?;
        let lv = db.list_leave_requests(Some(&d), Some(&d), Some("APPROVED"), None)?.len() as i64;
        let p = recs.iter().filter(|r| r.status == "PRESENT").count() as i64;
        let l = recs.iter().filter(|r| r.status == "LATE").count() as i64;
        daily_chart.push(ChartPoint {
            label: d[5..].to_string(),
            present: p,
            late: l,
            leave: lv,
            absent: (total_active - p - l - lv).max(0),
        });
    }

    let mut weekly_chart = Vec::new();
    for w in (0..4).rev() {
        let start = (today_date - Duration::days(((w + 1) * 7 - 1) as i64)).format("%Y-%m-%d").to_string();
        let end = (today_date - Duration::days((w * 7) as i64)).format("%Y-%m-%d").to_string();
        let recs = db.list_attendance(Some(&start), Some(&end), None, None, None, None, None)?;
        weekly_chart.push(ChartPoint {
            label: format!("M-{} ({})", 4 - w, &start[5..]),
            present: recs.iter().filter(|r| r.status == "PRESENT").count() as i64,
            late: recs.iter().filter(|r| r.status == "LATE").count() as i64,
            leave: recs.iter().filter(|r| r.status == "LEAVE" || r.status == "SICK").count() as i64,
            absent: recs.iter().filter(|r| r.status == "ABSENT").count() as i64,
        });
    }

    let mut monthly_chart = Vec::new();
    for m in (0..6).rev() {
        let mut y = today_date.year();
        let mut mo = today_date.month() as i32 - m;
        while mo <= 0 {
            mo += 12;
            y -= 1;
        }
        let ym = format!("{y:04}-{mo:02}");
        let start = format!("{ym}-01");
        let end = format!("{ym}-31");
        let recs = db.list_attendance(Some(&start), Some(&end), None, None, None, None, None)?;
        monthly_chart.push(ChartPoint {
            label: ym,
            present: recs.iter().filter(|r| r.status == "PRESENT").count() as i64,
            late: recs.iter().filter(|r| r.status == "LATE").count() as i64,
            leave: recs.iter().filter(|r| r.status == "LEAVE" || r.status == "SICK").count() as i64,
            absent: recs.iter().filter(|r| r.status == "ABSENT").count() as i64,
        });
    }

    let distribution = vec![
        DistPoint { name: "Hadir".to_string(), value: present_only, color: "#10B981".to_string() },
        DistPoint { name: "Terlambat".to_string(), value: late_today, color: "#F59E0B".to_string() },
        DistPoint { name: "Cuti/Izin".to_string(), value: leave_ids.len() as i64, color: "#38BDF8".to_string() },
        DistPoint { name: "Tidak Hadir".to_string(), value: absent_today, color: "#EF4444".to_string() },
    ];

    let recent_activity = db.list_attendance(None, None, None, None, None, None, Some(10))?;
    let ram_mb = (crate::paths::current_process_ram_bytes() as f64 / (1024.0 * 1024.0) * 10.0).round() as f32 / 10.0;

    Ok(DashboardData {
        today,
        stats: DashboardStats {
            total_employees: employees.len() as i64,
            active_employees: total_active,
            enrolled_employees: enrolled_count,
            present_today: present_only + late_today,
            late_today,
            absent_today,
            on_leave_today: leave_ids.len() as i64,
            checked_out_today: checked_out,
        },
        daily_chart,
        weekly_chart,
        monthly_chart,
        distribution,
        recent_activity,
        system: DashboardSystem {
            database_status: "OK".to_string(),
            models_loaded,
            active_templates: db.count_active_face_templates(),
            last_backup_at: db.last_successful_backup().map(|b| b.created_at),
            app_version: app_version.to_string(),
            encryption_status: "AES256GCM_DPAPI".to_string(),
            process_ram_mb: ram_mb,
        },
    })
}

pub fn build_report(db: &Database, filter: &ReportFilter) -> Result<ReportResult, String> {
    let generated_at = chrono::Utc::now().to_rfc3339();
    let title = match filter.report_type.as_str() {
        "daily" => "Laporan Absensi Harian",
        "weekly" => "Laporan Absensi Mingguan",
        "monthly" => "Laporan Absensi Bulanan",
        "employee" => "Laporan Absensi Per Karyawan",
        "department" => "Laporan Absensi Per Departemen",
        "late" => "Laporan Keterlambatan",
        "absence" => "Laporan Ketidakhadiran",
        "leave" => "Laporan Cuti & Izin",
        _ => "Laporan Absensi",
    }
    .to_string();

    if filter.report_type == "leave" {
        let leaves = db.list_leave_requests(Some(&filter.start_date), Some(&filter.end_date), None, filter.employee_id)?;
        let filtered: Vec<_> = leaves
            .into_iter()
            .filter(|l| filter.department.as_deref().map(|d| d.is_empty() || l.department == d).unwrap_or(true))
            .collect();
        let mut rows = Vec::new();
        let mut approved = 0i64;
        for l in &filtered {
            if l.approval_status == "APPROVED" { approved += 1; }
            let mut m = serde_json::Map::new();
            m.insert("employeeCode".into(), l.employee_code.clone().into());
            m.insert("fullName".into(), l.full_name.clone().into());
            m.insert("department".into(), l.department.clone().into());
            m.insert("leaveType".into(), l.leave_type.clone().into());
            m.insert("startDate".into(), l.start_date.clone().into());
            m.insert("endDate".into(), l.end_date.clone().into());
            m.insert("reason".into(), l.reason.clone().into());
            m.insert("approvalStatus".into(), l.approval_status.clone().into());
            rows.push(m);
        }
        let mut summary = serde_json::Map::new();
        summary.insert("Total".into(), (filtered.len() as i64).into());
        summary.insert("Disetujui".into(), approved.into());
        return Ok(ReportResult {
            report_type: filter.report_type.clone(),
            title,
            generated_at,
            columns: vec![
                ReportColumn { key: "employeeCode".into(), label: "NIP".into() },
                ReportColumn { key: "fullName".into(), label: "Nama".into() },
                ReportColumn { key: "department".into(), label: "Departemen".into() },
                ReportColumn { key: "leaveType".into(), label: "Jenis".into() },
                ReportColumn { key: "startDate".into(), label: "Mulai".into() },
                ReportColumn { key: "endDate".into(), label: "Selesai".into() },
                ReportColumn { key: "reason".into(), label: "Alasan".into() },
                ReportColumn { key: "approvalStatus".into(), label: "Status".into() },
            ],
            rows,
            summary,
        });
    }

    if filter.report_type == "department" {
        let recs = db.list_attendance(
            Some(&filter.start_date),
            Some(&filter.end_date),
            None,
            filter.department.as_deref(),
            None,
            None,
            None,
        )?;
        let mut map: HashMap<String, (i64, i64, i64, i64, i64)> = HashMap::new();
        for r in recs {
            let e = map.entry(r.department).or_insert((0, 0, 0, 0, 0));
            match r.status.as_str() {
                "PRESENT" => e.0 += 1,
                "LATE" => { e.1 += 1; e.4 += r.late_minutes; }
                "ABSENT" => e.2 += 1,
                "LEAVE" | "SICK" => e.3 += 1,
                _ => {}
            }
        }
        let mut rows = Vec::new();
        for (dept, (p, l, ab, lv, min)) in &map {
            let mut m = serde_json::Map::new();
            m.insert("department".into(), dept.clone().into());
            m.insert("present".into(), (*p).into());
            m.insert("late".into(), (*l).into());
            m.insert("absent".into(), (*ab).into());
            m.insert("leave".into(), (*lv).into());
            m.insert("totalLateMinutes".into(), (*min).into());
            rows.push(m);
        }
        let mut summary = serde_json::Map::new();
        summary.insert("Periode".into(), format!("{} s.d. {}", filter.start_date, filter.end_date).into());
        summary.insert("Departemen".into(), (rows.len() as i64).into());
        return Ok(ReportResult {
            report_type: filter.report_type.clone(),
            title,
            generated_at,
            columns: vec![
                ReportColumn { key: "department".into(), label: "Departemen".into() },
                ReportColumn { key: "present".into(), label: "Hadir".into() },
                ReportColumn { key: "late".into(), label: "Terlambat".into() },
                ReportColumn { key: "absent".into(), label: "Tidak Hadir".into() },
                ReportColumn { key: "leave".into(), label: "Cuti/Sakit".into() },
                ReportColumn { key: "totalLateMinutes".into(), label: "Total Menit Telat".into() },
            ],
            rows,
            summary,
        });
    }

    let status_filter = match filter.report_type.as_str() {
        "late" => Some("LATE"),
        "absence" => Some("ABSENT"),
        _ => None,
    };
    let recs = db.list_attendance(
        Some(&filter.start_date),
        Some(&filter.end_date),
        filter.employee_id,
        filter.department.as_deref(),
        status_filter,
        None,
        None,
    )?;

    let mut present = 0i64;
    let mut late = 0i64;
    let mut rows = Vec::new();
    for r in &recs {
        if r.status == "PRESENT" { present += 1; }
        if r.status == "LATE" { late += 1; }
        let status_id = match r.status.as_str() {
            "PRESENT" => "HADIR",
            "LATE" => "TERLAMBAT",
            "ABSENT" => "TIDAK HADIR",
            "SICK" => "SAKIT",
            "LEAVE" => "CUTI",
            "HOLIDAY" => "LIBUR",
            _ => "OFF_DAY",
        };
        let mut m = serde_json::Map::new();
        m.insert("workDate".into(), r.work_date.clone().into());
        m.insert("employeeCode".into(), r.employee_code.clone().into());
        m.insert("fullName".into(), r.full_name.clone().into());
        m.insert("department".into(), r.department.clone().into());
        m.insert("checkIn".into(), r.check_in.clone().unwrap_or_else(|| "-".into()).into());
        m.insert("checkOut".into(), r.check_out.clone().unwrap_or_else(|| "-".into()).into());
        m.insert("status".into(), status_id.into());
        m.insert("lateMinutes".into(), r.late_minutes.into());
        m.insert("method".into(), r.verification_method.clone().into());
        rows.push(m);
    }
    let mut summary = serde_json::Map::new();
    summary.insert("Periode".into(), format!("{} s.d. {}", filter.start_date, filter.end_date).into());
    summary.insert("TotalBaris".into(), (rows.len() as i64).into());
    summary.insert("Hadir".into(), present.into());
    summary.insert("Terlambat".into(), late.into());

    Ok(ReportResult {
        report_type: filter.report_type.clone(),
        title,
        generated_at,
        columns: vec![
            ReportColumn { key: "workDate".into(), label: "Tanggal".into() },
            ReportColumn { key: "employeeCode".into(), label: "NIP".into() },
            ReportColumn { key: "fullName".into(), label: "Nama Karyawan".into() },
            ReportColumn { key: "department".into(), label: "Departemen".into() },
            ReportColumn { key: "checkIn".into(), label: "Masuk".into() },
            ReportColumn { key: "checkOut".into(), label: "Pulang".into() },
            ReportColumn { key: "status".into(), label: "Status".into() },
            ReportColumn { key: "lateMinutes".into(), label: "Telat (mnt)".into() },
            ReportColumn { key: "method".into(), label: "Metode".into() },
        ],
        rows,
        summary,
    })
}

pub fn export_csv(report: &ReportResult, file_path: &Path) -> Result<(), String> {
    if let Some(p) = file_path.parent() {
        let _ = fs::create_dir_all(p);
    }
    let esc = |s: &str| -> String {
        let safe = if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
            format!("'{s}")
        } else {
            s.to_string()
        };
        format!("\"{}\"", safe.replace('"', "\"\""))
    };
    let mut out = String::from("\u{FEFF}");
    out.push_str(
        &report
            .columns
            .iter()
            .map(|c| esc(&c.label))
            .collect::<Vec<_>>()
            .join(","),
    );
    out.push_str("\r\n");
    for row in &report.rows {
        let line = report
            .columns
            .iter()
            .map(|c| {
                let s = row.get(&c.key).map(json_val_str).unwrap_or_default();
                esc(&s)
            })
            .collect::<Vec<_>>()
            .join(",");
        out.push_str(&line);
        out.push_str("\r\n");
    }
    fs::write(file_path, out).map_err(|e| e.to_string())
}

pub fn export_xlsx(report: &ReportResult, file_path: &Path) -> Result<(), String> {
    if let Some(p) = file_path.parent() {
        let _ = fs::create_dir_all(p);
    }
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    let _ = ws.set_name("Laporan");

    let title_fmt = Format::new()
        .set_bold()
        .set_font_size(13.0)
        .set_font_color(Color::White)
        .set_background_color(Color::RGB(0x0F172A));
    let header_fmt = Format::new()
        .set_bold()
        .set_font_color(Color::White)
        .set_background_color(Color::RGB(0x1D4ED8));

    let last_col = report.columns.len().saturating_sub(1) as u16;
    ws.merge_range(
        0,
        0,
        0,
        last_col,
        &format!("WILDAN FACE ATTENDANCE — {}", report.title),
        &title_fmt,
    )
    .map_err(|e| e.to_string())?;

    for (c_idx, col) in report.columns.iter().enumerate() {
        ws.write_string_with_format(2, c_idx as u16, &col.label, &header_fmt)
            .map_err(|e| e.to_string())?;
        let _ = ws.set_column_width(c_idx as u16, (col.label.len() as f64 + 6.0).max(14.0));
    }

    for (r_idx, row) in report.rows.iter().enumerate() {
        let er = (r_idx + 3) as u32;
        for (c_idx, col) in report.columns.iter().enumerate() {
            let val = row.get(&col.key).map(json_val_str).unwrap_or_default();
            ws.write_string(er, c_idx as u16, &val)
                .map_err(|e| e.to_string())?;
        }
    }
    wb.save(file_path).map_err(|e| e.to_string())
}

pub fn export_pdf(report: &ReportResult, file_path: &Path) -> Result<(), String> {
    pdf::write_report_pdf(report, file_path)
}

pub fn create_encrypted_backup(
    db: &Database,
    keys: &KeyManager,
    backup_dir: &Path,
    admin_id: Option<i64>,
    custom_password: Option<&str>,
    notes: Option<&str>,
) -> Result<BackupEntry, String> {
    let _ = fs::create_dir_all(backup_dir);
    let stamp = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S").to_string();
    let tmp_db = backup_dir.join(format!(".tmp-{stamp}-{}.db", std::process::id()));
    let final_path = backup_dir.join(format!("wfa-backup-{stamp}.wfabak"));

    let res = (|| -> Result<BackupEntry, String> {
        db.vacuum_into(&tmp_db)?;
        let raw = fs::read(&tmp_db).map_err(|e| e.to_string())?;
        let enc = keys.encrypt_backup(&raw, custom_password)?;
        fs::write(&final_path, &enc).map_err(|e| e.to_string())?;

        // Immediate round-trip verification
        let dec = keys.decrypt_backup(&enc, custom_password)?;
        let verify_tmp = backup_dir.join(format!(".verify-{stamp}.db"));
        fs::write(&verify_tmp, &dec).map_err(|e| e.to_string())?;
        let check = Database::verify_sqlite_file(&verify_tmp);
        let _ = fs::remove_file(&verify_tmp);
        check?;

        let sha = hex::encode(Sha256::digest(&enc));
        let entry = db.record_backup(
            &final_path.to_string_lossy(),
            enc.len() as i64,
            Some(&sha),
            "SUCCESS",
            notes.or(Some(if custom_password.is_some() {
                "Backup terenkripsi (password khusus)"
            } else {
                "Backup terenkripsi (Windows DPAPI)"
            })),
        )?;
        db.log_audit(
            admin_id,
            "BACKUP_CREATED",
            "backup",
            Some(&entry.id.to_string()),
            None,
            Some(serde_json::json!({ "file": final_path.file_name().and_then(|s| s.to_str()), "sha256": sha }).to_string()),
        );
        Ok(entry)
    })();

    let _ = fs::remove_file(&tmp_db);
    if let Err(ref e) = res {
        let _ = db.record_backup(&final_path.to_string_lossy(), 0, None, "FAILED", Some(e));
    }
    res
}

pub fn validate_backup_file(keys: &KeyManager, file_path: &Path, custom_password: Option<&str>) -> Result<(i64, String), String> {
    if !file_path.exists() {
        return Err("File backup tidak ditemukan.".to_string());
    }
    let raw = fs::read(file_path).map_err(|e| e.to_string())?;
    let sha = hex::encode(Sha256::digest(&raw));
    let dec = keys.decrypt_backup(&raw, custom_password)?;
    let tmp = file_path.with_extension(format!("verify-{}.db", std::process::id()));
    fs::write(&tmp, &dec).map_err(|e| e.to_string())?;
    let count = Database::verify_sqlite_file(&tmp);
    let _ = fs::remove_file(&tmp);
    Ok((count?, sha))
}

pub fn hash_admin_pw(pw: &str) -> Result<String, String> {
    crypto::hash_password(pw)
}

pub fn verify_admin_pw(pw: &str, hash: &str) -> bool {
    crypto::verify_password(pw, hash)
}

fn json_val_str(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => b.to_string(),
        serde_json::Value::Null => String::new(),
        other => other.to_string(),
    }
}
