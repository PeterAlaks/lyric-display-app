!include "LogicLib.nsh"
!include "MUI2.nsh"
!include "nsDialogs.nsh"

!ifndef BUILD_UNINSTALLER
  Var /GLOBAL FirewallCheckbox
  Var /GLOBAL FirewallSelection
  Var /GLOBAL FirewallPageShown

  ; Setup run over an existing copy (an in-app update, or a newer installer run by hand) is
  ; worded as an update, or as a reinstall for the same version. These variables feed the MUI
  ; page texts; callbacks apply the runtime caption while fresh installs keep the stock wording.
  Var /GLOBAL SetupKind
  Var /GLOBAL ExistingVersion
  Var /GLOBAL ExistingInstallDir
  Var /GLOBAL SetupCaption
  Var /GLOBAL SetupActionButton
  Var /GLOBAL UpdateDirTitle
  Var /GLOBAL UpdateDirSubtitle
  Var /GLOBAL UpdateDirIntro
  Var /GLOBAL ProgressTitle
  Var /GLOBAL ProgressSubtitle
  Var /GLOBAL ProgressDoneTitle
  Var /GLOBAL ProgressDoneSubtitle
  Var /GLOBAL ProgressAbortTitle
  Var /GLOBAL ProgressAbortSubtitle
  Var /GLOBAL FinishTitle
  Var /GLOBAL FinishText
  Var /GLOBAL FinishRunText

  Caption "$(^SetupCaption)"
!endif

; initMultiUser has already chosen the registry scope and $INSTDIR of an existing installation.
!macro DetectSetupKind
  StrCpy $SetupKind "install"
  StrCpy $ExistingInstallDir ""
  ReadRegStr $ExistingVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
  ${If} ${isUpdated}
    StrCpy $SetupKind "update"
  ${ElseIf} $hasPerMachineInstallation != $hasPerUserInstallation
  ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    StrCpy $SetupKind "update"
  ${EndIf}
  ${If} $SetupKind == "update"
    StrCpy $ExistingInstallDir $INSTDIR
    ${If} $ExistingVersion == "${VERSION}"
    ${AndIfNot} ${isUpdated}
      StrCpy $SetupKind "reinstall"
    ${EndIf}
  ${EndIf}
!macroend

!macro SetSetupWording
  ; Fresh installs keep the stock, translated MUI wording.
  StrCpy $SetupCaption "$(^SetupCaption)"
  StrCpy $ProgressTitle "$(MUI_TEXT_INSTALLING_TITLE)"
  StrCpy $ProgressSubtitle "$(MUI_TEXT_INSTALLING_SUBTITLE)"
  StrCpy $ProgressDoneTitle "$(MUI_TEXT_FINISH_TITLE)"
  StrCpy $ProgressDoneSubtitle "$(MUI_TEXT_FINISH_SUBTITLE)"
  StrCpy $ProgressAbortTitle "$(MUI_TEXT_ABORT_TITLE)"
  StrCpy $ProgressAbortSubtitle "$(MUI_TEXT_ABORT_SUBTITLE)"
  StrCpy $FinishTitle "$(MUI_TEXT_FINISH_INFO_TITLE)"
  StrCpy $FinishText "$(MUI_TEXT_FINISH_INFO_TEXT)"
  StrCpy $FinishRunText "$(MUI_TEXT_FINISH_RUN)"

  ${If} $SetupKind == "update"
    StrCpy $SetupCaption "${PRODUCT_NAME} Update"
    StrCpy $SetupActionButton "&Update"
    StrCpy $UpdateDirTitle "Update ${PRODUCT_NAME}"
    ${If} $ExistingVersion == ""
      StrCpy $UpdateDirSubtitle "Setup will update ${PRODUCT_NAME} to version ${VERSION}."
    ${Else}
      StrCpy $UpdateDirSubtitle "Version $ExistingVersion is installed. Setup will update it to version ${VERSION}."
    ${EndIf}
    StrCpy $UpdateDirIntro "Setup will update ${PRODUCT_NAME} in the following folder. Your songs, setlists and settings will be kept."
    StrCpy $ProgressTitle "Updating"
    StrCpy $ProgressSubtitle "Please wait while ${PRODUCT_NAME} is updated to version ${VERSION}."
    StrCpy $ProgressDoneTitle "Update Complete"
    StrCpy $ProgressDoneSubtitle "${PRODUCT_NAME} was updated successfully."
    StrCpy $ProgressAbortTitle "Update Aborted"
    StrCpy $ProgressAbortSubtitle "${PRODUCT_NAME} was not updated."
    StrCpy $FinishTitle "${PRODUCT_NAME} Has Been Updated"
    StrCpy $FinishText "${PRODUCT_NAME} is now on version ${VERSION}.$\r$\n$\r$\nClick Finish to close this window."
    StrCpy $FinishRunText "&Open ${PRODUCT_NAME}"
  ${ElseIf} $SetupKind == "reinstall"
    StrCpy $SetupActionButton "&Reinstall"
    StrCpy $UpdateDirTitle "Reinstall ${PRODUCT_NAME}"
    StrCpy $UpdateDirSubtitle "Version ${VERSION} is already installed."
    StrCpy $UpdateDirIntro "Setup will reinstall ${PRODUCT_NAME} in the following folder. Your songs, setlists and settings will be kept."
    StrCpy $ProgressTitle "Reinstalling"
    StrCpy $ProgressSubtitle "Please wait while ${PRODUCT_NAME} is reinstalled."
    StrCpy $ProgressDoneTitle "Reinstall Complete"
    StrCpy $ProgressDoneSubtitle "${PRODUCT_NAME} was reinstalled successfully."
    StrCpy $ProgressAbortTitle "Reinstall Aborted"
    StrCpy $ProgressAbortSubtitle "${PRODUCT_NAME} was not reinstalled."
    StrCpy $FinishTitle "${PRODUCT_NAME} Has Been Reinstalled"
    StrCpy $FinishText "${PRODUCT_NAME} ${VERSION} has been reinstalled.$\r$\n$\r$\nClick Finish to close this window."
    StrCpy $FinishRunText "&Open ${PRODUCT_NAME}"
  ${EndIf}
