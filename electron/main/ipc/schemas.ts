import { z } from 'zod';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD');
const timeStr = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Format waktu harus HH:MM atau HH:MM:SS');

export const setupAdminSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(60),
  password: z.string().min(1).max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

export const employeeFilterSchema = z
  .object({
    search: z.string().max(100).optional(),
    department: z.string().max(100).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE', '']).optional(),
    sortBy: z.enum(['full_name', 'employee_code', 'department', 'joined_at', 'created_at']).optional(),
    sortDir: z.enum(['ASC', 'DESC']).optional(),
  })
  .optional();

export const employeeCreateSchema = z.object({
  employeeCode: z.string().trim().min(2).max(32).regex(/^[a-zA-Z0-9._-]+$/),
  fullName: z.string().trim().min(2).max(120),
  department: z.string().trim().min(1).max(80),
  position: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(32).optional().default(''),
  email: z.union([z.string().email().max(120), z.literal('')]).optional().default(''),
  employmentStatus: z.enum(['ACTIVE', 'INACTIVE']).optional().default('ACTIVE'),
  joinedAt: dateStr,
  photoDataUrl: z
    .string()
    .max(2 * 1024 * 1024)
    .refine((v) => v.startsWith('data:image/jpeg;base64,') || v.startsWith('data:image/png;base64,') || v.startsWith('data:image/webp;base64,'), 'Format foto tidak didukung')
    .nullable()
    .optional(),
});

export const employeeUpdateSchema = z.object({
  id: z.number().int().positive(),
  data: employeeCreateSchema.partial(),
});

export const idSchema = z.number().int().positive();

export const framePayloadSchema = z.object({
  rgba: z.instanceof(Uint8Array),
  width: z.number().int().min(64).max(1920),
  height: z.number().int().min(64).max(1080),
  challenge: z
    .object({
      type: z.enum(['BLINK', 'TURN_LEFT', 'TURN_RIGHT']),
      completed: z.boolean().optional(),
    })
    .optional(),
});

export const saveEnrollmentSchema = z.object({
  employeeId: z.number().int().positive(),
  embeddings: z.array(z.array(z.number().finite()).length(128)).min(1).max(10),
  consentConfirmed: z.literal(true),
  forceReplace: z.boolean().optional(),
});

export const checkDuplicateSchema = z.object({
  embedding: z.array(z.number().finite()).length(128),
  excludeEmployeeId: z.number().int().positive().optional(),
});

export const manualCodeAttendanceSchema = z.object({
  employeeCode: z.string().trim().min(2).max(32),
});

export const attendanceFilterSchema = z
  .object({
    startDate: dateStr.optional(),
    endDate: dateStr.optional(),
    employeeId: z.number().int().positive().nullable().optional(),
    department: z.string().max(100).optional(),
    status: z.enum(['PRESENT', 'LATE', 'ABSENT', 'SICK', 'LEAVE', 'HOLIDAY', 'OFF_DAY', '']).optional(),
    search: z.string().max(100).optional(),
    limit: z.number().int().min(1).max(1000).optional(),
  })
  .optional();

export const attendanceCorrectionSchema = z.object({
  id: z.number().int().positive(),
  checkIn: timeStr.nullable(),
  checkOut: timeStr.nullable(),
  status: z.enum(['PRESENT', 'LATE', 'ABSENT', 'SICK', 'LEAVE', 'HOLIDAY', 'OFF_DAY']),
  lateMinutes: z.number().int().min(0).max(1440),
  reason: z.string().trim().min(5).max(500),
});

export const scheduleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  breakStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  breakEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  lateTolerance: z.number().int().min(0).max(240),
  workingDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  isDefault: z.boolean().default(false),
});

export const scheduleUpdateSchema = z.object({
  id: z.number().int().positive(),
  data: scheduleSchema.partial(),
});

