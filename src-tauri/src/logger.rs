use chrono::Utc;
use once_cell::sync::OnceCell;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

const MAX_LOG_BYTES: u64 = 3 * 1024 * 1024; // 3 MB rotation for low-spec storage

const SENSITIVE_KEYS: &[&str] = &[
    "password",
    "passwordHash",
    "password_hash",
    "newPassword",
    "currentPassword",
    "embedding",
    "encryptedEmbedding",
    "encrypted_embedding",
    "key",
    "dbKey",
    "bioKey",
    "backupKey",
    "token",
    "pin",
    "secret",
    "photoDataUrl",
];

static LOG_PATH: OnceCell<Mutex<PathBuf>> = OnceCell::new();

pub fn init(logs_dir: PathBuf) {
    let _ = fs::create_dir_all(&logs_dir);
    let _ = LOG_PATH.set(Mutex::new(logs_dir.join("app.log")));
}

fn redact(val: Value) -> Value {
    match val {
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                if SENSITIVE_KEYS.iter().any(|s| *s == k) {
                    out.insert(k, Value::String("[REDACTED]".to_string()));
                } else {
                    out.insert(k, redact(v));
                }
            }
            Value::Object(out)
        }
        Value::Array(arr) => {
            if arr.len() > 32 && arr.iter().all(|v| v.is_number()) {
                Value::String(format!("[REDACTED_VECTOR len={}]", arr.len()))
            } else {
                Value::Array(arr.into_iter().take(20).map(redact).collect())
            }
        }
        other => other,
    }
}

pub fn write_log(level: &str, module: &str, message: &str, meta: Option<Value>) {
    let mut obj = serde_json::Map::new();
    obj.insert("ts".to_string(), json!(Utc::now().to_rfc3339()));
    obj.insert("level".to_string(), json!(level));
    obj.insert("module".to_string(), json!(module));
    obj.insert("message".to_string(), json!(message));
    if let Some(m) = meta {
        obj.insert("meta".to_string(), redact(m));
    }
    let line = format!("{}\n", Value::Object(obj));

    if let Some(cell) = LOG_PATH.get() {
        let path = cell.lock();
        if let Ok(meta) = fs::metadata(&*path) {
            if meta.len() >= MAX_LOG_BYTES {
                let rotated = path.with_extension("log.1");
                let _ = fs::remove_file(&rotated);
                let _ = fs::rename(&*path, &rotated);
            }
        }
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&*path) {
            let _ = f.write_all(line.as_bytes());
        }
    }
}

pub fn info(module: &str, message: &str, meta: Option<Value>) {
    write_log("info", module, message, meta);
}

pub fn warn(module: &str, message: &str, meta: Option<Value>) {
    write_log("warn", module, message, meta);
}

pub fn error(module: &str, message: &str, meta: Option<Value>) {
    write_log("error", module, message, meta);
}
