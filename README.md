# ADMET Gower Cluster Explorer

Aplikasi web lokal untuk eksplorasi *Hierarchical Agglomerative Clustering* (HAC) pada matriks jarak Gower ADMET. Aplikasi membaca CSV matriks jarak Gower sebagai satu-satunya sumber data, menghitung linkage dengan SciPy, selalu menerapkan *optimal leaf ordering* (OLO), menampilkan dendrogram horizontal interaktif, dan menelusuri hubungan cabang saat hover dengan efek neon glow (**Branch Highlight**).

Backend: FastAPI + SciPy/NumPy/Pandas. Frontend: HTML, CSS, JavaScript ES module tanpa framework dan tanpa dependensi npm; dendrogram dirender sebagai SVG murni.

## Fitur utama

- **Hitung Gower dari Excel** — modal tiga langkah di beranda: unggah berkas `.xlsx`/`.xlsm` ADMET, atur sheet dan kolom (terisi otomatis), lalu hitung matriks jarak Gower. Variabel numerik dinormalkan dengan rentang, variabel kategorik memakai beda/sama, jarak = rata-rata kontribusi variabel yang terisi. Hasil menampilkan ringkasan jarak, pratinjau matriks 5 × 5, unduhan CSV (dialog Save As di aplikasi desktop), dan tombol untuk langsung membukanya di cluster explorer. Tersedia templat Excel dan templat CSV.
- **Impor data & validasi** — unggah CSV lewat tombol atau drag-and-drop; laporan validasi menampilkan nama file, jumlah senyawa, dimensi, status, jumlah sel kosong, rentang Gower, status simetri, diagonal, dan duplikasi. File tidak valid ditolak dan dataset aktif tidak berubah.
- **Mesin clustering** — Single, Complete, Average, Weighted, dan Ward* (dengan peringatan kompatibilitas). Linkage di-cache per metode; perubahan cutoff tidak pernah menghitung ulang linkage.
- **Dendrogram interaktif** — horizontal, sumbu jarak Gower mengecil ke kanan (daun di kanan), zoom/pan/reset, pencarian senyawa, label cutoff aktif, pita cluster terpilih, tooltip, dan OLO selalu aktif.
- **Dynamic cutoff** — slider 0.000–0.500 (langkah 0,001), input manual 0–1, dan strategi **Max clusters** yang memilih jumlah cluster terjangkau dari hierarki yang sama. Perubahan cutoff memperbarui garis, jumlah cluster, keanggotaan, referensi, tabel, inspector, dan highlight.
- **Pelacakan senyawa referensi** — multi-pilih dengan pencarian, warna per referensi, informasi cluster, dan pengelompokan otomatis tanpa duplikat jika beberapa referensi berada di cluster yang sama.
- **Branch Highlight** — hover daun menelusuri cluster-nya pada cutoff aktif (neon glow warna cluster) ditambah jalur leluhur di atas cutoff (amber, putus-putus); hover cabang menelusuri seluruh subtree. Merge di atas cutoff tidak pernah ditampilkan sebagai satu cluster. Toggle ON/OFF tidak mengubah clustering maupun cutoff.
- **Cluster inspector & tabel keanggotaan** — jumlah cluster/singleton, cluster referensi, daftar anggota, pemilihan cluster, pencarian, sortir, filter referensi/ukuran, ekspor CSV dan XLSX.
- **Perbandingan cutoff** — 0.10/0.15/0.20/0.25 (dapat ditambah/dihapus), jumlah cluster, singleton, penempatan referensi, perubahan anggota (added/removed/Jaccard), dan stabilitas referensi.
- **Header panel, hide, dan Focus** — judul, kartu dataset, dan kartu kontrol berada di dalam header; ketiganya dapat disembunyikan (panel header dan inspector default tampil, cutoff comparison default tersembunyi). Tombol **FOCUS** menampilkan kartu Dendrogram layar penuh dengan panel melayang yang bergantian menampilkan Control card atau Membership card (satu per satu).
- **Responsif laptop & ponsel** — pada layar 901–1500 px seluruh antarmuka diperkecil bertahap seperti zoom-out browser (95% turun sampai 75%) sehingga tata letak desktop lebih leluasa di laptop kecil; pada ≤900 px menjadi satu kolom dengan rel ikon; pada ≤640 px sidebar menjadi bilah navigasi bawah, kartu satu kolom, toolbar dendrogram vertikal, dendrogram muat di layar tanpa geser, dan Focus memakai panel bawah (bottom sheet).
- **Ekspor** — CSV tabel keanggotaan, CSV cluster terpilih, CSV perbandingan cutoff, dan XLSX lima sheet (Summary, Cluster membership, Compound assignment, Reference groups, Cutoff comparison). Di aplikasi desktop, setiap ekspor membuka dialog **Save As** bawaan Windows.
- **Aplikasi desktop Windows** — exe mandiri (PyInstaller + pywebview) dengan splash screen, ikon aplikasi, dan wizard installer Inno Setup (shortcut Start menu dan desktop, uninstaller).

