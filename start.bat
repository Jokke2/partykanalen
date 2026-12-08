@echo off
rem ============================================================
rem  Partykanalen - dobbeltklikk paa denne filen for aa starte.
rem
rem  1. Installerer pakkene foerste gang (npm install)
rem  2. Starter serveren (npm start)
rem  3. Aapner TV-siden i nettleseren
rem
rem  Lukk dette vinduet (eller trykk Ctrl+C) for aa stoppe serveren.
rem ============================================================
chcp 65001 >nul
title Partykanalen
cd /d "%~dp0"

rem Sett til 0 hvis TV-siden IKKE skal aapnes automatisk paa denne PC-en
rem (f.eks. hvis du bruker nettleseren paa smart-TV-en i stedet).
set OPEN_BROWSER=1
if defined PARTY_NO_BROWSER set OPEN_BROWSER=0

rem --- Er Node.js installert? ---
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Fant ikke Node.js. Installer det fra https://nodejs.org og prøv igjen.
  echo.
  pause
  exit /b 1
)

rem --- Kjører serveren allerede? Da åpner vi bare TV-siden. ---
netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul
if not errorlevel 1 (
  echo.
  echo   Serveren kjører allerede på port 3000.
  if "%OPEN_BROWSER%"=="1" start "" http://localhost:3000/tv
  echo   TV-siden: http://localhost:3000/tv
  echo.
  pause
  exit /b 0
)

rem --- Første gang: installer pakkene ---
if not exist "node_modules\" (
  echo.
  echo   Installerer pakker første gang - dette tar litt tid ...
  echo.
  call npm install
  if errorlevel 1 (
    echo.
    echo   npm install feilet. Sjekk internettforbindelsen og prøv igjen.
    pause
    exit /b 1
  )
)

rem --- Åpne TV-siden etter 2 sekunder, når serveren har startet ---
if "%OPEN_BROWSER%"=="1" start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:3000/tv'"

rem --- Start serveren (vinduet må være åpent så lenge dere spiller) ---
call npm start

echo.
echo   Serveren er stoppet.
pause
