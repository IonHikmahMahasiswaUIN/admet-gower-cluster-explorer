# -*- mode: python -*-
# Build with: pyinstaller admet_desktop.spec
# Output: dist/ADMET Gower Cluster Explorer/

import os

from PyInstaller.utils.hooks import collect_submodules

block_cipher = None

hiddenimports = (
    collect_submodules("backend")
    + collect_submodules("uvicorn")
    + [
        "fastapi",
        "starlette",
        "pydantic",
        "numpy",
        "scipy",
        "pandas",
        "openpyxl",
        "gower",
        "multipart",
        "webview",
    ]
)

datas = [
    ("backend", "backend"),
    ("static", "static"),
    ("sample_data", "sample_data"),
    ("assets", "assets"),
]

a = Analysis(
    ["desktop.py"],
    pathex=["."],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="ADMET Gower Cluster Explorer",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon="assets/icon.ico",
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name="ADMET Gower Cluster Explorer",
)