## Ketidaksesuaian pada input (dicatat sebelum implementasi)

1. **Jumlah senyawa.** CSV `gower_distance (2).csv` berisi **140 senyawa** (A0696–A0832, ditambah IBUPROFEN, 5IKR, 2OYU), bukan 132 seperti di mockup/deskripsi. Aplikasi selalu melaporkan jumlah aktual dari CSV.
2. **Nama referensi di Figma tidak ada di CSV.** ASPIRIN dan MEFENAMIC ACID tidak ditemukan. Referensi default diambil dari kandidat yang benar-benar ada di CSV, yaitu **IBUPROFEN, 5IKR, 2OYU**. Semua senyawa lain dapat dipilih lewat pencarian multi-pilih.
3. **Cutoff default.** Notebook sumber memakai `CUTOFF = 0.30`; Figma menampilkan 0.200. Aplikasi memakai default **0.300** agar konsisten dengan notebook; nilai lain dapat diketik/digeser. Pada Average linkage, cutoff 0.20 menghasilkan **116 cluster / 93 singleton**, bukan 13 cluster seperti tampilan Figma — angka Figma berasal dari data/kondisi yang berbeda dan tidak dapat direproduksi dari CSV ini.
4. **Gambar dendrogram referensi.** `dendrogram_average_cut0.2.png` bukan berasal dari 140 senyawa di CSV ini; gambar tersebut hanya dipakai sebagai acuan gaya visual, bukan data.
5. **Rentang jarak dan slider.** Jarak off-diagonal CSV berkisar **0.1199954–0.5893545** (rata-rata 0.3521005). Slider awal tetap 0.000–0.500 sesuai permintaan; input manual menerima 0–1 dan slider otomatis memanjang bila cutoff > 0.5. Sumbu horizontal selalu mencakup tinggi merge maksimum.
6. **Metode linkage.** Notebook memakai `["average", "complete", "single", "ward"]` dan sudah memperingatkan bahwa Ward bukan pilihan ideal untuk Gower. Prompt mewajibkan Single, Complete, Average, Weighted; **Weighted ditambahkan** (tidak ada di notebook), **Ward disediakan sebagai Ward\*** dengan peringatan kompatibilitas (Ward mengasumsikan jarak Euclidean kuadrat; Gower tidak selalu Euclidean), dan **centroid/median tidak disediakan** karena tidak kompatibel secara matematis dengan dissimilaritas non-Euclidean.
7. **Format CSV.** Baris header memiliki sel indeks kosong di awal; matriks 140 × 140, simetris tepat, diagonal nol, tanpa missing value dan tanpa nama ganda. Detail di [docs/CSV_FORMAT.md](docs/CSV_FORMAT.md).

## Struktur folder

```text
.
├── run.py                         # Launcher lokal (HOST/PORT via env)
├── desktop.py                     # Entry point desktop pywebview + splash + Save As
├── admet_desktop.spec             # Konfigurasi PyInstaller (icon, datas)
├── installer.iss                  # Skrip wizard installer Inno Setup
├── assets/                        # Ikon aplikasi (.ico/.png) dan gambar wizard
├── requirements.txt               # Dependensi Python
├── package.json                   # Hanya "type": "module" + skrip tes Node (tanpa dependensi)
├── sample_data/
│   └── gower_distance.csv         # Salinan identik byte-per-byte dari CSV asli
├── backend/
│   ├── engine.py                  # Validasi CSV, linkage + OLO, cutoff, referensi, perbandingan
│   ├── exports.py                 # Pembuat XLSX 5 sheet
│   └── main.py                    # FastAPI, Store + cache linkage, endpoint REST, static mount
├── static/
│   ├── index.html                 # Semua tampilan: explorer, datasets, references, settings, modal
│   ├── css/styles.css
│   └── js/
│       ├── api.js                 # Pembungkus fetch + unduhan file
│       ├── tree-logic.js          # Logika murni: buildTree, cache cluster, hoverLeaf, hoverMerge
│       ├── dendrogram.js          # Renderer SVG, zoom/pan, cutoff, hover role, tooltip trigger
│       └── app.js                 # State, event, tabel, perbandingan, ekspor, referensi, unggah
├── tests/
│   ├── test_engine.py             # 18 tes validasi Python (FastAPI TestClient + SciPy independen)
│   └── tree_logic.test.mjs        # 10 tes Node untuk branch traversal
├── docs/
│   ├── ALGORITHM.md               # Algoritma clustering, cutoff, referensi, perbandingan
│   ├── CSV_FORMAT.md              # Format dan aturan validasi CSV
│   ├── BRANCH_TRAVERSAL.md        # Algoritma dan visual branch hover/neon glow
│   ├── USAGE.md                   # Panduan penggunaan aplikasi
│   └── VALIDATION.md              # Bukti dan hasil pengujian ilmiah
└── file input asli:
    ├── Clustering_Gower_Otomatis (1).ipynb
    ├── gower_distance (2).csv
    ├── ADMET Gower Cluster Explorer.pdf
    ├── dendrogram_average_cut0.2.png
    └── Sintetis_140_senyawa.xlsx
```

