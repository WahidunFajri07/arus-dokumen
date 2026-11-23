@echo off
cd /d "%~dp0app"
node scripts/prepare-assets.mjs
if errorlevel 1 exit /b %errorlevel%
node node_modules/typescript/bin/tsc --noEmit
if errorlevel 1 exit /b %errorlevel%
node node_modules/vinext/dist/cli.js build
