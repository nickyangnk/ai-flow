@echo off
cd /d "%~dp0"
echo Starting OrcaFlow Workbench...
call pnpm run dev
pause
