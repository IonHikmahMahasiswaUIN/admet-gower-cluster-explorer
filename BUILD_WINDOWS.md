# Build desktop Windows (PyInstaller + pywebview)

Prasyarat di Windows:
- Python 3.10+ (disarankan 3.12)
- Microsoft Edge WebView2 Runtime (biasanya sudah terpasang di Windows 10/11)

Langkah:
1. Buka terminal di folder project.
2. Pasang dependensi desktop:
   ```
   python -m pip install -r requirements-desktop.txt
   ```
3. Build:
   ```
   pyinstaller admet_desktop.spec
   ```
   atau jalankan `build_windows.bat`.
4. Hasil ada di `dist/ADMET Gower Cluster Explorer/`. Jalankan `ADMET Gower Cluster Explorer.exe`.

Catatan:
- Mode onedir dipakai agar startup lebih cepat; folder `dist/...` harus dipindahkan utuh.
- Splash/loading dialog muncul lebih dulu, lalu jendela utama dimuat setelah server lokal siap.
- Dataset contoh dimuat otomatis saat aplikasi dibuka.
