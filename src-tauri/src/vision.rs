use crate::logger;
use crate::types::{
    FaceBoundingBox, FaceQualityMetrics, FrameAnalyzeResult, LivenessResult,
    MatchedEmployeeSummary, Point2D, RecognitionResult, LIVENESS_LIMITATION_NOTICE,
};
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use std::path::{Path, PathBuf};
use std::time::Instant;

pub const YUNET_FILE: &str = "face_detection_yunet_2023mar.onnx";
pub const SFACE_FILE: &str = "face_recognition_sface_2021dec.onnx";
pub const SFACE_MODEL_VERSION: &str = "sface-2021dec-v1";

const DET_SIZE: usize = 640;
const REC_SIZE: usize = 112;
const STRIDES: [usize; 3] = [8, 16, 32];

pub const SFACE_REF_LANDMARKS: [(f32, f32); 5] = [
    (38.2946, 51.6963), // right eye
    (73.5318, 51.5014), // left eye
    (56.0252, 71.7366), // nose tip
    (41.5493, 92.3655), // right mouth
    (70.7299, 92.2041), // left mouth
];

#[derive(Clone)]
pub struct CachedTemplate {
    pub employee_id: i64,
    pub employee_code: String,
    pub full_name: String,
    pub department: String,
    pub position: String,
    pub embedding: Vec<f32>,
}

pub struct QualityThresholds {
    pub min_face_width_ratio: f32,
    pub min_blur_score: f32,
    pub min_brightness: f32,
    pub max_brightness: f32,
}

#[derive(Default)]
struct LivenessState {
    prev_patch: Option<Vec<f32>>,
    yaw_history: Vec<f32>,
}

impl LivenessState {
    fn reset(&mut self) {
        self.prev_patch = None;
        self.yaw_history.clear();
    }

