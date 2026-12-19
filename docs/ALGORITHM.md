# Algoritma Clustering

Dokumen ini menjelaskan pipeline ilmiah yang dipakai `backend/engine.py` dan bagaimana hasilnya dijaga konsisten dengan notebook sumber `Clustering_Gower_Otomatis (1).ipynb`.

## 1. Sumber kebenaran: matriks Gower dari CSV

Aplikasi **tidak pernah menghitung ulang jarak Gower**. CSV yang diunggah adalah sumber kebenaran (setara cabang `SUMBER = "csv"` di notebook). Setelah validasi lolos:

1. Matriks `M` dibaca sebagai array `float64` dengan urutan senyawa sesuai baris CSV.
2. Simetrisasi halus: `sym = (M + M.T) / 2`, lalu diagonal diisi `0`. Langkah ini sama dengan notebook untuk menghilangkan selisih pembulatan sangat kecil (toleransi simetri 1e-6).
3. Bentuk terkompresi: `condensed = scipy.spatial.distance.squareform(sym, checks=False)`.

Tidak ada langkah normalisasi, standardisasi, atau perhitungan ulang dissimilaritas.

## 2. Linkage + optimal leaf ordering

Untuk setiap metode, engine menjalankan dua panggilan SciPy yang identik dengan notebook:

```python
raw = linkage(condensed, method=method)
Z   = optimal_leaf_ordering(raw, condensed)
```

- `Z` adalah matriks linkage `(n-1) × 4`: `[left, right, height, size]`. Id daun `0..n-1`; merge ke-`i` (0-based) diberi id `n + i`; akar `2n - 2`.
- **Optimal leaf ordering selalu aktif untuk semua metode**, sesuai notebook. OLO hanya mengubah urutan daun (flip sibling subtree) untuk membuat senyawa mirip berdekatan di sumbu vertikal; jarak merge dan keanggotaan tidak berubah. Urutan daun diambil dari `leaves_list(Z)`.
- `Z` disimpan di cache `Store.linkage_cache[method]` per dataset. Cache dikosongkan saat dataset baru diunggah/dimuat ulang. Perubahan cutoff, referensi, perbandingan, dan ekspor memakai `Z` yang sama.

Payload API `/api/linkage` memuat `merges` (id, left, right, height, size), `leaf_order`, `max_height`, `cophenetic`, `x_max`, dan flag `linkage_computed` (true hanya saat cache belum ada).

## 3. Metode linkage dan kompatibilitas Gower

| Metode | Label UI | Sumber notebook | Kompatibel dengan Gower | Catatan |
|---|---|---|---|---|
| `single` | Single | Ya | Ya | Tetangga terdekat; valid untuk dissimilaritas apa pun |
| `complete` | Complete | Ya | Ya | Tetangga terjauh; valid untuk dissimilaritas apa pun |
| `average` | Average (default) | Ya | Ya | UPGMA; valid untuk dissimilaritas apa pun |
| `weighted` | Weighted | Tidak (ditambahkan) | Ya | WPGMA; bobot subtree seimbang; diminta pada spesifikasi |
| `ward` | Ward* | Ya | **Tidak secara umum** | Mengasumsikan jarak Euclidean kuadrat; Gower tidak selalu Euclidean |
| `centroid`, `median` | — | Tidak | Tidak | Tidak disediakan; membutuhkan geometri Euclidean dan dapat menghasilkan inversi pada dissimilaritas non-Euclidean |

**Ward\*** tetap disediakan karena notebook menghitungnya, tetapi:

- UI menampilkan lencana `Ward*` dan catatan peringatan di bawah panel kontrol.
- `METHOD_INFO["ward"]["valid_for_gower"] = False`; nilai ini juga ditulis di sheet Summary XLSX.
- Tinggi merge Ward tidak berada pada skala jarak Gower biasa. Karena itu sumbu horizontal diperluas mengikuti `max_height` (hingga sekitar 1.04 pada dataset contoh), dan interpretasi cutoff harus dilakukan dengan hati-hati.
- `centroid` dan `median` ditolak dengan HTTP 422; UI tidak menawarkannya.

