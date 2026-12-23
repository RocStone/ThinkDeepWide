@echo off
setlocal
node "%~dp0dev-node.mjs" %*
exit /b %ERRORLEVEL%