    fn evaluate(
        &mut self,
        rgba: &[u8],
        w: usize,
        h: usize,
        bbox: &FaceBoundingBox,
        mode: &str,
        challenge_type: Option<&str>,
        challenge_done_hint: bool,
    ) -> LivenessResult {
        let n = 32usize;
        let mut gray = vec![0.0_f32; n * n];
        let mut sum_rg = 0.0_f32;
        let mut sum_rb = 0.0_f32;
        let mut sum_rg2 = 0.0_f32;
        let mut sum_rb2 = 0.0_f32;

        for py in 0..n {
            let sy = ((bbox.y + (py as f32 / n as f32) * bbox.height).round() as isize)
                .clamp(0, h as isize - 1) as usize;
            for px in 0..n {
                let sx = ((bbox.x + (px as f32 / n as f32) * bbox.width).round() as isize)
                    .clamp(0, w as isize - 1) as usize;
                let p = (sy * w + sx) * 4;
                let r = rgba[p] as f32;
                let g = rgba[p + 1] as f32;
                let b = rgba[p + 2] as f32;
                gray[py * n + px] = 0.299 * r + 0.587 * g + 0.114 * b;
                let rg = r - g;
                let rb = r - b;
                sum_rg += rg;
                sum_rb += rb;
                sum_rg2 += rg * rg;
                sum_rb2 += rb * rb;
            }
        }
        let total = (n * n) as f32;
        let var_rg = (sum_rg2 / total - (sum_rg / total).powi(2)).max(0.0);
        let var_rb = (sum_rb2 / total - (sum_rb / total).powi(2)).max(0.0);
        let chroma_var = ((var_rg + var_rb) * 0.5).sqrt();

        let mut hf_sum = 0.0_f32;
        let mut hf_cnt = 0usize;
        for py in 1..(n - 1) {
            for px in 1..(n - 1) {
                let i = py * n + px;
                hf_sum += (gray[i + 1] - gray[i - 1]).abs() + (gray[i + n] - gray[i - n]).abs();
                hf_cnt += 1;
            }
        }
        let hf_energy = if hf_cnt > 0 { hf_sum / hf_cnt as f32 } else { 0.0 };

        let motion_delta = if let Some(prev) = &self.prev_patch {
            if prev.len() == gray.len() {
                gray.iter()
                    .zip(prev.iter())
                    .map(|(a, b)| (a - b).abs())
                    .sum::<f32>()
                    / gray.len() as f32
            } else {
                0.0
            }
        } else {
            0.0
        };
        self.prev_patch = Some(gray);

        let yaw = estimate_yaw_ratio(&bbox.landmarks);
        self.yaw_history.push(yaw);
        if self.yaw_history.len() > 12 {
            self.yaw_history.remove(0);
        }

        let chroma_score = (chroma_var / 14.0).clamp(0.0, 1.0);
        let texture_score = (hf_energy / 18.0).clamp(0.0, 1.0);
        let motion_score = if motion_delta > 0.25 {
            (motion_delta / 4.0).min(1.0)
        } else {
            0.2
        };
        let passive_score =
            ((chroma_score * 0.4 + texture_score * 0.35 + motion_score * 0.25) * 1000.0).round()
                / 1000.0;
        let passive_ok = passive_score >= 0.48 && chroma_var >= 4.0;

        if mode == "PASSIVE" {
            return LivenessResult {
                passed: passive_ok,
                mode: mode.to_string(),
                passive_score,
                motion_delta: (motion_delta * 100.0).round() / 100.0,
                challenge_type: None,
                challenge_completed: None,
                reason: if passive_ok {
                    "Pemeriksaan pasif (warna, tekstur, gerakan mikro) memenuhi ambang.".to_string()
                } else {
                    "Citra tampak terlalu datar/statis atau kurang variasi warna alami.".to_string()
                },
                limitation_notice: LIVENESS_LIMITATION_NOTICE.to_string(),
            };
        }

        let ctype = challenge_type.unwrap_or("TURN_LEFT");
        let mut completed = challenge_done_hint;
        if !completed && !self.yaw_history.is_empty() {
            let min_y = self.yaw_history.iter().cloned().fold(f32::INFINITY, f32::min);
            let max_y = self.yaw_history.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
            let range = max_y - min_y;
            if ctype == "TURN_LEFT" && (yaw < -0.16 || (range > 0.22 && min_y < -0.12)) {
                completed = true;
            } else if ctype == "TURN_RIGHT" && (yaw > 0.16 || (range > 0.22 && max_y > 0.12)) {
                completed = true;
            } else if ctype == "BLINK" && motion_delta > 2.2 {
                completed = true;
            }
        }

        let passed = if mode == "ACTIVE_CHALLENGE" {
            completed
        } else {
            passive_ok && completed
        };

        let reason = if passed {
            format!("Verifikasi keaslian ({ctype}) berhasil.")
        } else if mode != "ACTIVE_CHALLENGE" && !passive_ok {
            "Citra tampak terlalu datar/statis atau kurang variasi warna alami.".to_string()
        } else {
            format!("Silakan selesaikan tantangan aktif ({ctype}) di depan kamera.")
        };

        LivenessResult {
            passed,
            mode: mode.to_string(),
            passive_score,
            motion_delta: (motion_delta * 100.0).round() / 100.0,
            challenge_type: Some(ctype.to_string()),
            challenge_completed: Some(completed),
            reason,
            limitation_notice: LIVENESS_LIMITATION_NOTICE.to_string(),
        }
    }
}

pub struct VisionEngine {
    models_dir: PathBuf,
    runtime_dir: PathBuf,
    ort_env: Option<ort::environment::Environment>,
    detector: Option<Session>,
    recognizer: Option<Session>,
    det_input_name: String,
    rec_input_name: String,
    rec_output_name: String,
    // Pre-allocated reusable buffers (eliminates per-frame heap spikes on 2 GB RAM)
    det_buf: Vec<f32>,
    rec_buf: Vec<f32>,
    templates: Vec<CachedTemplate>,
    liveness: LivenessState,
    pub last_error: Option<String>,
}

impl VisionEngine {
    pub fn new(models_dir: PathBuf, runtime_dir: PathBuf) -> Self {
        Self {
            models_dir,
            runtime_dir,
            ort_env: None,
            detector: None,
            recognizer: None,
            det_input_name: "input".to_string(),
            rec_input_name: "data".to_string(),
            rec_output_name: "fc1".to_string(),
            det_buf: Vec::new(),
            rec_buf: Vec::new(),
            templates: Vec::new(),
            liveness: LivenessState::default(),
            last_error: None,
        }
    }

    pub fn is_loaded(&self) -> bool {
        self.detector.is_some() && self.recognizer.is_some()
    }

    pub fn template_count(&self) -> usize {
        self.templates.len()
    }

    pub fn set_templates(&mut self, templates: Vec<CachedTemplate>) {
        self.templates = templates;
    }