## 4. Pemotongan dendrogram (cutoff)

Cutoff adalah **ketinggian jarak Gower** pada sumbu horizontal. Pemotongan memakai panggilan notebook:

```python
labels = fcluster(Z, t=cutoff, criterion="distance")
```

Aturannya: setiap merge dengan `height <= cutoff` menggabungkan kedua anaknya menjadi satu cluster datar. Karena hanya `fcluster` yang dipanggil pada `Z` yang sudah di-cache, menggeser slider atau mengetik cutoff tidak pernah menghitung ulang linkage (`linkage_computed: false` pada respons `/api/analyze`).

- Rentang cutoff: `0 <= cutoff <= 1` (divalidasi backend; UI membulatkan ke 3 desimal).
- Slider awal: `0.000–0.500`, langkah `0.001`. Bila cutoff manual > 0.5, slider memanjang hingga nilai cutoff tersebut.
- Garis cutoff dan label `CUT-OFF = 0.xxx` memakai skala x yang sama dengan segmen cabang:

  ```text
  x(d) = plotRight - (d / xMax) * (plotRight - plotLeft)
  xMax = ceil(max(max_height, cutoff, slider_max) * 1.04 * 20) / 20   (bila <= 1)
  ```

  Sehingga garis cutoff tepat berada di posisi jarak cutoff pada sumbu. Sumbu mengecil ke kanan: daun (jarak 0) di kanan, jarak besar di kiri.

- Jumlah cluster, singleton, cluster terbesar, dan anggota dihitung dari `labels` (bukan dari kedekatan visual). `leaf_cluster[leafId]` disimpan agar frontend dapat membangun cache uniform-subtree.

### Strategi "Max clusters"

Strategi ini bekerja pada hierarki yang sama tanpa linkage baru. Engine/frontend menurunkan daftar jumlah cluster yang **mungkin dicapai** dari tinggi merge unik:

```text
mulai dari k = n pada cutoff 0
untuk setiap tinggi unik h: k = n - jumlah merge dengan tinggi <= h
```

Slider "Target clusters" bergerak di antara nilai `k` tersebut dan menetapkan cutoff ke tinggi merge terkait. Bila jumlah cluster saat ini tidak terjangkau (karena beberapa merge bertinggi sama), mode ini memilih jumlah terjangkau terdekat. Mengetik atau menggeser cutoff Gower langsung otomatis kembali ke strategi **Distance**.

## 5. Warna cluster

`cluster_palette` meniru `palet_cluster` notebook:

- Singleton: abu-abu `#8c8c8c`.
- Cluster non-singleton diurutkan berdasarkan id cluster; warna diambil dari `tab20` dengan urutan indeks genap lebih dulu, lalu indeks ganjil.
- Setelah 20 cluster non-singleton: HSV *golden angle* (`hue = order * 0.618034`), saturasi 0.7, value 0.9.
- `color` adalah warna palet asli (dipakai untuk latar/chip). `ink_color` adalah versi kontras-aman yang digelapkan bila luminans terlalu tinggi; garis cabang, label, dan titik memakai `ink_color` agar terbaca di kanvas putih.

Pada Average 0.30: C1 `#1f77b4`, C2 `#ff7f0e`, C3 `#2ca02c`, C4 `#d62728`, dan C27 singleton `#8c8c8c`.

## 6. Pelacakan referensi

Referensi adalah daftar nama senyawa yang dipilih pengguna; nama harus ada di dataset aktif (nama tidak dikenal → HTTP 422). Default hanya memilih kandidat yang ada di CSV dengan urutan prioritas `IBUPROFEN, ASPIRIN, MEFENAMIC ACID, CELECOXIB, ETORICOXIB, 5IKR, 2OYU`; untuk dataset ini hasilnya `IBUPROFEN, 5IKR, 2OYU`.

Untuk setiap referensi `r`, engine mencari `cid = labels[index(r)]`:

- `reference_info`: nama, cluster, kode `C{cid}`, ukuran cluster, warna.
- `reference_groups`: dikelompokkan **per cluster** (bukan per referensi). Semua referensi yang berada di cluster yang sama digabung menjadi satu entri berisi `references` (urut sesuai urutan pilih) dan `members`. Dengan demikian tidak ada kelompok ganda/duplikat untuk cluster yang sama.
- Tabel keanggotaan menampilkan satu baris per cluster; kolom referensi menampilkan semua referensi cluster itu.

Contoh pada Average linkage:

| Cutoff | Kelompok referensi |
|---:|---|
| 0.30 | C4 (6, IBUPROFEN), C13 (7, 2OYU), C20 (5, 5IKR) — 3 kelompok |
| 0.36 | C2 (102, IBUPROFEN + 2OYU), C3 (22, 5IKR) — 2 kelompok |
| 0.50 | C1 (140, IBUPROFEN + 2OYU + 5IKR) — 1 kelompok |

Pada Average linkage, IBUPROFEN dan 2OYU bergabung pada tinggi merge 0.357444; 5IKR bergabung dengan mereka pada 0.361474. Jarak Gower mentah antarpasangan berbeda (IBU–5IKR 0.397732, IBU–2OYU 0.422959, 5IKR–2OYU 0.327798); karena itu angka cutoff harus dibaca dari tinggi merge linkage, bukan jarak pasangan mentah.

## 7. Perbandingan cutoff

`/api/compare` memakai `Z` yang sama untuk semua cutoff yang diminta (maksimal 12, duplikat dihapus, diurutkan naik). Untuk tiap cutoff dihitung:

- `cluster_count`, `singleton_count`, `largest_cluster_size`;
- `reference_info` dan `reference_groups` (dedup per cluster);
- `changes` terhadap cutoff sebelumnya pada daftar: untuk tiap kelompok referensi saat ini, bandingkan himpunan anggota cluster sekarang dengan gabungan cluster sebelumnya milik referensi yang sama:
  - `kind = "continuing"` bila semua referensi kelompok berasal dari satu cluster sebelumnya (termasuk referensi tunggal);
  - `kind = "merged"` bila kelompok menyatukan referensi dari beberapa cluster sebelumnya;
  - `added`, `removed`, `size_before`, `size_after`, `jaccard = |inter| / |union|`.

Stabilitas per referensi berisi lintasan `trajectory` (cutoff → kode cluster → ukuran), `grouped_with_all_cutoffs` (referensi yang selalu satu cluster di semua cutoff), `grouped_with_any_cutoff` (pernah satu cluster), dan `member_set_stable` (himpunan anggota identik di semua cutoff).

## 8. Konsistensi dengan notebook: hasil validasi

Tes `tests/test_engine.py` mengambil CSV asli, menghitung pipeline SciPy sendiri (`linkage` → `optimal_leaf_ordering` → `fcluster`), lalu membandingkan dengan API:

- seluruh lima metode: matriks `Z` identik pada toleransi `1e-12`, topologi merge identik, `leaf_order` identik, `max_height` identik;
- pada Average, membuktikan OLO benar-benar mengubah urutan daun dibanding linkage tanpa OLO (urutan berbeda, anggota cluster tetap sesuai `fcluster`);
- cutoff 0.10, 0.15, 0.20, 0.25, 0.30, 0.36: himpunan anggota tiap cluster identik dengan `fcluster(Z, t=cutoff, criterion="distance")` independen;
- perbandingan cutoff: jumlah cluster/singleton dan penempatan referensi cocok dengan `fcluster` independen.

Ringkasan jumlah cluster/singleton pada cutoff 0.30 untuk dataset contoh:

| Metode | Cluster | Singleton | `max_height` |
|---|---:|---:|---:|
| Single | 1 | 0 | 0.253469 |
| Complete | 50 | 2 | 0.589354 |
| Average | 27 | 1 | 0.368977 |
| Weighted | 29 | 1 | 0.390851 |
| Ward* | 54 | 2 | 0.999884 |

Catatan: pada Single linkage cutoff 0.30 sudah melewati tinggi merge maksimum (0.2535), sehingga seluruh 140 senyawa menjadi satu cluster. Ini konsekuensi matematis single linkage, bukan kesalahan implementasi.
