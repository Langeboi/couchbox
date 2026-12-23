; Couchbox 0.6.0 and older were Electron apps with their own installer. Remove
; that copy first, so there is one Couchbox with one set of shortcuts. Settings,
; profiles and saves live in %APPDATA%\Couchbox, which neither installer touches.
!define ELECTRON_ID "21bd1f06-7ba0-5773-ad4e-e6e5eeb06983"

!macro NSIS_HOOK_PREINSTALL
  Push $0
  ReadRegStr $0 HKCU "Software\${ELECTRON_ID}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\Uninstall Couchbox.exe"
    DetailPrint "Removing the previous version of Couchbox..."
    ; _?= makes it run in place, so ExecWait really waits for it.
    ExecWait '"$0\Uninstall Couchbox.exe" /S /currentuser _?=$0'
    Delete "$0\Uninstall Couchbox.exe"
    RMDir "$0"
  ${EndIf}
  Pop $0
  ; The old copy may have been in the folder chosen for this one.
  SetOutPath $INSTDIR
!macroend