## Instalasi

Prasyarat: Python 3.10+ (diuji dengan Python 3.12) dan browser desktop modern. Node.js 18+ hanya diperlukan untuk menjalankan tes logika frontend; aplikasi tidak memerlukan `npm install`.

```bash
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Dependensi: `fastapi`, `uvicorn[standard]`, `numpy`, `scipy`, `pandas`, `openpyxl`, `python-multipart`, `httpx`.

## Menjalankan aplikasi

```bash
python run.py
```

Buka <http://localhost:3000>. Dataset contoh `sample_data/gower_distance.csv` dimuat otomatis saat server mulai. Port dan host dapat diubah:

```bash
PORT=8080 HOST=127.0.0.1 python run.py
# atau
uvicorn backend.main:app --host 0.0.0.0 --port 3000
```

Dokumentasi OpenAPI otomatis tersedia di `/docs`.

## Aplikasi desktop Windows

Rilis GitHub menyediakan dua paket:

- **`ADMET-Gower-Cluster-Explorer-Setup.exe`** — wizard installer (disarankan). Membuat shortcut Start menu dan desktop, serta entri uninstaller di Control Panel.
- **`ADMET-Gower-Cluster-Explorer-windows.zip`** — versi portable; ekstrak seluruh folder lalu jalankan `ADMET Gower Cluster Explorer.exe`.

Panduan build lokal dan konfigurasi installer ada di [BUILD_WINDOWS.md](BUILD_WINDOWS.md).

### Endpoint REST

| Metode | Path | Fungsi |
|---|---|---|
| GET | `/api/state` | Dataset aktif, laporan validasi, default, daftar metode |
| POST | `/api/dataset/upload` | Unggah CSV (multipart `file`); 422 bila tidak valid |
| POST | `/api/dataset/sample` | Muat ulang dataset contoh bawaan |
| POST | `/api/linkage` | Hitung/ambil linkage + OLO untuk `method` |
| POST | `/api/analyze` | Potong linkage di `cutoff` dan lacak `references` |
| POST | `/api/compare` | Bandingkan beberapa `cutoffs` pada linkage yang sama |
| POST | `/api/export/xlsx` | Unduh buku kerja XLSX |
| GET | `/api/template/excel` | Unduh templat Excel hitung Gower |
| GET | `/api/template/gower` | Unduh templat CSV matriks Gower |
| POST | `/api/gower/inspect` | Baca berkas Excel (multipart `file`); deteksi sheet, senyawa, variabel |
| POST | `/api/gower/compute` | Hitung matriks Gower dari token unggahan; pasang sebagai dataset aktif |

## Pengujian

```bash
.venv/bin/python -m unittest discover -s tests -v   # 18 tes: semua lulus
node tests/tree_logic.test.mjs                      # 10 tes: semua lulus
```

Hasil validasi ringkas terhadap dataset yang dilampirkan (Average linkage, SciPy independen):

| Cutoff | Cluster | Singleton |
|---:|---:|---:|
| 0.10 | 140 | 140 |
| 0.15 | 135 | 130 |
| 0.20 | 116 | 93 |
| 0.25 | 63 | 19 |
| 0.30 (default notebook) | 27 | 1 |
| 0.36 | 4 | 0 |

Rincian bukti ada di [docs/VALIDATION.md](docs/VALIDATION.md).

## Ekspor

- **EXPORT CLUSTER CSV** (inspector): anggota cluster terpilih.
- **EXPORT CSV** (tabel): seluruh baris tabel keanggotaan sesuai urutan tampilan.
- **EXPORT COMPARISON CSV**: ringkasan cutoff yang dibandingkan dan stabilitas referensi.
- **EXPORT XLSX**: lima sheet — Summary, Cluster membership, Compound assignment, Reference groups, Cutoff comparison.
- CSV memakai BOM UTF-8, pemisah koma, dan pelindung injeksi formula (`=`, `+`, `-`, `@` diberi awalan `'`). XLSX juga menetralkan sel teks berisiko formula.
- Kompilasi XLSX tetap di backend (`backend/exports.py`); di aplikasi desktop, hasilnya dikirim ke `desktop.py` lalu disimpan lewat dialog Save As. Di browser, file diunduh seperti biasa.

## Dokumentasi lanjutan

- [Algoritma clustering dan cutoff](docs/ALGORITHM.md)
- [Format CSV dan validasi](docs/CSV_FORMAT.md)
- [Branch traversal dan neon glow](docs/BRANCH_TRAVERSAL.md)
- [Panduan penggunaan](docs/USAGE.md)
- [Laporan validasi](docs/VALIDATION.md)