export const assignScheduleSchema = z.object({
  employeeId: z.number().int().positive(),
  scheduleId: z.number().int().positive(),
  effectiveFrom: dateStr,
  effectiveUntil: dateStr.nullable().optional(),
});

export const holidayCreateSchema = z.object({
  holidayDate: dateStr,
  name: z.string().trim().min(2).max(100),
  description: z.string().max(300).nullable().optional(),
});

export const leaveCreateSchema = z.object({
  employeeId: z.number().int().positive(),
  leaveType: z.enum(['SICK', 'PERSONAL', 'OFFICIAL_DUTY', 'OTHER']),
  startDate: dateStr,
  endDate: dateStr,
  reason: z.string().trim().min(3).max(500),
  adminNotes: z.string().max(500).nullable().optional(),
  attachmentName: z.string().max(200).nullable().optional(),
  attachmentBase64: z.string().max(5 * 1024 * 1024).nullable().optional(),
});

export const leaveUpdateSchema = z.object({
  id: z.number().int().positive(),
  data: z.object({
    leaveType: z.enum(['SICK', 'PERSONAL', 'OFFICIAL_DUTY', 'OTHER']).optional(),
    startDate: dateStr.optional(),
    endDate: dateStr.optional(),
    reason: z.string().trim().min(3).max(500).optional(),
    adminNotes: z.string().max(500).nullable().optional(),
    approvalStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  }),
});

export const settingsUpdateSchema = z
  .object({
    appName: z.string().trim().min(2).max(80).optional(),
    language: z.enum(['id', 'en']).optional(),
    dateFormat: z.enum(['DD/MM/YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY']).optional(),
    timeFormat: z.enum(['24h', '12h']).optional(),
    theme: z.enum(['dark', 'midnight']).optional(),
    cameraDeviceId: z.string().max(256).optional(),
    cameraResolution: z.enum(['640x480', '1280x720', '1920x1080']).optional(),
    cameraMirror: z.boolean().optional(),
    recognitionThreshold: z.number().min(0.2).max(0.85).optional(),
    minFaceWidthRatio: z.number().min(0.05).max(0.5).optional(),
    minBlurScore: z.number().min(5).max(500).optional(),
    minBrightness: z.number().min(10).max(150).optional(),
    maxBrightness: z.number().min(160).max(255).optional(),
    livenessMode: z.enum(['PASSIVE', 'ACTIVE_CHALLENGE', 'COMBINED']).optional(),
    inferenceIntervalMs: z.number().int().min(100).max(2000).optional(),
    checkInEarlyMinutes: z.number().int().min(0).max(480).optional(),
    checkOutLateMinutes: z.number().int().min(0).max(720).optional(),
    duplicateCooldownSeconds: z.number().int().min(5).max(3600).optional(),
    sessionTimeoutMinutes: z.number().int().min(5).max(480).optional(),
    biometricRetentionDays: z.number().int().min(30).max(3650).optional(),
    backupDir: z.string().max(500).optional(),
    autoBackupEnabled: z.boolean().optional(),
    autoBackupIntervalHours: z.number().int().min(1).max(168).optional(),
    nonBiometricPinEnabled: z.boolean().optional(),
  })
  .strict();

export const reportFilterSchema = z.object({
  type: z.enum(['daily', 'weekly', 'monthly', 'employee', 'department', 'late', 'absence', 'leave']),
  startDate: dateStr,
  endDate: dateStr,
  employeeId: z.number().int().positive().nullable().optional(),
  department: z.string().max(100).nullable().optional(),
});

export const exportReportSchema = z.object({
  filter: reportFilterSchema,
  format: z.enum(['xlsx', 'csv', 'pdf']),
});

export const backupCreateSchema = z
  .object({
    customPassword: z.string().min(6).max(128).optional(),
    notes: z.string().max(200).optional(),
  })
  .optional();

export const restoreBackupSchema = z.object({
  filePath: z.string().min(1).max(600),
  customPassword: z.string().min(6).max(128).optional(),
});
