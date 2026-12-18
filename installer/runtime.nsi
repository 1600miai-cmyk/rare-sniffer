; Electron's files, compressed once and reused by every build (see tools/build-installer.mjs).
; installer.nsi runs it silently: it only unpacks into the given folder.
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user
SilentInstall silent
Name "Rare Sniffer files"
OutFile "${OUTFILE}"

Section
  SetOverwrite try
  SetOutPath "$INSTDIR"
  ClearErrors
  File /r "${SRC}\*.*"
  IfErrors 0 +2
    SetErrorLevel 2
SectionEnd
