# Build desktop Windows (PyInstaller + pywebview + Inno Setup)

Prasyarat di Windows:
- Python 3.10+ (disarankan 3.12)
- Microsoft Edge WebView2 Runtime (biasanya sudah terpasang di Windows 10/11)
- Inno Setup 6 (`choco install innosetup -y`) untuk membuat wizard installer

Langkah:
1. Buka terminal di folder project.
2. Pasang dependensi desktop:
   ```
   python -m pip install -r requirements-desktop.txt
   ```
3. Build aplikasi:
   ```
   pyinstaller admet_desktop.spec
   ```
4. Build installer wizard:
   ```
   "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer.iss
   ```
   atau jalankan `build_windows.bat` untuk kedua langkah sekaligus.

Hasil:
- `dist/ADMET Gower Cluster Explorer/` — versi portable (folder harus dipindahkan utuh).
- `dist/ADMET-Gower-Cluster-Explorer-Setup.exe` — wizard installer (Start menu, shortcut desktop, uninstaller).
- `dist/ADMET-Gower-Cluster-Explorer-windows.zip` — arsip versi portable (dibuat di CI).

Catatan:
- Ikon aplikasi ada di `assets/icon.ico` (dipakai exe, installer, shortcut, dan jendela splash).
- Gambar wizard ada di `assets/wizard-side.bmp` dan `assets/wizard-small.bmp`.
- Konfigurasi installer ada di `installer.iss` (AppId, versi, folder, shortcut, uninstaller).
- Mode onedir dipakai agar startup lebih cepat.
- Splash/loading dialog muncul lebih dulu, lalu jendela utama dimuat setelah server lokal siap.
- Dataset contoh dimuat otomatis saat aplikasi dibuka.
- Export CSV/XLSX di aplikasi desktop membuka dialog Save As bawaan Windows.
- GitHub Actions (`.github/workflows/build-windows.yml`) membuat installer dan zip portable lalu menerbitkannya di rilis `build-<nomor>`.
