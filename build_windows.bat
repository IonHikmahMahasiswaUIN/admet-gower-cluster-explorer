@echo off
setlocal
python -m pip install -r requirements-desktop.txt
pyinstaller admet_desktop.spec
if errorlevel 1 goto :fail

set "ISCC=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" set "ISCC=%ProgramFiles%\Inno Setup 6\ISCC.exe"
if not exist "%ISCC%" (
    echo.
    echo Inno Setup 6 not found. Install it from https://jrsoftware.org/isdl.php
    echo or run: choco install innosetup -y
    goto :fail
)
"%ISCC%" installer.iss
if errorlevel 1 goto :fail

echo.
echo Build finished.
echo   Portable folder : dist\ADMET Gower Cluster Explorer\
echo   Installer wizard: dist\ADMET-Gower-Cluster-Explorer-Setup.exe
pause
exit /b 0

:fail
echo.
echo Build failed.
pause
exit /b 1
