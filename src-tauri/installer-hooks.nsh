; Wildan Face Attendance (Tauri 2) — Custom NSIS hooks
; - Creates C:\ProgramData\WildanFaceAttendance\ with modify ACL for standard users
; - Preserves employee database and biometric templates across upgrades
; - Explicitly asks before deleting ProgramData on uninstall (default: No / Keep)

!macro NSIS_HOOK_POSTINSTALL
  SetShellVarContext all
  CreateDirectory "$APPDATA\WildanFaceAttendance"
  CreateDirectory "$APPDATA\WildanFaceAttendance\database"
  CreateDirectory "$APPDATA\WildanFaceAttendance\models"
  CreateDirectory "$APPDATA\WildanFaceAttendance\backups"
  CreateDirectory "$APPDATA\WildanFaceAttendance\logs"
  CreateDirectory "$APPDATA\WildanFaceAttendance\config"
  CreateDirectory "$APPDATA\WildanFaceAttendance\attachments"
  nsExec::ExecToLog 'icacls "$APPDATA\WildanFaceAttendance" /grant *S-1-5-32-545:(OI)(CI)M /T /Q'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    SetShellVarContext all
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
      "Apakah Anda juga ingin menghapus seluruh data karyawan, riwayat absensi, dan template biometrik di C:\ProgramData\WildanFaceAttendance?$\r$\n$\r$\nPilih 'No' untuk menyimpan data agar tetap aman saat instalasi ulang." \
      IDNO skip_wfa_data_delete
    RMDir /r "$APPDATA\WildanFaceAttendance"
    skip_wfa_data_delete:
  ${EndIf}
!macroend
