!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Closing Markdowner before updating files..."
  nsExec::ExecToLog 'taskkill /IM markdowner-desktop.exe'
  Sleep 1500
  nsExec::ExecToLog 'taskkill /F /T /IM markdowner-desktop.exe'
  IfFileExists "$INSTDIR\markdowner-desktop.exe" 0 markdowner_unlock_done
  StrCpy $R9 0
  markdowner_wait_unlock:
    ClearErrors
    FileOpen $R8 "$INSTDIR\markdowner-desktop.exe" a
    IfErrors markdowner_still_locked markdowner_unlocked
  markdowner_still_locked:
    IntOp $R9 $R9 + 1
    IntCmp $R9 40 markdowner_unlock_done markdowner_wait_more markdowner_unlock_done
  markdowner_wait_more:
    Sleep 250
    Goto markdowner_wait_unlock
  markdowner_unlocked:
    FileClose $R8
  markdowner_unlock_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::ExecToLog 'taskkill /F /T /IM markdowner-desktop.exe'
  Sleep 500
!macroend
