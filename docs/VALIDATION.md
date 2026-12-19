# Laporan Validasi Ilmiah dan Pengujian

Tanggal verifikasi: 17 Desember 2026.

Lingkungan uji: Python 3.12.3, NumPy 2.5.5, SciPy 1.18.1, Pandas 3.1.2, FastAPI 0.168.1, Uvicorn 0.58.0, openpyxl 3.1.5, httpx 0.29.0, Node.js v24.22.1. Pengujian browser memakai Chromium pada panel preview (viewport desktop 1440, 1280, 1024, 900, 768 px).

Perintah uji:

```bash
.venv/bin/python -m unittest discover -s tests -v   # 18 tes, OK
node tests/tree_logic.test.mjs                      # 10 tes, lulus semua
```

## A. Validasi Gower

- `sample_data/gower_distance.csv` identik byte-per-byte dengan `gower_distance (2).csv` (tes `test_sample_csv_is_byte_copy_of_original`).
- Matriks aktif yang dipakai engine sama persis dengan matriks hasil pembacaan CSV asli: nama, nilai, matriks tersimetrisasi, dan array `condensed` (`test_csv_validation_matches_original_matrix`).
- Laporan validasi: 140 senyawa, 140 × 140, bujursangkar, label baris = kolom, simetris (`max |M − Mᵀ| = 0`), diagonal nol, 0 sel hilang, 0 duplikat, rentang off-diagonal 0.1199954–0.5893545, rata-rata 0.3521005, semua nilai di [0, 1].
- Aplikasi tidak memiliki kode perhitungan Gower; tidak ada nilai yang diubah (selain simetrisasi `(M + Mᵀ)/2` dan diagonal nol setelah validasi, seperti notebook).

## B. Validasi linkage

Pipeline independen di tes: Pandas membaca CSV asli → simetrisasi → `squareform` → `linkage(condensed, method)` → `optimal_leaf_ordering(...)` → `leaves_list` / `fcluster`.

Hasil untuk kelima metode (`test_linkage_matches_independent_scipy_pipeline_for_all_methods`):

| Metode | Matriks Z vs SciPy | Topologi merge | Urutan daun OLO | `max_height` |
|---|---|---|---|---|
| Single | identik, atol 1e-12 | sama | sama | 0.253469 |
| Complete | identik, atol 1e-12 | sama | sama | 0.589354 |
| Average | identik, atol 1e-12 | sama | sama | 0.368977 |
| Weighted | identik, atol 1e-12 | sama | sama | 0.390851 |
| Ward* | identik, atol 1e-12 | sama | sama | 0.999884 |

- Tes `test_olo_changes_leaf_order_at_least_for_average` membuktikan OLO aktif: urutan daun Average dengan OLO berbeda dari urutan tanpa OLO, tetapi hasil `fcluster` tetap cocok.
- Tes `test_source_notebook_constants_and_calls` memverifikasi notebook sumber memang memuat `CUTOFF = 0.30`, `METODE = ["average", "complete", "single", "ward"]`, `optimal_leaf_ordering(linkage(...))`, `fcluster(Z, t=cut, criterion="distance")`, dan `def palet_cluster`.
- Cache: panggilan `/api/linkage` kedua untuk metode yang sama mengembalikan `linkage_computed: false` dan `Z` identik. `/api/analyze` pada beberapa cutoff, `/api/compare`, dan ekspor XLSX memakai cache (`linkage_computed: false`).
- Metode tidak valid (`centroid`, `median`, `unknown`) ditolak 422 dan tidak ada di daftar metode (`test_invalid_or_incompatible_methods`).
- Jumlah cluster/singleton pada cutoff 0.30: Single 1/0; Complete 50/2; Average 27/1; Weighted 29/1; Ward* 54/2.

## C. Validasi cutoff

Independent: `fcluster(Z_ref, t=cutoff, criterion="distance")` dengan `Z_ref` hasil pipeline independen. Hasil tes `test_cutoff_membership_matches_independent_fcluster` (Average):

| Cutoff | Cluster | Singleton | Kecocokan anggota dengan SciPy |
|---:|---:|---:|---|
| 0.10 | 140 | 140 | identik |
| 0.15 | 135 | 130 | identik |
| 0.20 | 116 | 93 | identik |
| 0.25 | 63 | 19 | identik |
| 0.30 | 27 | 1 | identik |
| 0.36 | 4 | 0 | identik |

