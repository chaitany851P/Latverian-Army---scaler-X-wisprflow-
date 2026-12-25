@echo off
setlocal enableextensions
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH. Install Node.js 24+ first.
  exit /b 1
)

if not exist ".env" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env" >nul
    echo [INFO] Created .env from .env.example
  )
)

if not exist "node_modules" (
  echo [INFO] Installing dependencies...
  call npm install
  if errorlevel 1 exit /b 1
)

if exist ".run.pid" (
  echo [INFO] Stopping previous M.U.N.I.M.J.I. processes...
  call "%~dp0stop.bat"
)

where podman >nul 2>nul
if %errorlevel%==0 (
  findstr /C:":55432/" ".env" >nul 2>nul
  if %errorlevel%==0 (
    echo [INFO] Ensuring Podman PostgreSQL ^(voicekhata-pg16^) and Whisper sidecar are running...
    podman machine start >nul 2>nul
    podman start voicekhata-pg16 voicekhata-local-voice >nul 2>nul
  )
)

echo [INFO] Building shared workspace libraries ^(@voicekhata/shared, @voicekhata/db^)...
call npm run build:libs
if errorlevel 1 exit /b 1

echo [INFO] Applying pending database migrations...
call npm run db:migrate --workspace=@voicekhata/db
if errorlevel 1 exit /b 1

set "VK_PROFILE="
if exist ".cache\speech\models\hi\profile.json" set "VK_PROFILE=hi"
if exist ".cache\speech\models\counter\profile.json" set "VK_PROFILE=counter"
if not defined LOCAL_ASR_URL if defined VK_PROFILE if exist ".cache\speech\venv\Scripts\python.exe" (
  echo [INFO] Starting Hindi and Hinglish speech recognition...
  powershell -NoProfile -Command "$p = Start-Process -FilePath '.cache\speech\venv\Scripts\python.exe' -ArgumentList '-m uvicorn server:app --app-dir services/local-voice --host 127.0.0.1 --port 8012' -PassThru -WindowStyle Hidden -RedirectStandardError '.cache\speech\server.log'; for ($i=0; $i -lt 45 -and !$p.HasExited; $i++) { try { if ((Invoke-RestMethod 'http://127.0.0.1:8012/health' -TimeoutSec 1).hindi_profile -and !$p.HasExited) { $p.Id | Set-Content '.run.pid' -Encoding ASCII; exit 0 } } catch {}; Start-Sleep 1 }; if (!$p.HasExited) { $p.Kill() }; exit 1"
  if errorlevel 1 (
    echo [WARN] Speech startup failed. Check .cache\speech\server.log. Using default voice settings.
  ) else (
    set "LOCAL_ASR_URL=http://127.0.0.1:8012"
  )
)

echo [INFO] Starting M.U.N.I.M.J.I. API ^(:4000^) and Web App ^(:3000^)...
powershell -NoProfile -Command "$root = (Get-Location).Path; $api = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','title M.U.N.I.M.J.I. API && npm run dev:api' -WorkingDirectory $root -PassThru -WindowStyle Minimized; $web = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','title M.U.N.I.M.J.I. Web && npm run dev:web' -WorkingDirectory $root -PassThru -WindowStyle Minimized; @($api.Id, $web.Id) | Add-Content -Path (Join-Path $root '.run.pid') -Encoding ASCII"
if errorlevel 1 exit /b 1

echo [INFO] Waiting for servers to become ready...
powershell -NoProfile -Command "$ready = $false; for ($i = 0; $i -lt 45; $i++) { try { $h = Invoke-RestMethod 'http://127.0.0.1:4000/healthz' -TimeoutSec 2; $w = Invoke-WebRequest 'http://127.0.0.1:3000/' -UseBasicParsing -TimeoutSec 2; if ($h.status -eq 'ok' -and $w.StatusCode -eq 200) { $ready = $true; break } } catch {}; Start-Sleep -Seconds 1 }; if (-not $ready) { Write-Error 'Servers did not start in time.'; exit 1 }"
if errorlevel 1 (
  call "%~dp0stop.bat"
  exit /b 1
)

echo.
echo ======================================================
echo   M.U.N.I.M.J.I. ^(Journal Intelligence^) is running!
echo   Web App            : http://localhost:3000
echo   Scalar API Docs    : http://localhost:4000/reference/
echo   Stop servers       : stop.bat
echo ======================================================
echo.

if /i not "%~1"=="--no-browser" (
  start "" "http://localhost:3000"
)
exit /b 0
