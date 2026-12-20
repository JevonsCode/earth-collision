@echo off
title TERRACIDE - Two Earths Colliding (3D Cinema Simulation)
cd /d "%~dp0"

echo ============================================================
echo   TERRACIDE - Two Earths Colliding
echo   Real-Time WebGL2 / GPGPU 3D Planetary Collision Experience
echo ============================================================
echo.

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)

if exist "dist\index.html" (
  echo Launching production preview server...
  start "" http://localhost:4173
  call npm run preview
) else (
  echo Launching development server...
  start "" http://localhost:5173
  call npm run dev
)
