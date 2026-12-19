@echo off
setlocal
python -m pip install -r requirements-desktop.txt
pyinstaller admet_desktop.spec
echo.
echo Build finished. Output: dist\ADMET Gower Cluster Explorer\
pause
