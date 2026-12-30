use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub database_dir: PathBuf,
    pub database_path: PathBuf,
    pub models_dir: PathBuf,
    pub runtime_dir: PathBuf,
    pub backups_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub config_dir: PathBuf,
    pub attachments_dir: PathBuf,
    pub using_fallback: bool,
}

fn can_write_dir(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".wfa-write-{}", std::process::id()));
    if fs::write(&probe, b"ok").is_ok() {
        let _ = fs::remove_file(&probe);
        true
    } else {
        false
    }
}

fn locate_bundled_dir(sub: &str) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let candidates = [
                parent.join("resources").join(sub),
                parent.join(sub),
                parent.join("..").join("resources").join(sub),
            ];
            for c in candidates {
                if c.exists() {
                    return c;
                }
            }
        }
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let dev_candidates = [
        cwd.join("src-tauri").join("resources").join(sub),
        cwd.join("resources").join(sub),
    ];
    for c in dev_candidates {
        if c.exists() {
            return c;
        }
    }
    cwd.join("resources").join(sub)
}

pub fn resolve_paths(override_dir: Option<&Path>) -> AppPaths {
    let (root, using_fallback) = if let Some(p) = override_dir {
        (p.to_path_buf(), false)
    } else if let Ok(env_dir) = std::env::var("WFA_DATA_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            (PathBuf::from(trimmed), false)
        } else {
            default_windows_root()
        }
    } else {
        default_windows_root()
    };

    let paths = AppPaths {
        database_dir: root.join("database"),
        database_path: root.join("database").join("attendance.db"),
        models_dir: locate_bundled_dir("models"),
        runtime_dir: locate_bundled_dir("runtime"),
        backups_dir: root.join("backups"),
        logs_dir: root.join("logs"),
        config_dir: root.join("config"),
        attachments_dir: root.join("attachments"),
        data_dir: root,
        using_fallback,
    };

    for dir in [
        &paths.data_dir,
        &paths.database_dir,
        &paths.backups_dir,
        &paths.logs_dir,
        &paths.config_dir,
        &paths.attachments_dir,
    ] {
        let _ = fs::create_dir_all(dir);
    }

    paths
}

fn default_windows_root() -> (PathBuf, bool) {
    let program_data = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".to_string());
    let primary = PathBuf::from(program_data).join("WildanFaceAttendance");
    if can_write_dir(&primary) {
        return (primary, false);
    }
    let local_app = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("TEMP"))
        .unwrap_or_else(|_| ".".to_string());
    let fallback = PathBuf::from(local_app).join("WildanFaceAttendance");
    let _ = fs::create_dir_all(&fallback);
    (fallback, true)
}

pub fn dir_size_bytes(dir: &Path) -> u64 {
    let mut total = 0u64;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                total += dir_size_bytes(&p);
            } else if let Ok(meta) = p.metadata() {
                total += meta.len();
            }
        }
    }
    total
}

pub fn free_disk_bytes(path: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut free_avail: u64 = 0;
        let mut total: u64 = 0;
        let mut total_free: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(wide.as_ptr(), &mut free_avail, &mut total, &mut total_free)
        };
        if ok != 0 {
            Some(free_avail)
        } else {
            None
        }
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

pub fn current_process_ram_bytes() -> u64 {
    #[cfg(windows)]
    {
        use std::mem::size_of;
        use windows_sys::Win32::System::ProcessStatus::{
            K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
        };
        use windows_sys::Win32::System::Threading::GetCurrentProcess;
        let mut pmc = PROCESS_MEMORY_COUNTERS {
            cb: size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            PageFaultCount: 0,
            PeakWorkingSetSize: 0,
            WorkingSetSize: 0,
            QuotaPeakPagedPoolUsage: 0,
            QuotaPagedPoolUsage: 0,
            QuotaPeakNonPagedPoolUsage: 0,
            QuotaNonPagedPoolUsage: 0,
            PagefileUsage: 0,
            PeakPagefileUsage: 0,
        };
        let ok = unsafe {
            K32GetProcessMemoryInfo(GetCurrentProcess(), &mut pmc, pmc.cb)
        };
        if ok != 0 {
            pmc.WorkingSetSize as u64
        } else {
            0
        }
    }
    #[cfg(not(windows))]
    {
        0
    }
}
