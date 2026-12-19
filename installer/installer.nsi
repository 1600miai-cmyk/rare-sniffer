; Rare Sniffer – per-user installer (no admin rights needed)
Unicode true
!ifdef RUNTIME
  SetCompressor lzma          ; fast build: the big files arrive already compressed
!else
  SetCompressor /SOLID lzma
  SetCompressorDictSize 64
!endif
RequestExecutionLevel user
ManifestDPIAware true

!define APP      "Rare Sniffer"
!define EXE      "Rare Sniffer.exe"
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RareSniffer"

Name "${APP}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "Software\RareSniffer" "InstallDir"
BrandingText "${APP} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APP}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APP} Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "MIT"

!include "MUI2.nsh"
!define MUI_ICON   "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APP}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  ; close a running copy so files can be replaced
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Delete "$INSTDIR\locales\*.pak"   ; older versions shipped every language
  Delete "$INSTDIR\dxcompiler.dll"  ; and Electron files the app never loads
  Delete "$INSTDIR\vk_swiftshader.dll"
  Delete "$INSTDIR\vk_swiftshader_icd.json"
  Delete "$INSTDIR\vulkan-1.dll"
!ifdef RUNTIME
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  SetCompress off
  File "/oname=files.exe" "${RUNTIME}"
  SetCompress auto
  DetailPrint "Copying files..."
  ClearErrors
  ExecWait '"$PLUGINSDIR\files.exe" /S /D=$INSTDIR' $0
  IfErrors +2
  IntCmp $0 0 files_ok
    MessageBox MB_OK|MB_ICONSTOP "${APP} could not copy its files. Close ${APP} and try again." /SD IDOK
    SetErrorLevel 2
    Abort
  files_ok:
  Delete "$PLUGINSDIR\files.exe"
!endif
  SetOutPath "$INSTDIR"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ; Only the first time: an update must not bring back a shortcut the user deleted.
  ReadRegStr $0 HKCU "${UNINSTKEY}" "DisplayVersion"
  StrCmp $0 "" 0 shortcuts_ok
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}"
    CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${EXE}"
  shortcuts_ok:
  WriteRegStr HKCU "Software\RareSniffer" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${APP}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  ; an antivirus may still be reading a file: try again for a few seconds
  StrCpy $1 0
  remove:
    RMDir /r "$INSTDIR"
    IfFileExists "$INSTDIR\*.*" 0 removed
    IntOp $1 $1 + 1
    IntCmp $1 20 removed
    Sleep 250
    Goto remove
  removed:
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\RareSniffer"
SectionEnd
