use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use rand::rngs::OsRng;
use rand::RngCore;
use scrypt::{scrypt, Params as ScryptParams};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use zeroize::Zeroize;

const VAULT_FILE: &str = "keys.vault.json";
const BACKUP_MAGIC_DPAPI: &[u8; 8] = b"WFABKP01";
const BACKUP_MAGIC_PASS: &[u8; 8] = b"WFABKP02";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredVault {
    version: u32,
    method: String,
    bio_key_enc: String,
    backup_key_enc: String,
    created_at: String,
}

pub struct KeyManager {
    vault_path: PathBuf,
    bio_key: [u8; 32],
    backup_key: [u8; 32],
    pub dpapi_available: bool,
}

impl Drop for KeyManager {
    fn drop(&mut self) {
        self.bio_key.zeroize();
        self.backup_key.zeroize();
    }
}

#[cfg(windows)]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: plain.len() as u32,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &mut in_blob,
            ptr::null(),
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 {
        return Err("Windows DPAPI CryptProtectData gagal.".to_string());
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let vec = slice.to_vec();
    unsafe { LocalFree(out_blob.pbData as _) };
    Ok(vec)
}

#[cfg(windows)]
fn dpapi_unprotect(enc: &[u8]) -> Result<Vec<u8>, String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };

    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: enc.len() as u32,
        pbData: enc.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &mut in_blob,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 {
        return Err("Windows DPAPI CryptUnprotectData gagal.".to_string());
    }
    let slice = unsafe { std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize) };
    let vec = slice.to_vec();
    unsafe { LocalFree(out_blob.pbData as _) };
    Ok(vec)
}

#[cfg(not(windows))]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    Ok(plain.to_vec())
}

#[cfg(not(windows))]
fn dpapi_unprotect(enc: &[u8]) -> Result<Vec<u8>, String> {
    Ok(enc.to_vec())
}