- Himpunan anggota tiap cluster, `compound_cluster`, dan `leaf_cluster` sama dengan label `fcluster` independen.
- `test_moving_cutoff_does_not_recompute_linkage`: setelah satu kali pemanasan cache, seluruh perubahan cutoff 0.20 → 0.25 → 0.36 → 0.10 → 0.30, `/api/compare`, dan ekspor mengembalikan `linkage_computed: false`.
- Validasi nilai cutoff di luar [0, 1] menghasilkan HTTP 422.

## D. Validasi senyawa referensi

- `test_default_references_only_use_names_present_in_csv`: default = `IBUPROFEN, 5IKR, 2OYU`; ASPIRIN, MEFENAMIC ACID, CELECOXIB, ETORICOXIB tidak ada di CSV dan tidak dipilih. Untuk dataset tanpa nama kandidat, default kosong.
- `test_reference_validation`: referensi tak dikenal → HTTP 422; duplikat dalam request dirapikan menjadi satu referensi dan satu kelompok.
- `test_reference_tracking_and_group_deduplication`:
  - 0.30 → 3 kelompok: C4 (6, IBUPROFEN), C13 (7, 2OYU), C20 (5, 5IKR);
  - 0.36 → 2 kelompok: C2 (102, IBUPROFEN + 2OYU), C3 (22, 5IKR); tidak ada cluster ganda; setiap referensi muncul tepat satu kali;
  - 0.50 → 1 kelompok: C1 (140, ketiga referensi).
- `test_compare_cutoffs_reference_placement_and_stability`: penempatan referensi di 0.10–0.36 cocok dengan `fcluster` independen; perubahan 0.20 → 0.25 menambahkan A0772 + A0817 untuk IBUPROFEN, A0737 + A0778 untuk 5IKR, dan A0782 untuk 2OYU; pada 0.36 kelompok IBUPROFEN + 2OYU bertanda `merged` (ukuran sebelum 6 + 7 = 13, sesudah 102); stabilitas `grouped_with_any_cutoff` IBUPROFEN = 2OYU.
- Palet: `test_cluster_palette_follows_notebook` memeriksa urutan tab20 (C1 biru, C2 oranye, C3 hijau, C4 merah) dan singleton abu-abu `#8c8c8c`.

## E. Validasi branch hover

### Tes unit Node (10 tes, semua lulus)

- `buildTree`: parent/anak, ukuran, posisi baris, `leavesUnder`, `mergesUnder`.
- `buildClusterIndex`: node seragam hanya di bawah cutoff; node di atas cutoff bernilai 0.
- `hoverLeaf`: cluster C1 {0,1,2,3} → 9 segmen primary + 2 context; subtree saudara tidak menyala; anggota lain di cluster yang sama memberi hasil identik; singleton → 0 primary + 4 context (hanya jalur leluhur).
- `hoverMerge`: node di bawah cutoff → `uniformCluster` terisi, satu cluster, semua segmen primary; node di atas cutoff (h 0.40 > 0.30) → `uniformCluster = null`, dua cluster terpisah {4} dan {5}, node itu sendiri context; akar → 3 cluster, node 9 dan 10 context, sub-node 6/7/8 primary, akar tidak pernah primary.
- Semua merge node diuji konsistensinya: primary dan context saling eksklusif, jumlah daun per cluster = jumlah daun subtree.
- `clusterRowRange`, `computeXMax`, `axisStep` sesuai rumus notebook/dendrogram.

### Pemeriksaan browser (Chromium)

Dijalankan otomatis lewat skrip browser pada aplikasi yang berjalan; bukan bagian dari suite tes yang tersimpan di repo.

