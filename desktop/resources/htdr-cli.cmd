@echo off
setlocal
"%~dp0node.exe" "%~dp0dist\daemon.mjs" %*
exit /b %ERRORLEVEL%