impl KeyManager {
    pub fn load_or_create(config_dir: &Path) -> Result<Self, String> {
        let _ = fs::create_dir_all(config_dir);
        let vault_path = config_dir.join(VAULT_FILE);

        if vault_path.exists() {
            let text = fs::read_to_string(&vault_path).map_err(|e| e.to_string())?;
            let vault: StoredVault = serde_json::from_str(&text).map_err(|e| e.to_string())?;
            let bio_raw = B64.decode(&vault.bio_key_enc).map_err(|e| e.to_string())?;
            let bkp_raw = B64.decode(&vault.backup_key_enc).map_err(|e| e.to_string())?;
            let bio_dec = dpapi_unprotect(&bio_raw)?;
            let bkp_dec = dpapi_unprotect(&bkp_raw)?;
            if bio_dec.len() != 32 || bkp_dec.len() != 32 {
                return Err("Panjang kunci enkripsi tidak valid.".to_string());
            }
            let mut bio_key = [0u8; 32];
            let mut backup_key = [0u8; 32];
            bio_key.copy_from_slice(&bio_dec);
            backup_key.copy_from_slice(&bkp_dec);
            return Ok(Self {
                vault_path,
                bio_key,
                backup_key,
                dpapi_available: vault.method == "dpapi",
            });
        }

        let mut bio_key = [0u8; 32];
        let mut backup_key = [0u8; 32];
        OsRng.fill_bytes(&mut bio_key);
        OsRng.fill_bytes(&mut backup_key);

        let bio_enc = dpapi_protect(&bio_key)?;
        let bkp_enc = dpapi_protect(&backup_key)?;

        let vault = StoredVault {
            version: 1,
            method: if cfg!(windows) { "dpapi" } else { "dev" }.to_string(),
            bio_key_enc: B64.encode(&bio_enc),
            backup_key_enc: B64.encode(&bkp_enc),
            created_at: chrono::Utc::now().to_rfc3339(),
        };
        fs::write(
            &vault_path,
            serde_json::to_string_pretty(&vault).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;

        Ok(Self {
            vault_path,
            bio_key,
            backup_key,
            dpapi_available: cfg!(windows),
        })
    }

    #[allow(dead_code)]
    pub fn vault_path(&self) -> &Path {
        &self.vault_path
    }

    fn encrypt_bytes(plain: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, String> {
        let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
        let mut nonce_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ct = cipher
            .encrypt(nonce, plain)
            .map_err(|_| "Enkripsi AES-256-GCM gagal.".to_string())?;
        let mut out = Vec::with_capacity(1 + 12 + ct.len());
        out.push(1u8); // envelope version
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ct);
        Ok(out)
    }

    fn decrypt_bytes(blob: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, String> {
        if blob.len() < 1 + 12 + 16 || blob[0] != 1 {
            return Err("Format envelope enkripsi tidak valid.".to_string());
        }
        let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
        let nonce = Nonce::from_slice(&blob[1..13]);
        cipher
            .decrypt(nonce, &blob[13..])
            .map_err(|_| "Dekripsi gagal (kunci salah atau data telah diubah).".to_string())
    }

    pub fn encrypt_embedding(&self, embedding: &[f32]) -> Result<Vec<u8>, String> {
        let mut plain = Vec::with_capacity(embedding.len() * 4);
        for v in embedding {
            plain.extend_from_slice(&v.to_le_bytes());
        }
        Self::encrypt_bytes(&plain, &self.bio_key)
    }

    pub fn decrypt_embedding(&self, blob: &[u8]) -> Result<Vec<f32>, String> {
        let plain = Self::decrypt_bytes(blob, &self.bio_key)?;
        if plain.len() % 4 != 0 {
            return Err("Panjang template biometrik tidak valid.".to_string());
        }
        let mut out = Vec::with_capacity(plain.len() / 4);
        for chunk in plain.chunks_exact(4) {
            out.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
        }
        Ok(out)
    }

    pub fn encrypt_backup(&self, plain: &[u8], custom_password: Option<&str>) -> Result<Vec<u8>, String> {
        if let Some(pw) = custom_password {
            if pw.len() >= 6 {
                let mut salt = [0u8; 16];
                OsRng.fill_bytes(&mut salt);
                let mut derived = [0u8; 32];
                let params = ScryptParams::new(14, 8, 1, 32).map_err(|e| e.to_string())?;
                scrypt(pw.as_bytes(), &salt, &params, &mut derived).map_err(|e| e.to_string())?;
                let body = Self::encrypt_bytes(plain, &derived)?;
                derived.zeroize();
                let mut out = Vec::with_capacity(8 + 16 + body.len());
                out.extend_from_slice(BACKUP_MAGIC_PASS);
                out.extend_from_slice(&salt);
                out.extend_from_slice(&body);
                return Ok(out);
            }
        }
        let body = Self::encrypt_bytes(plain, &self.backup_key)?;
        let mut out = Vec::with_capacity(8 + body.len());
        out.extend_from_slice(BACKUP_MAGIC_DPAPI);
        out.extend_from_slice(&body);
        Ok(out)
    }

    pub fn decrypt_backup(&self, payload: &[u8], custom_password: Option<&str>) -> Result<Vec<u8>, String> {
        if payload.len() < 8 {
            return Err("File backup rusak atau terlalu kecil.".to_string());
        }
        let magic = &payload[0..8];
        if magic == BACKUP_MAGIC_DPAPI {
            return Self::decrypt_bytes(&payload[8..], &self.backup_key);
        }
        if magic == BACKUP_MAGIC_PASS {
            let pw = custom_password.ok_or_else(|| "File backup ini dilindungi kata sandi backup.".to_string())?;
            if payload.len() < 24 {
                return Err("File backup tidak lengkap.".to_string());
            }
            let salt = &payload[8..24];
            let mut derived = [0u8; 32];
            let params = ScryptParams::new(14, 8, 1, 32).map_err(|e| e.to_string())?;
            scrypt(pw.as_bytes(), salt, &params, &mut derived).map_err(|e| e.to_string())?;
            let res = Self::decrypt_bytes(&payload[24..], &derived);
            derived.zeroize();
            return res;
        }
        Err("Format file backup tidak dikenali.".to_string())
    }
}

pub fn validate_password_strength(pw: &str) -> Result<(), String> {
    if pw.len() < 8 {
        return Err("Kata sandi minimal 8 karakter.".to_string());
    }
    let has_alpha = pw.chars().any(|c| c.is_ascii_alphabetic());
    let has_digit = pw.chars().any(|c| c.is_ascii_digit());
    if !has_alpha || !has_digit {
        return Err("Kata sandi harus mengandung huruf dan angka.".to_string());
    }
    Ok(())
}

/// Argon2id tuned for responsive login on 2-core Celeron N3050 / 2 GB RAM (32 MiB, t=2, p=1)
pub fn hash_password(pw: &str) -> Result<String, String> {
    validate_password_strength(pw)?;
    let salt = SaltString::generate(&mut OsRng);
    let params = Params::new(32 * 1024, 2, 1, Some(32)).map_err(|e| e.to_string())?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    argon2
        .hash_password(pw.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(pw: &str, encoded_hash: &str) -> bool {
    let parsed = match PasswordHash::new(encoded_hash) {
        Ok(p) => p,
        Err(_) => return false,
    };
    Argon2::default()
        .verify_password(pw.as_bytes(), &parsed)
        .is_ok()
}