| Kasus | Pengamatan |
|---|---|
| Hover daun IBUPROFEN (Average 0.30) | Tooltip menampilkan IBUPROFEN, ★ Reference, C4, 6 compounds; 15 segmen primary, 12 segmen context, 6 daun aktif, 134 daun diredupkan; glow `drop-shadow` merah terlihat |
| Hover cabang di bawah cutoff | Merge tinggi 0.2239 (subtree C25, 3 senyawa): tooltip "At or below cutoff 0.300 · One cluster: C25"; 6 segmen primary, 0 context |
| Hover akar di atas cutoff | Tinggi 0.3690: tooltip "Above cutoff 0.300 · Spans 27 clusters — not one cluster at this cutoff", 140 senyawa turunan; 339 segmen primary + 78 context; garis di atas cutoff amber putus-putus |
| Toggle OFF + hover daun | Tidak ada tooltip, `has-focus` tidak aktif, 0 segmen primary/context, 0 daun aktif, 0 daun diredupkan; zoom tetap berfungsi (100% → 120%); toggle kembali ON normal |
| Klik daun A0721 | Cluster berpindah ke C12 (sesuai `leaf_cluster`); pita dan inspector ikut berubah |
| Klik cabang di bawah cutoff | Cluster berpindah ke C25; inspector menampilkan 7 anggota C25 |
| Klik baris tabel | Cluster berpindah ke C18; inspector dan tabel tersinkron |
| Pan (drag) | `scrollTop` berubah 120 → 210, kelas `is-panning` hilang setelah mouse up, pemilihan cluster tidak berubah |
| Zoom / Reset / Pencarian | Zoom 100 → 120 → 80 → 100%; pencarian "ibu" 1/1, "a08" 1/33 dengan navigasi next 2/33, clear mengosongkan; gulir ke daun cocok |

Catatan perbaikan selama pengujian browser:

- Selektor CSS `has-focus` semula tidak cocok dengan kelas yang dipasang pada SVG sehingga glow/dimming belum tampak; sudah diperbaiki menjadi `.dendro-svg.has-focus ...` dan diverifikasi lewat `getComputedStyle`.
- Opasitas pita cluster terpilih saat hover terlalu kuat (0.35); diturunkan menjadi 0.05.
- Pointer capture pada `pointerdown` membuat klik daun/cabang tertarget ke viewport sehingga pemilihan gagal; capture dipindahkan ke saat drag benar-benar dimulai (gerakan > 5 px). Setelah perbaikan, klik daun dan klik cabang memilih cluster dengan benar; drag-pan tetap bekerja.

## F. Validasi UI, unggah, dan ekspor

Pemeriksaan browser (skrip otomatis Chromium):

