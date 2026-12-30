export type Language = 'id' | 'en';

export type RecognitionState =
  | 'IDLE'
  | 'NO_FACE'
  | 'MULTIPLE_FACES'
  | 'FACE_TOO_SMALL'
  | 'LOW_IMAGE_QUALITY'
  | 'LIVENESS_FAILED'
  | 'UNKNOWN_PERSON'
  | 'MATCH_FOUND'
  | 'PROCESSING_ERROR';

export type AttendanceStatus =
  | 'PRESENT'
  | 'LATE'
  | 'ABSENT'
  | 'SICK'
  | 'LEAVE'
  | 'HOLIDAY'
  | 'OFF_DAY';

export type VerificationMethod = 'FACE' | 'MANUAL_CODE' | 'ADMIN_CORRECTION';

export type EmploymentStatus = 'ACTIVE' | 'INACTIVE';

export type LeaveType = 'SICK' | 'PERSONAL' | 'OFFICIAL_DUTY' | 'OTHER';

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type LivenessMode = 'PASSIVE' | 'ACTIVE_CHALLENGE' | 'COMBINED';

export type ActiveChallengeType = 'BLINK' | 'TURN_LEFT' | 'TURN_RIGHT';

export interface AdminInfo {
  id: number;
  username: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthState {
  needsSetup: boolean;
  authenticated: boolean;
  admin: AdminInfo | null;
  sessionExpiresAt: string | null;
  dpapiAvailable: boolean;
  encryptionStatus: 'SQLCIPHER_AES256' | 'DEGRADED';
}

export interface Employee {
  id: number;
  employeeCode: string;
  fullName: string;
  department: string;
  position: string;
  phone: string;
  email: string;
  employmentStatus: EmploymentStatus;
  joinedAt: string;
  photoDataUrl: string | null;
  hasFaceTemplate: boolean;
  faceTemplateCount: number;
  faceModelVersion: string | null;
  consentGrantedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeInput {
  employeeCode: string;
  fullName: string;
  department: string;
  position: string;
  phone?: string;
  email?: string;
  employmentStatus?: EmploymentStatus;
  joinedAt: string;
  photoDataUrl?: string | null;
}

export interface FaceBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  landmarks: Array<{ x: number; y: number }>; // [rightEye, leftEye, nose, rightMouth, leftMouth]
}

export interface FaceQualityMetrics {
  brightness: number; // 0..255
  blurScore: number; // variance of Laplacian
  faceWidthRatio: number; // faceWidth / frameWidth
  yawRatio: number; // approximate head yaw symmetry (-1..1)
  ok: boolean;
  issues: string[];
}

export interface LivenessResult {
  passed: boolean;
  mode: LivenessMode;
  passiveScore: number; // 0..1 heuristic score (NOT spoof-proof)
  motionDelta: number;
  challengeType?: ActiveChallengeType;
  challengeCompleted?: boolean;
  reason: string;
  limitationNotice: string;
}

export interface FrameAnalyzeResult {
  state: RecognitionState;
  faceCount: number;
  bbox: FaceBoundingBox | null;
  quality: FaceQualityMetrics | null;
  liveness: LivenessResult | null;
  embedding?: number[]; // Only returned internally during enrollment flow
  latencyMs: number;
  message: string;
}

export interface RecognitionResult {
  state: RecognitionState;
  faceCount: number;
  bbox: FaceBoundingBox | null;
  quality: FaceQualityMetrics | null;
  liveness: LivenessResult | null;
  matchedEmployee: {
    id: number;
    employeeCode: string;
    fullName: string;
    department: string;
    position: string;
  } | null;
  similarity: number | null;
  threshold: number;
  latencyMs: number;
  message: string;
}

export interface AttendanceRecord {
  id: number;
  employeeId: number;
  employeeCode: string;
  fullName: string;
  department: string;
  position: string;
  workDate: string; // YYYY-MM-DD
  checkIn: string | null; // ISO or HH:MM:SS
  checkOut: string | null;
  status: AttendanceStatus;
  lateMinutes: number;
  verificationMethod: VerificationMethod;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceActionResult {
  success: boolean;
  action: 'CHECK_IN' | 'CHECK_OUT' | 'NONE';
  code:
    | 'CHECK_IN_SUCCESS'
    | 'CHECK_OUT_SUCCESS'
    | 'ALREADY_CHECKED_IN'
    | 'ALREADY_CHECKED_OUT'
    | 'UNKNOWN_PERSON'
    | 'LIVENESS_FAILED'
    | 'OUTSIDE_HOURS'
    | 'HOLIDAY'
    | 'OFF_DAY'
    | 'ON_LEAVE'
    | 'INACTIVE_EMPLOYEE'
    | 'ERROR';
  message: string;
  employee?: {
    id: number;
    employeeCode: string;
    fullName: string;
    department: string;
    position: string;
  };
  record?: AttendanceRecord;
  similarity?: number | null;
  time?: string;
}

export interface WorkSchedule {
  id: number;
  name: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  breakStart: string | null;
  breakEnd: string | null;
  lateTolerance: number; // minutes
  workingDays: number[]; // 1=Mon .. 7=Sun
  isDefault: boolean;
  createdAt: string;
}

export interface EmployeeScheduleAssignment {
  id: number;
  employeeId: number;
  employeeCode: string;
  fullName: string;
  department: string;
  scheduleId: number;
  scheduleName: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
}

export interface Holiday {
  id: number;
  holidayDate: string;
  name: string;
  description: string | null;
}

export interface LeaveRequest {
  id: number;
  employeeId: number;
  employeeCode: string;
  fullName: string;
  department: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
  approvalStatus: ApprovalStatus;
  approvedBy: number | null;
  approvedByUsername: string | null;
  adminNotes: string | null;
  attachmentName: string | null;
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  adminId: number | null;
  adminUsername: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
}

export interface BackupEntry {
  id: number;
  filePath: string;
  fileSizeBytes: number;
  sha256: string | null;
  encrypted: boolean;
  backupStatus: 'SUCCESS' | 'FAILED';
  notes: string | null;
  createdAt: string;
}

export interface AppSettings {
  appName: string;
  language: Language;
  dateFormat: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY';
  timeFormat: '24h' | '12h';
  theme: 'dark' | 'midnight';
  cameraDeviceId: string;
  cameraResolution: '640x480' | '1280x720' | '1920x1080';
  cameraMirror: boolean;
  recognitionThreshold: number; // default 0.363 (SFace cosine threshold)
  minFaceWidthRatio: number; // default 0.12
  minBlurScore: number; // default 25
  minBrightness: number; // default 40
  maxBrightness: number; // default 235
  livenessMode: LivenessMode;
  inferenceIntervalMs: number; // default 250
  checkInEarlyMinutes: number; // default 120
  checkOutLateMinutes: number; // default 240
  duplicateCooldownSeconds: number; // default 60
  sessionTimeoutMinutes: number; // default 30
  biometricRetentionDays: number; // default 365
  backupDir: string;
  autoBackupEnabled: boolean;
  autoBackupIntervalHours: number; // default 24
  nonBiometricPinEnabled: boolean;
}

export interface SystemInfo {
  appVersion: string;
  buildNumber: string;
  electronVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  dataDir: string;
  databasePath: string;
  databaseSizeBytes: number;
  backupDir: string;
  logsDir: string;
  modelsDir: string;
  modelsLoaded: boolean;
  detectorModel: { name: string; license: string; loaded: boolean; sha256: string };
  recognizerModel: { name: string; license: string; loaded: boolean; sha256: string };
  encryptionStatus: string;
  dpapiAvailable: boolean;
  lastBackupAt: string | null;
  totalDiskFreeBytes: number | null;
  storageUsageBytes: number;
}

export interface DashboardData {
  today: string;
  stats: {
    totalEmployees: number;
    activeEmployees: number;
    enrolledEmployees: number;
    presentToday: number;
    lateToday: number;
    absentToday: number;
    onLeaveToday: number;
    checkedOutToday: number;
  };
  dailyChart: Array<{ label: string; present: number; late: number; absent: number; leave: number }>;
  weeklyChart: Array<{ label: string; present: number; late: number; absent: number; leave: number }>;
  monthlyChart: Array<{ label: string; present: number; late: number; absent: number; leave: number }>;
  distribution: Array<{ name: string; value: number; color: string }>;
  recentActivity: AttendanceRecord[];
  system: {
    databaseStatus: 'OK' | 'ERROR';
    modelsLoaded: boolean;
    activeTemplates: number;
    lastBackupAt: string | null;
    appVersion: string;
    encryptionStatus: string;
  };
}

export type ReportType =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'employee'
  | 'department'
  | 'late'
  | 'absence'
  | 'leave';

export interface ReportFilter {
  type: ReportType;
  startDate: string;
  endDate: string;
  employeeId?: number | null;
  department?: string | null;
}

export interface ReportResult {
  type: ReportType;
  title: string;
  generatedAt: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, string | number>>;
  summary: Record<string, string | number>;
}