    pub fn reset_liveness(&mut self) {
        self.liveness.reset();
    }

    /// Explicitly frees ONNX Runtime sessions and reusable buffers to drop RAM when idle.
    pub fn unload(&mut self) {
        self.detector = None;
        self.recognizer = None;
        self.det_buf = Vec::new();
        self.rec_buf = Vec::new();
        self.liveness.reset();
        logger::info("VisionEngine", "ONNX models unloaded to reclaim RAM", None);
    }

    pub fn ensure_loaded(&mut self) -> Result<(), String> {
        if self.is_loaded() {
            return Ok(());
        }
        let dll_path = self.runtime_dir.join("onnxruntime.dll");
        if self.ort_env.is_none() {
            if !dll_path.exists() {
                let err = format!("onnxruntime.dll tidak ditemukan di {}", dll_path.display());
                self.last_error = Some(err.clone());
                return Err(err);
            }
            let env = ort::init_from(&dll_path)
                .map_err(|e| format!("Gagal inisialisasi ORT DLL: {e}"))?
                .with_name("WildanFaceAttendance")
                .build()
                .map_err(|e| format!("Gagal membangun ORT environment: {e}"))?;
            self.ort_env = Some(env);
        }
        let env = self.ort_env.as_ref().unwrap();

        let yunet_path = self.models_dir.join(YUNET_FILE);
        let sface_path = self.models_dir.join(SFACE_FILE);
        if !yunet_path.exists() || !sface_path.exists() {
            let err = "File model ONNX (YuNet/SFace) tidak ditemukan.".to_string();
            self.last_error = Some(err.clone());
            return Err(err);
        }

        let t0 = Instant::now();
        // Low-spec CPU policy: intra=1, inter=1, single session per model
        let det = Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(1)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_file(&yunet_path)
            .map_err(|e| format!("Gagal memuat model YuNet: {e}"))?;

        let rec = Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(1)
            .map_err(|e| e.to_string())?
            .with_inter_threads(1)
            .map_err(|e| e.to_string())?
            .commit_from_file(&sface_path)
            .map_err(|e| format!("Gagal memuat model SFace: {e}"))?;

        self.det_input_name = det
            .inputs()
            .first()
            .map(|i| i.name().to_string())
            .unwrap_or_else(|| "input".to_string());
        self.rec_input_name = rec
            .inputs()
            .first()
            .map(|i| i.name().to_string())
            .unwrap_or_else(|| "data".to_string());
        self.rec_output_name = rec
            .outputs()
            .first()
            .map(|o| o.name().to_string())
            .unwrap_or_else(|| "fc1".to_string());

        self.det_buf = vec![0.0_f32; 3 * DET_SIZE * DET_SIZE];
        self.rec_buf = vec![0.0_f32; 3 * REC_SIZE * REC_SIZE];
        self.detector = Some(det);
        self.recognizer = Some(rec);
        self.last_error = None;

        logger::info(
            "VisionEngine",
            "ONNX models lazy-loaded (CPU, threads=1)",
            Some(serde_json::json!({
                "loadMs": t0.elapsed().as_millis() as u64,
                "yunet": yunet_path.file_name().and_then(|s| s.to_str()),
                "sface": sface_path.file_name().and_then(|s| s.to_str()),
            })),
        );
        Ok(())
    }