- **Cutoff**: slider ke 0.36 → 4 cluster/0 singleton, 2 kelompok referensi (C2 IBUPROFEN + 2OYU, C3 5IKR); input manual 0.20 → 116/93; input 1.5 → pesan galat dan nilai tetap 0.200; input 0.55 → 1 cluster, slider max memanjang ke 0.550; kembali 0.300 → 27/1. Hanya request `/api/analyze` dan `/api/compare` yang terkirim, tanpa `/api/linkage`.
- **Strategi Max clusters**: masuk mode menampilkan slider target clusters (1–140); target 5 → cutoff 0.357/5 cluster; target 140 → cutoff 0.000/140 singleton; tidak ada request linkage; kembali ke Distance lalu 0.300 → 27/1.
- **Metode**: Weighted → 29/1, Ward* → 54/2 dengan catatan peringatan, kembali Average → 27/1; setiap perubahan metode memanggil `/api/linkage` + `/api/analyze` + `/api/compare`.
- **Referensi**: tampilan References memuat 140 kotak centang; pencarian menyaring daftar (mis. "ibu" hanya menampilkan IBUPROFEN); menambah A0696 memberi warna ke-4; *Use defaults* kembali ke 3 referensi; menghapus IBUPROFEN menyisakan 5IKR + 2OYU dan chip inspector ikut berubah.
- **Tabel**: pencarian "IBUPROFEN" → 1 dari 27 baris; filter `ref:IBUPROFEN` / bersyarat referensi tersedia; filter *Singleton (1)* → 1 baris; sortir Compound count menurun (12, 12, 10, 9, 8) lalu menaik (1, 2, 2, 2, 2); indikator `aria-sort` diatur; klik baris memilih cluster.
- **Perbandingan cutoff**: default 0.10/0.15/0.20/0.25 → (140/140), (135/130), (116/93), (63/19); tambah 0.30 → 27/1; duplikat 0.30 ditolak dengan toast; hapus 0.30 dan reset default bekerja; input 2 ditolak.
- **Unggah valid**: matriks kecil 4 × 4 → dataset diganti (4 senyawa), validasi lolos, 2 cluster {R1,R2}, {R3,R4}, referensi default kosong, perbandingan cutoff ikut dihitung.
- **Unggah tidak valid**: CSV tidak simetris (selisih 0.15) → HTTP 422, laporan "Validation failed", pesan `Matrix is not symmetric...`, dataset aktif tetap matriks 4 senyawa dan clustering tetap 2 cluster; setelah *Load bundled sample*, dataset 140 senyawa dimuat ulang.
- **Drag-and-drop**: simulasi `drop` File CSV 4 senyawa di area drop → kelas `is-dragover` aktif saat drag, dataset `drop-test.csv` termuat dan lolos validasi.
- **Ekspor**: empat unduhan berhasil — `cluster_membership_average_cut0.3.csv` (27 baris + header), `cluster_C18_average_cut0.3.csv` (2 anggota), `cutoff_comparison_average.csv` (4 cutoff + bagian stabilitas), `admet_clusters_average_cut0.3.xlsx` (5 sheet: Summary 19 baris, Cluster membership 28 baris, Compound assignment 141 baris, Reference groups 4 baris, Cutoff comparison 12 baris). Tes Python memverifikasi isi XLSX dan penetralan injeksi formula.
- **Modal & Settings**: panduan 6 bagian terbuka/tertutup lewat tombol, ×, dan Escape; opsi *Show cluster code* menambahkan `[C#]` pada label (`A0805 [C1]`); reset mengembalikan preferensi dan label tanpa kode.
- **Responsif laptop (zoom-out CSS)**: pada 1440 px skala 95%, 1366 px 90%, 1280 px 86%, 1100 px 78%, 1024 px 78%, 920 px 75%. Di semua lebar tersebut tidak ada overflow horizontal, sidebar tetap setinggi layar (768 px pada viewport 768 px), grid tetap dua kolom, dan SVG dendrogram muat di area tampilnya (mis. 1024 px: SVG 570 px lokal di area 572 px; 920 px: SVG 482 px di area 484 px). Saat Focus aktif skala kembali 100% dan kartu tetap memenuhi viewport (1366 × 768).
- **Tablet & ponsel**: pada 900/768 px (≤900 px) skala 100%, sidebar menjadi rel 76 px, workspace satu kolom, kontrol dua kolom; pada 640/390/360/320 px sidebar menjadi bilah bawah setinggi 58–79 px di dasar viewport, kartu satu kolom, tanpa overflow horizontal. Navigasi bawah membuka semua tampilan (Datasets, References, Cutoff comparison, Settings) dan tombol **?** membuka panduan; modal muat di dalam layar (390 × 844: 355 × 760). Lebar SVG dendrogram 320 px pada 390 px (muat penuh di area 325 px) dan 320 px pada 360 px (area 295 px, dapat digeser).
- **Focus di ponsel (390 × 844)**: kartu dendrogram 390 × 844; panel bawah di (8, 400) berukuran 374 × 434 untuk Control card dan 374 × 506 untuk Membership card (maks. 60% tinggi layar); seret panel → pindah ke (8, 280) dengan lebar dan tepi kanan tetap; tombol **–** mengecilkan panel ke 54 px; tab berganti satu per satu; Escape mengembalikan kartu kontrol ke header dan kartu membership ke bawah dendrogram tanpa sisa penanda, lalu SVG menyesuaikan ke 320 px. Mengubah ukuran jendela saat Focus mengembalikan panel ke posisi bawaan.

## Keterbatasan pengujian

- Pengujian browser di atas adalah skrip manual-terotomatisasi pada sesi Chromium, bukan suite E2E yang tersimpan; hanya tes Python dan Node yang dapat dijalankan ulang langsung dari repo.
- Pengujian hanya dilakukan di Chromium; Safari/Firefox belum diuji.
- Dataset yang diuji: 140 senyawa dan matriks kecil 4 senyawa. Kinerja untuk ribuan senyawa belum diukur.
- Threshold tampilan responsif di bawah 768 px tidak menjadi target utama (aplikasi ditujukan untuk desktop).
