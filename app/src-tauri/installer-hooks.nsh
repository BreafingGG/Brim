; A running Brim keeps the taskbar and desktop icons hidden. Stop it and its
; watchdog, then put both back before files are replaced or removed.
!macro BRIM_STOP_AND_RESTORE
  ${If} ${FileExists} "$INSTDIR\brim.exe"
    nsExec::Exec 'taskkill /F /IM brim.exe'
    Pop $0
    Sleep 700
    ExecWait '"$INSTDIR\brim.exe" --restore-taskbar'
  ${EndIf}
!macroend
!macro NSIS_HOOK_PREINSTALL
  !insertmacro BRIM_STOP_AND_RESTORE
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro BRIM_STOP_AND_RESTORE
  ; "Start with Windows"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Brim"
!macroend