    pub fn detect_faces(
        &mut self,
        rgba: &[u8],
        src_w: usize,
        src_h: usize,
        score_thresh: f32,
    ) -> Result<Vec<FaceBoundingBox>, String> {
        self.ensure_loaded()?;

        // Letterbox into pre-allocated BGR NCHW buffer
        self.det_buf.fill(0.0);
        let scale = (DET_SIZE as f32 / src_w as f32).min(DET_SIZE as f32 / src_h as f32);
        let rw = (src_w as f32 * scale).round() as usize;
        let rh = (src_h as f32 * scale).round() as usize;
        let pad_x = (DET_SIZE - rw) / 2;
        let pad_y = (DET_SIZE - rh) / 2;
        let plane = DET_SIZE * DET_SIZE;

        for y in 0..rh {
            let sy = ((y as f32 / scale) as usize).min(src_h - 1);
            let dst_row = (y + pad_y) * DET_SIZE;
            let src_row = sy * src_w;
            for x in 0..rw {
                let sx = ((x as f32 / scale) as usize).min(src_w - 1);
                let p = (src_row + sx) * 4;
                let idx = dst_row + x + pad_x;
                self.det_buf[idx] = rgba[p + 2] as f32; // B
                self.det_buf[plane + idx] = rgba[p + 1] as f32; // G
                self.det_buf[2 * plane + idx] = rgba[p] as f32; // R
            }
        }

        let input_tensor = Tensor::from_array(([1usize, 3, DET_SIZE, DET_SIZE], self.det_buf.clone()))
            .map_err(|e| e.to_string())?;
        let det = self.detector.as_mut().unwrap();
        let outputs = det
            .run(ort::inputs![self.det_input_name.as_str() => input_tensor])
            .map_err(|e| format!("Inferensi YuNet gagal: {e}"))?;

        let mut candidates: Vec<FaceBoundingBox> = Vec::new();
        for stride in STRIDES {
            let cls_key = format!("cls_{stride}");
            let obj_key = format!("obj_{stride}");
            let bbox_key = format!("bbox_{stride}");
            let kps_key = format!("kps_{stride}");

            let Some(cls_val) = outputs.get(&cls_key) else { continue };
            let Some(obj_val) = outputs.get(&obj_key) else { continue };
            let Some(bbox_val) = outputs.get(&bbox_key) else { continue };
            let Some(kps_val) = outputs.get(&kps_key) else { continue };

            let (_, cls) = cls_val.try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            let (_, obj) = obj_val.try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            let (_, bbox) = bbox_val.try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            let (_, kps) = kps_val.try_extract_tensor::<f32>().map_err(|e| e.to_string())?;

            let cols = DET_SIZE / stride;
            let rows = DET_SIZE / stride;
            let sf = stride as f32;

            for r in 0..rows {
                for c in 0..cols {
                    let i = r * cols + c;
                    let cls_s = cls[i].clamp(0.0, 1.0);
                    let obj_s = obj[i].clamp(0.0, 1.0);
                    let score = (cls_s * obj_s).sqrt();
                    if score < score_thresh {
                        continue;
                    }
                    let bo = i * 4;
                    let cx = (c as f32 + bbox[bo]) * sf;
                    let cy = (r as f32 + bbox[bo + 1]) * sf;
                    let bw = bbox[bo + 2].exp() * sf;
                    let bh = bbox[bo + 3].exp() * sf;
                    let x1 = (cx - bw * 0.5 - pad_x as f32) / scale;
                    let y1 = (cy - bh * 0.5 - pad_y as f32) / scale;

                    let ko = i * 10;
                    let mut landmarks = Vec::with_capacity(5);
                    for n in 0..5 {
                        landmarks.push(Point2D {
                            x: ((c as f32 + kps[ko + n * 2]) * sf - pad_x as f32) / scale,
                            y: ((r as f32 + kps[ko + n * 2 + 1]) * sf - pad_y as f32) / scale,
                        });
                    }
                    candidates.push(FaceBoundingBox {
                        x: x1,
                        y: y1,
                        width: bw / scale,
                        height: bh / scale,
                        score,
                        landmarks,
                    });
                }
            }
        }
        Ok(nms(candidates, 0.3, 10))
    }

    pub fn extract_embedding(
        &mut self,
        rgba: &[u8],
        src_w: usize,
        src_h: usize,
        face: &FaceBoundingBox,
    ) -> Result<Vec<f32>, String> {
        self.ensure_loaded()?;
        warp_face_to_bgr_nchw(rgba, src_w, src_h, &face.landmarks, &mut self.rec_buf);

        let tensor = Tensor::from_array(([1usize, 3, REC_SIZE, REC_SIZE], self.rec_buf.clone()))
            .map_err(|e| e.to_string())?;
        let rec = self.recognizer.as_mut().unwrap();
        let outputs = rec
            .run(ort::inputs![self.rec_input_name.as_str() => tensor])
            .map_err(|e| format!("Inferensi SFace gagal: {e}"))?;
        let out_val = outputs
            .get(&self.rec_output_name)
            .ok_or_else(|| "Output embedding SFace kosong.".to_string())?;
        let (_, data) = out_val.try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        Ok(l2_normalize(data))
    }