!macroend

!macro customInit
  StrCpy $FirewallSelection ${BST_CHECKED}
  StrCpy $FirewallPageShown "0"
  !insertmacro DetectSetupKind
  !insertmacro SetSetupWording
!macroend

!macro ForceExistingInstallScope
  ${If} $installMode == "all"
    StrCpy $isForceMachineInstall "1"
  ${Else}
    StrCpy $isForceCurrentInstall "1"
  ${EndIf}
!macroend

; An update replaces the existing installation in place, so skip the per-user/per-machine page
; by forcing the scope detected from the existing installation's registry entry.
!macro customInstallMode
  !ifdef BUILD_UNINSTALLER
    ${If} ${isUpdated}
      !insertmacro ForceExistingInstallScope
    ${EndIf}
  !else
    ${If} $SetupKind != "install"
      !insertmacro ForceExistingInstallScope
    ${EndIf}
  !endif
!macroend

; Emit functions after electron-builder has registered its NSIS plugins.
!macro customPageAfterChangeDir
  ; The folder page exposes no hook for its texts, but NSIS calls this while the page is on
  ; screen, each time it opens or the path changes. electron-builder skips the page for in-app
  ; updates; a newer installer run by hand uses it to confirm the update.
  Function .onVerifyInstDir
    ${If} $SetupKind != "install"
    ${AndIfNot} ${Silent}
      Push $0
      Push $1
      FindWindow $0 "#32770" "" $HWNDPARENT
      GetDlgItem $1 $0 1019
      ${If} $1 != 0
        !insertmacro MUI_HEADER_TEXT "$UpdateDirTitle" "$UpdateDirSubtitle"
        GetDlgItem $1 $0 1006
        SendMessage $1 ${WM_SETTEXT} 0 "STR:$UpdateDirIntro"
        ; Moving the installation adds the firewall page, so only an in-place update starts here.
        GetDlgItem $1 $HWNDPARENT 1
        ${If} $INSTDIR == $ExistingInstallDir
          SendMessage $1 ${WM_SETTEXT} 0 "STR:$SetupActionButton"
        ${Else}
          SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^NextBtn)"
        ${EndIf}
      ${EndIf}
      SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:$SetupCaption"
      Pop $1
      Pop $0
    ${EndIf}
  FunctionEnd

  Function FirewallPage
    StrCpy $FirewallPageShown "0"
    ; In-app updates skip the folder page, so set the caption when the next page is entered.
    ${If} $SetupKind != "install"
      SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:$SetupCaption"
    ${EndIf}
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    ; Rules belong to the executable path, so an update in place keeps the existing ones.
    ${If} $SetupKind != "install"
    ${AndIf} $INSTDIR == $ExistingInstallDir
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Network access" "Allow other devices to connect to LyricDisplay."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    StrCpy $FirewallPageShown "1"
    ${If} $SetupKind != "install"
      GetDlgItem $0 $HWNDPARENT 1
      SendMessage $0 ${WM_SETTEXT} 0 "STR:$SetupActionButton"
    ${EndIf}
    ${NSD_CreateCheckbox} 0 8u 100% 20u "Allow LyricDisplay through Windows Firewall (recommended)"
    Pop $FirewallCheckbox
    ${NSD_SetState} $FirewallCheckbox $FirewallSelection
    ${NSD_CreateLabel} 0 36u 100% 40u "Allows remote controls and displays to connect on private, public and domain networks. Only LyricDisplay is allowed through the firewall."
    Pop $0
    ${NSD_CreateLabel} 0 84u 100% 30u "Windows may ask for administrator approval during installation. If you skip this, you may need to allow access when the app starts."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function FirewallPageLeave
    ${NSD_GetState} $FirewallCheckbox $FirewallSelection
  FunctionEnd
  Page custom FirewallPage FirewallPageLeave

  ; MUI reads these when electron-builder declares the progress and finish pages next.
  !define MUI_PAGE_HEADER_TEXT "$ProgressTitle"
  !define MUI_PAGE_HEADER_SUBTEXT "$ProgressSubtitle"
  !define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "$ProgressDoneTitle"
  !define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "$ProgressDoneSubtitle"
  !define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "$ProgressAbortTitle"
  !define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "$ProgressAbortSubtitle"
  !define MUI_FINISHPAGE_TITLE "$FinishTitle"
  !define MUI_FINISHPAGE_TEXT "$FinishText"
  !define MUI_FINISHPAGE_RUN_TEXT "$FinishRunText"
