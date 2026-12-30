import type { AttendanceStatus, Language, RecognitionState } from './types';

export const STATUS_LABELS: Record<Language, Record<AttendanceStatus, string>> = {
  id: {
    PRESENT: 'HADIR',
    LATE: 'TERLAMBAT',
    ABSENT: 'TIDAK HADIR',
    SICK: 'SAKIT',
    LEAVE: 'CUTI',
    HOLIDAY: 'LIBUR',
    OFF_DAY: 'HARI LIBUR KERJA',
  },
  en: {
    PRESENT: 'PRESENT',
    LATE: 'LATE',
    ABSENT: 'ABSENT',
    SICK: 'SICK',
    LEAVE: 'LEAVE',
    HOLIDAY: 'HOLIDAY',
    OFF_DAY: 'OFF DAY',
  },
};

export const RECOGNITION_LABELS: Record<Language, Record<RecognitionState, string>> = {
  id: {
    IDLE: 'Siap memindai wajah',
    NO_FACE: 'Wajah tidak terdeteksi',
    MULTIPLE_FACES: 'Terdeteksi lebih dari satu wajah',
    FACE_TOO_SMALL: 'Wajah terlalu jauh dari kamera',
    LOW_IMAGE_QUALITY: 'Kualitas gambar kurang baik (buram/gelap)',
    LIVENESS_FAILED: 'Verifikasi keaslian (liveness) gagal',
    UNKNOWN_PERSON: 'Wajah tidak dikenali dalam basis data',
    MATCH_FOUND: 'Wajah cocok ditemukan',
    PROCESSING_ERROR: 'Terjadi kesalahan pemrosesan wajah',
  },
  en: {
    IDLE: 'Ready to scan face',
    NO_FACE: 'No face detected',
    MULTIPLE_FACES: 'Multiple faces detected',
    FACE_TOO_SMALL: 'Face is too small / too far',
    LOW_IMAGE_QUALITY: 'Low image quality (blurry/dark)',
    LIVENESS_FAILED: 'Liveness verification failed',
    UNKNOWN_PERSON: 'Face not recognized in database',
    MATCH_FOUND: 'Matching face found',
    PROCESSING_ERROR: 'Face processing error',
  },
};

export const ERROR_MESSAGES_ID = {
  CAMERA_NOT_FOUND:
    'Kamera tidak ditemukan. Pastikan webcam terhubung dengan benar ke komputer Windows.',
  CAMERA_PERMISSION_DENIED:
    'Akses kamera ditolak oleh Windows. Buka Windows Settings > Privacy & security > Camera, lalu aktifkan "Camera access" dan "Let desktop apps access your camera".',
  CAMERA_IN_USE:
    'Kamera sedang digunakan oleh aplikasi lain. Tutup aplikasi tersebut lalu coba sambungkan ulang.',
  MODEL_INIT_FAILED:
    'Model pengenalan wajah lokal gagal dimuat. Periksa integritas file model di folder instalasi.',
  DB_ERROR: 'Terjadi gangguan pada basis data lokal terenkripsi.',
  UNAUTHORIZED: 'Sesi administrator tidak valid atau telah berakhir. Silakan login kembali.',
  INVALID_INPUT: 'Data yang dikirim tidak valid. Periksa kembali kolom isian Anda.',
  RATE_LIMITED: 'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa saat.',
};

export const LIVENESS_LIMITATION_NOTICE =
  'Pemberitahuan Transparansi: Verifikasi liveness pasif dan tantangan aktif membantu mengurangi percobaan spoofing dasar (seperti foto statis), namun TIDAK menjamin perlindungan penuh terhadap seluruh serangan spoofing tingkat lanjut (seperti layar beresolusi tinggi atau video). Gunakan pengawasan operasional yang sesuai.';

export const PRIVACY_NOTICE_ID =
  'Sesuai Undang-Undang Pelindungan Data Pribadi (UU No. 27 Tahun 2022), data biometrik wajah merupakan data pribadi spesifik. Sistem ini memproses pengenalan wajah 100% secara lokal tanpa mengunggah gambar atau vektor wajah ke server eksternal. Gambar mentah pendaftaran tidak disimpan secara permanen — hanya template matematis terenkripsi (AES-256-GCM + SQLCipher) yang disimpan dengan kunci terproteksi Windows DPAPI. Karyawan berhak menolak, mencabut persetujuan, dan menggunakan metode absensi non-biometrik.';