    pub fn match_embedding(
        &self,
        embedding: &[f32],
        threshold: f32,
        exclude_employee_id: Option<i64>,
    ) -> (Option<MatchedEmployeeSummary>, f32) {
        let mut best_sim = -1.0_f32;
        let mut best: Option<&CachedTemplate> = None;
        for tpl in &self.templates {
            if exclude_employee_id == Some(tpl.employee_id) {
                continue;
            }
            let sim = cosine_similarity(embedding, &tpl.embedding);
            if sim > best_sim {
                best_sim = sim;
                best = Some(tpl);
            }
        }
        let rounded = if best_sim >= 0.0 {
            (best_sim * 10000.0).round() / 10000.0
        } else {
            0.0
        };
        if let Some(tpl) = best {
            if best_sim >= threshold {
                return (
                    Some(MatchedEmployeeSummary {
                        id: tpl.employee_id,
                        employee_code: tpl.employee_code.clone(),
                        full_name: tpl.full_name.clone(),
                        department: tpl.department.clone(),
                        position: tpl.position.clone(),
                    }),
                    rounded,
                );
            }
        }
        (None, rounded)
    }

    pub fn analyze_for_enrollment(
        &mut self,
        rgba: &[u8],
        width: usize,
        height: usize,
        q: &QualityThresholds,
    ) -> FrameAnalyzeResult {
        let start = Instant::now();
        let faces = match self.detect_faces(rgba, width, height, 0.7) {
            Ok(f) => f,
            Err(e) => {
                return FrameAnalyzeResult {
                    state: "PROCESSING_ERROR".to_string(),
                    face_count: 0,
                    bbox: None,
                    quality: None,
                    liveness: None,
                    embedding: None,
                    latency_ms: start.elapsed().as_millis() as u64,
                    message: e,
                }
            }
        };
        if faces.is_empty() {
            return FrameAnalyzeResult {
                state: "NO_FACE".to_string(),
                face_count: 0,
                bbox: None,
                quality: None,
                liveness: None,
                embedding: None,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Wajah tidak terdeteksi".to_string(),
            };
        }
        if faces.len() > 1 {
            return FrameAnalyzeResult {
                state: "MULTIPLE_FACES".to_string(),
                face_count: faces.len(),
                bbox: Some(faces[0].clone()),
                quality: None,
                liveness: None,
                embedding: None,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Terdeteksi lebih dari satu wajah".to_string(),
            };
        }

        let face = &faces[0];
        let quality = evaluate_face_quality(rgba, width, height, face, q);
        if quality.face_width_ratio < q.min_face_width_ratio {
            return FrameAnalyzeResult {
                state: "FACE_TOO_SMALL".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: None,
                embedding: None,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Wajah terlalu jauh dari kamera".to_string(),
            };
        }
        if !quality.ok {
            let msg = quality.issues.first().cloned().unwrap_or_else(|| "Kualitas gambar rendah".to_string());
            return FrameAnalyzeResult {
                state: "LOW_IMAGE_QUALITY".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: None,
                embedding: None,
                latency_ms: start.elapsed().as_millis() as u64,
                message: msg,
            };
        }

        match self.extract_embedding(rgba, width, height, face) {
            Ok(emb) => FrameAnalyzeResult {
                state: "MATCH_FOUND".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: None,
                embedding: Some(emb),
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Sampel wajah memenuhi syarat kualitas.".to_string(),
            },
            Err(e) => FrameAnalyzeResult {
                state: "PROCESSING_ERROR".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: None,
                embedding: None,
                latency_ms: start.elapsed().as_millis() as u64,
                message: e,
            },
        }
    }