!macroend

!macro ConfigureFirewall Action
  InitPluginsDir
  File /oname=$PLUGINSDIR\configure-firewall.ps1 "${BUILD_RESOURCES_DIR}\configure-firewall.ps1"
  StrCpy $1 ""
  ${If} ${Silent}
    StrCpy $1 "-NoElevation"
  ${EndIf}
  DetailPrint "Windows Firewall: ${Action} LyricDisplay rules..."
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\configure-firewall.ps1" -Action ${Action} -Program "$INSTDIR\${APP_EXECUTABLE_FILENAME}" $1'
  Pop $0
  ${If} $0 != 0
    DetailPrint "Windows Firewall configuration failed (exit code $0)."
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Windows Firewall could not be updated. Setup will continue. You may need to allow LyricDisplay manually in Windows Firewall settings."
    ${EndIf}
  ${EndIf}
!macroend

; Electron writes a per-user Start menu shortcut, named like the installer's, the first time
; LyricDisplay sets up Windows notifications. Per-machine uninstalls remove it as well, unless a
; separate per-user installation owns that path.
!macro RemoveNotificationShortcut
  ${If} $installMode == "all"
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 == ""
      SetShellVarContext current
      Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend

!ifdef BUILD_UNINSTALLER
  Var /GLOBAL DeleteUserDataCheckbox
  Var /GLOBAL DeleteUserDataSelection

  Function un.UserDataPage
    !insertmacro MUI_HEADER_TEXT "User data" "Choose whether to remove your LyricDisplay data."

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateCheckbox} 0 8u 100% 12u "Delete LyricDisplay settings, saved files and credentials"
    Pop $DeleteUserDataCheckbox
    ${NSD_Uncheck} $DeleteUserDataCheckbox

    ${NSD_CreateLabel} 0 28u 100% 30u "This also removes lyrics, imported songs and setlists. Files saved elsewhere are not removed."
    Pop $0

    ${NSD_CreateLabel} 0 66u 100% 20u "Deleting this data cannot be undone."
    Pop $0

    nsDialogs::Show
  FunctionEnd

  Function un.UserDataPageLeave
    ${NSD_GetState} $DeleteUserDataCheckbox $DeleteUserDataSelection
  FunctionEnd
!endif

!macro customUnInit
  StrCpy $DeleteUserDataSelection ${BST_UNCHECKED}
!macroend

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.UserDataPage un.UserDataPageLeave
!macroend

!macro customInstall
  CreateShortCut "$SMPROGRAMS\LyricDisplay Dock Mode.lnk" "$INSTDIR\LyricDisplay.exe" "--headless --obs-dock" "$INSTDIR\LyricDisplay.exe" 0
  ; Only a consent page the user saw adds rules: silent runs and in-place updates keep the
  ; existing rules and avoid new UAC prompts.
  ${If} $FirewallPageShown == "1"
  ${AndIf} $FirewallSelection == ${BST_CHECKED}
    !insertmacro ConfigureFirewall "Add"
  ${EndIf}
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\LyricDisplay Dock Mode.lnk"
  ${IfNot} ${isUpdated}
    !insertmacro ConfigureFirewall "Remove"
    !insertmacro RemoveNotificationShortcut
  ${EndIf}

  ${If} $DeleteUserDataSelection == ${BST_CHECKED}
    ${If} $installMode == "all"
      SetShellVarContext current
    ${EndIf}

    DetailPrint "Removing LyricDisplay credentials..."
    InitPluginsDir
    File /oname=$PLUGINSDIR\remove-lyricdisplay-credentials.ps1 "${BUILD_RESOURCES_DIR}\remove-lyricdisplay-credentials.ps1"
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\remove-lyricdisplay-credentials.ps1"'
    Pop $0
    ${If} $0 != 0
      DetailPrint "Credential cleanup returned exit code $0."
    ${EndIf}

    DetailPrint "Removing LyricDisplay user data..."
    RMDir /r "$APPDATA\LyricDisplay"
    RMDir /r "$APPDATA\lyric-display-app"
    RMDir /r "$APPDATA\lyricdisplay-ndi"
    RMDir /r "$LOCALAPPDATA\LyricDisplay"
    RMDir /r "$DOCUMENTS\LyricDisplay"

    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend
