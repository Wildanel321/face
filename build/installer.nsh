; Custom NSIS hooks for Wildan Face Attendance
; - Creates C:\ProgramData\WildanFaceAttendance\ with modify ACL for standard users
; - Preserves employee database and biometric templates during upgrades
; - Only removes ProgramData if the user explicitly confirms during uninstall

!macro customInstall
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

!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext all
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
      "Apakah Anda juga ingin menghapus seluruh data karyawan, riwayat absensi, dan template biometrik di C:\ProgramData\WildanFaceAttendance?$\r$\n$\r$\nPilih 'No' untuk menyimpan data agar dapat digunakan kembali saat instalasi ulang." \
      IDNO skip_data_delete
    RMDir /r "$APPDATA\WildanFaceAttendance"
    skip_data_delete:
  ${endIf}
!macroend