    pub fn recognize_frame(
        &mut self,
        rgba: &[u8],
        width: usize,
        height: usize,
        threshold: f32,
        liveness_mode: &str,
        q: &QualityThresholds,
        challenge_type: Option<&str>,
        challenge_done_hint: bool,
    ) -> RecognitionResult {
        let start = Instant::now();
        let faces = match self.detect_faces(rgba, width, height, 0.65) {
            Ok(f) => f,
            Err(e) => {
                return RecognitionResult {
                    state: "PROCESSING_ERROR".to_string(),
                    face_count: 0,
                    bbox: None,
                    quality: None,
                    liveness: None,
                    matched_employee: None,
                    similarity: None,
                    threshold,
                    latency_ms: start.elapsed().as_millis() as u64,
                    message: e,
                }
            }
        };
        if faces.is_empty() {
            self.liveness.reset();
            return RecognitionResult {
                state: "NO_FACE".to_string(),
                face_count: 0,
                bbox: None,
                quality: None,
                liveness: None,
                matched_employee: None,
                similarity: None,
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Wajah tidak terdeteksi".to_string(),
            };
        }
        if faces.len() > 1 {
            return RecognitionResult {
                state: "MULTIPLE_FACES".to_string(),
                face_count: faces.len(),
                bbox: Some(faces[0].clone()),
                quality: None,
                liveness: None,
                matched_employee: None,
                similarity: None,
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Terdeteksi lebih dari satu wajah".to_string(),
            };
        }

        let face = &faces[0];
        let quality = evaluate_face_quality(rgba, width, height, face, q);
        if quality.face_width_ratio < q.min_face_width_ratio {
            return RecognitionResult {
                state: "FACE_TOO_SMALL".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: None,
                matched_employee: None,
                similarity: None,
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Wajah terlalu jauh dari kamera".to_string(),
            };
        }
        if !quality.ok {
            let msg = quality.issues.first().cloned().unwrap_or_else(|| "Kualitas gambar rendah".to_string());
            return RecognitionResult {
                state: "LOW_IMAGE_QUALITY".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: None,
                matched_employee: None,
                similarity: None,
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: msg,
            };
        }

        let liveness = self.liveness.evaluate(
            rgba,
            width,
            height,
            face,
            liveness_mode,
            challenge_type,
            challenge_done_hint,
        );
        if !liveness.passed {
            let reason = liveness.reason.clone();
            return RecognitionResult {
                state: "LIVENESS_FAILED".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: Some(liveness),
                matched_employee: None,
                similarity: None,
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: reason,
            };
        }

        let emb = match self.extract_embedding(rgba, width, height, face) {
            Ok(v) => v,
            Err(e) => {
                return RecognitionResult {
                    state: "PROCESSING_ERROR".to_string(),
                    face_count: 1,
                    bbox: Some(face.clone()),
                    quality: Some(quality),
                    liveness: Some(liveness),
                    matched_employee: None,
                    similarity: None,
                    threshold,
                    latency_ms: start.elapsed().as_millis() as u64,
                    message: e,
                }
            }
        };

        let (matched, sim) = self.match_embedding(&emb, threshold, None);
        if let Some(emp) = matched {
            RecognitionResult {
                state: "MATCH_FOUND".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: Some(liveness),
                matched_employee: Some(emp),
                similarity: Some(sim),
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Wajah cocok ditemukan".to_string(),
            }
        } else {
            RecognitionResult {
                state: "UNKNOWN_PERSON".to_string(),
                face_count: 1,
                bbox: Some(face.clone()),
                quality: Some(quality),
                liveness: Some(liveness),
                matched_employee: None,
                similarity: Some(sim),
                threshold,
                latency_ms: start.elapsed().as_millis() as u64,
                message: "Wajah tidak dikenali dalam basis data".to_string(),
            }
        }
    }
}

