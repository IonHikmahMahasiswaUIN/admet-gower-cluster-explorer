# 🧬 ADMET Gower Cluster Explorer

[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-backend-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![SciPy](https://img.shields.io/badge/SciPy-NumPy%20%2B%20Pandas-8CAAE6?logo=scipy&logoColor=white)](https://scipy.org/)
[![Tests](https://img.shields.io/badge/tests-18%20passing-0e6b5c)](#pengujian)
[![Latest release](https://img.shields.io/github/v/release/IonHikmahMahasiswaUIN/admet-gower-cluster-explorer?label=latest%20release&color=c96a1b)](https://github.com/IonHikmahMahasiswaUIN/admet-gower-cluster-explorer/releases/latest)

> Aplikasi lokal untuk **hierarchical clustering** senyawa ADMET dari matriks jarak **Gower**.  
> Baca CSV matriks Gower, hitung linkage dengan SciPy, terapkan **optimal leaf ordering**, tampilkan dendrogram interaktif, lalu lacak cluster senyawa referensi.

[![⬇ Download Setup (Windows)](https://img.shields.io/badge/%E2%AC%87%20Download-Setup%20EXE%20(latest)-0e6b5c?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/IonHikmahMahasiswaUIN/admet-gower-cluster-explorer/releases/latest/download/ADMET-Gower-Cluster-Explorer-Setup.exe)
[![⬇ Portable ZIP](https://img.shields.io/badge/%E2%AC%87%20Portable-ZIP-6b4ea3?style=for-the-badge&logo=files&logoColor=white)](https://github.com/IonHikmahMahasiswaUIN/admet-gower-cluster-explorer/releases/latest/download/ADMET-Gower-Cluster-Explorer-windows.zip)

🔗 **Semua rilis:** [github.com/…/releases](https://github.com/IonHikmahMahasiswaUIN/admet-gower-cluster-explorer/releases)  
📖 **Source code referensi:** [Dahdi-pdk/admet-gower-cluster-explorer](https://github.com/Dahdi-pdk/admet-gower-cluster-explorer)

---

## ✨ Fitur utama

- **Hitung Gower dari Excel** — modal 3 langkah di beranda: unggah `.xlsx`/`.xlsm`, atur sheet/kolom (terisi otomatis), hitung matriks Gower. Variabel numerik dinormalisasi dengan rentang, kategorik memakai beda/sama, jarak = rata-rata kontribusi variabel yang terisi.
- **Impor & validasi CSV** — laporan validasi lengkap; file tidak valid ditolak dan dataset aktif tidak berubah.
- **Mesin clustering** — Single, Complete, Average, Weighted, Ward* (dengan peringatan). Linkage di-cache per metode; perubahan cutoff tidak menghitung ulang linkage.
- **Dendrogram interaktif** — zoom/pan/reset, pencarian senyawa, label cutoff, tooltip, OLO selalu aktif, **Branch Highlight** neon glow.
- **Cutoff dinamis** — slider 0.000–0.500, input manual 0–1, strategi **Max clusters**.
- **Senyawa referensi** — multi-pilih, warna per referensi, pengelompokan otomatis tanpa duplikat.
- **Inspector & tabel keanggotaan** — pencarian, sort, filter, ekspor CSV/XLSX.
- **Perbandingan cutoff** — 0.10/0.15/0.20/0.25 (bisa ditambah/dihapus) + stabilitas referensi.
- **Focus mode** — dendrogram layar penuh dengan panel melayang.
- **Ekspor** — CSV tabel, CSV cluster terpilih, CSV perbandingan cutoff, XLSX 5 sheet.
- **Aplikasi desktop Windows** — exe mandiri (PyInstaller + pywebview) dengan splash, ikon, dan wizard installer Inno Setup.

## 🚀 Instalasi (web)

Prasyarat: Python 3.10+ (diuji 3.12). Node.js 18+ hanya untuk tes frontend.

```bash
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python run.py
```

Buka <http://localhost:3000>. Port/host dapat diubah: `PORT=8080 HOST=127.0.0.1 python run.py`.

## 🖥️ Aplikasi desktop (Windows)

Rilis menyediakan dua paket:

- **`ADMET-Gower-Cluster-Explorer-Setup.exe`** — wizard installer (disarankan): shortcut Start menu/desktop + uninstaller.
- **`ADMET-Gower-Cluster-Explorer-windows.zip`** — versi portable; ekstrak lalu jalankan `ADMET Gower Cluster Explorer.exe`.

Panduan build lokal: [BUILD_WINDOWS.md](BUILD_WINDOWS.md).

## 🧪 Pengujian

```bash
.venv/bin/python -m unittest discover -s tests -v   # 18 tes
node tests/tree_logic.test.mjs                      # 10 tes
```

## 📊 Hasil validasi (Average linkage)

| Cutoff | Cluster | Singleton |
|---:|---:|---:|
| 0.10 | 140 | 140 |
| 0.15 | 135 | 130 |
| 0.20 | 116 | 93 |
| 0.25 | 63 | 19 |
| 0.30 (default) | 27 | 1 |
| 0.36 | 4 | 0 |

## 🗂️ Struktur folder

```text
backend/   engine.py, exports.py, main.py, gower.py
static/    index.html, explorer.html, css/, js/
tests/     test_engine.py, tree_logic.test.mjs
docs/      ALGORITHM, CSV_FORMAT, BRANCH_TRAVERSAL, USAGE, VALIDATION
desktop.py, run.py, admet_desktop.spec, installer.iss, assets/
```

## 📚 Dokumentasi

- [Algoritma clustering & cutoff](docs/ALGORITHM.md)
- [Format CSV & validasi](docs/CSV_FORMAT.md)
- [Branch traversal & neon glow](docs/BRANCH_TRAVERSAL.md)
- [Panduan penggunaan](docs/USAGE.md)
- [Laporan validasi](docs/VALIDATION.md)

## 🙏 Referensi

Implementasi ini dibangun di atas proyek referensi  
**[Dahdi-pdk/admet-gower-cluster-explorer](https://github.com/Dahdi-pdk/admet-gower-cluster-explorer)** — terima kasih kepada penulis asli atas kode sumber dan algoritma Gower.