pub fn l2_normalize(vec: &[f32]) -> Vec<f32> {
    let norm = vec.iter().map(|v| v * v).sum::<f32>().sqrt();
    if norm < 1e-12 {
        return vec![0.0; vec.len()];
    }
    vec.iter().map(|v| v / norm).collect()
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    let n = a.len().min(b.len());
    if n == 0 {
        return 0.0;
    }
    let mut dot = 0.0_f32;
    let mut na = 0.0_f32;
    let mut nb = 0.0_f32;
    for i in 0..n {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom < 1e-12 {
        0.0
    } else {
        dot / denom
    }
}

pub fn estimate_yaw_ratio(landmarks: &[Point2D]) -> f32 {
    if landmarks.len() < 3 {
        return 0.0;
    }
    let re = &landmarks[0];
    let le = &landmarks[1];
    let nose = &landmarks[2];
    let mid_x = (re.x + le.x) * 0.5;
    let eye_dist = (le.x - re.x).hypot(le.y - re.y);
    if eye_dist < 1e-4 {
        0.0
    } else {
        (nose.x - mid_x) / eye_dist
    }
}

pub fn estimate_similarity_transform(src: &[Point2D]) -> (f32, f32, f32, f32) {
    let n = src.len().min(5);
    let mut smx = 0.0_f32;
    let mut smy = 0.0_f32;
    let mut dmx = 0.0_f32;
    let mut dmy = 0.0_f32;
    for i in 0..n {
        smx += src[i].x;
        smy += src[i].y;
        dmx += SFACE_REF_LANDMARKS[i].0;
        dmy += SFACE_REF_LANDMARKS[i].1;
    }
    let nf = n as f32;
    smx /= nf;
    smy /= nf;
    dmx /= nf;
    dmy /= nf;

    let mut denom = 0.0_f32;
    let mut na = 0.0_f32;
    let mut nb = 0.0_f32;
    for i in 0..n {
        let sx = src[i].x - smx;
        let sy = src[i].y - smy;
        let dx = SFACE_REF_LANDMARKS[i].0 - dmx;
        let dy = SFACE_REF_LANDMARKS[i].1 - dmy;
        denom += sx * sx + sy * sy;
        na += sx * dx + sy * dy;
        nb += sx * dy - sy * dx;
    }
    if denom < 1e-8 {
        return (1.0, 0.0, dmx - smx, dmy - smy);
    }
    let a = na / denom;
    let b = nb / denom;
    let tx = dmx - (a * smx - b * smy);
    let ty = dmy - (b * smx + a * smy);
    (a, b, tx, ty)
}

pub fn warp_face_to_bgr_nchw(
    rgba: &[u8],
    src_w: usize,
    src_h: usize,
    landmarks: &[Point2D],
    out: &mut [f32],
) {
    let (a, b, tx, ty) = estimate_similarity_transform(landmarks);
    let det = (a * a + b * b).max(1e-10);
    let inv_a = a / det;
    let inv_b = b / det;
    let plane = REC_SIZE * REC_SIZE;

    for dy in 0..REC_SIZE {
        let ry = dy as f32 - ty;
        for dx in 0..REC_SIZE {
            let rx = dx as f32 - tx;
            let sx = inv_a * rx + inv_b * ry;
            let sy = -inv_b * rx + inv_a * ry;
            let idx = dy * REC_SIZE + dx;

            if sx < 0.0 || sy < 0.0 || sx >= (src_w - 1) as f32 || sy >= (src_h - 1) as f32 {
                let cx = (sx.round() as isize).clamp(0, src_w as isize - 1) as usize;
                let cy = (sy.round() as isize).clamp(0, src_h as isize - 1) as usize;
                let p = (cy * src_w + cx) * 4;
                out[idx] = rgba[p + 2] as f32;
                out[plane + idx] = rgba[p + 1] as f32;
                out[2 * plane + idx] = rgba[p] as f32;
                continue;
            }

            let x0 = sx.floor() as usize;
            let y0 = sy.floor() as usize;
            let fx = sx - x0 as f32;
            let fy = sy - y0 as f32;
            let w00 = (1.0 - fx) * (1.0 - fy);
            let w10 = fx * (1.0 - fy);
            let w01 = (1.0 - fx) * fy;
            let w11 = fx * fy;

            let p00 = (y0 * src_w + x0) * 4;
            let p10 = (y0 * src_w + x0 + 1) * 4;
            let p01 = ((y0 + 1) * src_w + x0) * 4;
            let p11 = ((y0 + 1) * src_w + x0 + 1) * 4;

            let r = rgba[p00] as f32 * w00 + rgba[p10] as f32 * w10 + rgba[p01] as f32 * w01 + rgba[p11] as f32 * w11;
            let g = rgba[p00 + 1] as f32 * w00 + rgba[p10 + 1] as f32 * w10 + rgba[p01 + 1] as f32 * w01 + rgba[p11 + 1] as f32 * w11;
            let bl = rgba[p00 + 2] as f32 * w00 + rgba[p10 + 2] as f32 * w10 + rgba[p01 + 2] as f32 * w01 + rgba[p11 + 2] as f32 * w11;

            out[idx] = bl;
            out[plane + idx] = g;
            out[2 * plane + idx] = r;
        }
    }
}

pub fn evaluate_face_quality(
    rgba: &[u8],
    frame_w: usize,
    frame_h: usize,
    bbox: &FaceBoundingBox,
    q: &QualityThresholds,
) -> FaceQualityMetrics {
    let x0 = (bbox.x.floor() as isize).clamp(0, frame_w as isize - 1) as usize;
    let y0 = (bbox.y.floor() as isize).clamp(0, frame_h as isize - 1) as usize;
    let x1 = (bbox.x + bbox.width).ceil().clamp(0.0, (frame_w - 1) as f32) as usize;
    let y1 = (bbox.y + bbox.height).ceil().clamp(0.0, (frame_h - 1) as f32) as usize;
    let rw = x1.saturating_sub(x0).max(1);
    let rh = y1.saturating_sub(y0).max(1);
    let step = (rw.max(rh) / 80).max(1);
    let gw = (rw / step).max(3);
    let gh = (rh / step).max(3);
    let mut gray = vec![0.0_f32; gw * gh];
    let mut lum_sum = 0.0_f32;

    for gy in 0..gh {
        let py = (y0 + gy * step).min(frame_h - 1);
        for gx in 0..gw {
            let px = (x0 + gx * step).min(frame_w - 1);
            let p = (py * frame_w + px) * 4;
            let lum = 0.299 * rgba[p] as f32 + 0.587 * rgba[p + 1] as f32 + 0.114 * rgba[p + 2] as f32;
            gray[gy * gw + gx] = lum;
            lum_sum += lum;
        }
    }
    let brightness = lum_sum / (gw * gh) as f32;

    let mut lap_sum = 0.0_f32;
    let mut lap_sq = 0.0_f32;
    let mut cnt = 0usize;
    for gy in 1..(gh - 1) {
        for gx in 1..(gw - 1) {
            let i = gy * gw + gx;
            let lap = gray[i - gw] + gray[i + gw] + gray[i - 1] + gray[i + 1] - 4.0 * gray[i];
            lap_sum += lap;
            lap_sq += lap * lap;
            cnt += 1;
        }
    }
    let mean = if cnt > 0 { lap_sum / cnt as f32 } else { 0.0 };
    let blur_score = if cnt > 0 { lap_sq / cnt as f32 - mean * mean } else { 0.0 };
    let face_width_ratio = bbox.width / frame_w.max(1) as f32;
    let yaw_ratio = estimate_yaw_ratio(&bbox.landmarks);

    let mut issues = Vec::new();
    if face_width_ratio < q.min_face_width_ratio {
        issues.push("Wajah terlalu jauh dari kamera.".to_string());
    }
    if bbox.x < -bbox.width * 0.12
        || bbox.y < -bbox.height * 0.12
        || bbox.x + bbox.width > frame_w as f32 + bbox.width * 0.12
        || bbox.y + bbox.height > frame_h as f32 + bbox.height * 0.12
    {
        issues.push("Posisi wajah terpotong di tepi bingkai kamera.".to_string());
    }
    if brightness < q.min_brightness {
        issues.push("Pencahayaan terlalu gelap.".to_string());
    } else if brightness > q.max_brightness {
        issues.push("Pencahayaan terlalu terang (overexposed).".to_string());
    }
    if blur_score < q.min_blur_score {
        issues.push("Gambar wajah buram / kurang fokus.".to_string());
    }

    FaceQualityMetrics {
        brightness: (brightness * 10.0).round() / 10.0,
        blur_score: (blur_score * 10.0).round() / 10.0,
        face_width_ratio: (face_width_ratio * 1000.0).round() / 1000.0,
        yaw_ratio: (yaw_ratio * 1000.0).round() / 1000.0,
        ok: issues.is_empty(),
        issues,
    }
}

pub fn iou(a: &FaceBoundingBox, b: &FaceBoundingBox) -> f32 {
    let x1 = a.x.max(b.x);
    let y1 = a.y.max(b.y);
    let x2 = (a.x + a.width).min(b.x + b.width);
    let y2 = (a.y + a.height).min(b.y + b.height);
    let iw = (x2 - x1).max(0.0);
    let ih = (y2 - y1).max(0.0);
    let inter = iw * ih;
    if inter <= 0.0 {
        return 0.0;
    }
    let union = a.width * a.height + b.width * b.height - inter;
    if union > 0.0 { inter / union } else { 0.0 }
}

pub fn nms(mut boxes: Vec<FaceBoundingBox>, iou_thresh: f32, top_k: usize) -> Vec<FaceBoundingBox> {
    boxes.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    let mut kept: Vec<FaceBoundingBox> = Vec::new();
    for b in boxes {
        if kept.iter().all(|p| iou(&b, p) <= iou_thresh) {
            kept.push(b);
            if kept.len() >= top_k {
                break;
            }
        }
    }
    kept
}

#[allow(dead_code)]
pub fn verify_models_exist(models_dir: &Path) -> bool {
    models_dir.join(YUNET_FILE).exists() && models_dir.join(SFACE_FILE).exists()
}
