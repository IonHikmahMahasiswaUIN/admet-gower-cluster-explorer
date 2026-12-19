# Format CSV dan Validasi

## Format yang diharapkan

File CSV adalah **matriks jarak Gower bujur sangkar** dengan nama senyawa di baris pertama (kolom) dan kolom pertama (baris). Sel sudut kiri atas biasanya kosong.

Contoh:

```csv
,A0696,A0697,IBUPROFEN
A0696,0.0000000,0.3181586,0.4491520
A0697,0.3181586,0.0000000,0.4120331
IBUPROFEN,0.4491520,0.4120331,0.0000000
```

Dataset contoh `sample_data/gower_distance.csv` adalah salinan identik byte-per-byte dari `gower_distance (2).csv` yang dilampirkan:

- 140 senyawa: `A0696`–`A0832` (137), `IBUPROFEN`, `5IKR`, `2OYU`;
- header diawali sel kosong (kolom indeks);
- 140 baris data × 140 kolom numerik;
- simetris tepat (`max |M − Mᵀ| = 0`), diagonal nol, tanpa sel kosong/non-numerik, tanpa nama ganda;
- rentang off-diagonal 0.1199954–0.5893545, rata-rata 0.3521005;
- semua nilai berada di [0, 1].

## Aturan validasi

Validasi dijalankan di backend (`engine.validate_csv_bytes`) sebelum dataset dipasang. Bila ada satu saja pelanggaran, clustering tidak dijalankan.

| Pemeriksaan | Aturan | Contoh pesan kesalahan |
|---|---|---|
| File | Tidak kosong; dapat didekode (UTF-8 dengan/tanpa BOM, fallback latin-1) | `The file is empty.` |
| Ukuran | Maksimum 25 MB | HTTP 413 `CSV file is larger than 25 MB.` |
| Jumlah baris | Minimal 2 senyawa (header + 2 baris data) | `At least 2 compounds are required.` |
| Bentuk | Setiap baris data harus memiliki jumlah field sama dengan header | `Malformed CSV: ... row(s) do not have ... fields` |
| Bujur sangkar | Jumlah baris data = jumlah kolom nama | `Matrix is not square: ...` |
| Label | Nama baris sama persis dengan nama kolom dan berurutan | `Row labels do not match column labels (...)` |
| Nama kosong | Tidak boleh ada nama baris/kolom kosong | `Empty compound name(s) found: ...` |
| Duplikasi | Nama senyawa unik di baris dan kolom | `Duplicate compound names: ...` |
| Sel | Semua sel numerik, finite, tidak kosong; `NaN`/teks dihitung sebagai missing/non-numerik | `N missing or non-numeric cell(s). Example: row 'A', column 'B' = ''` |
| Simetri | `max |M − Mᵀ| <= 1e-6` | `Matrix is not symmetric (max |M − Mᵀ| = 0.15 > 1e-06)...` |
| Diagonal | `max |diag(M)| <= 1e-6` | `Diagonal is not zero (max |diag| = ... > 1e-06).` |
| Rentang | Semua nilai (termasuk diagonal) dalam `[-1e-6, 1 + 1e-6]` | `Values are outside the [0, 1] Gower range: ...` |

Catatan:

- Toleransi numerik mengikuti notebook: `TOL = 1e-6`.
- Label yang hanya berbeda spasi dibandingkan setelah `strip()`. Nama senyawa disimpan apa adanya setelah `strip()`.
- Nilai tidak diubah atau dibulatkan. Aplikasi tidak menghitung Gower; ia hanya memakai nilai yang diberikan.
- Simetrisasi `(M + Mᵀ)/2` dan diagonal nol dilakukan setelah validasi lolos, untuk menghilangkan beda pembulatan kecil, sama seperti notebook.

## Yang ditampilkan setelah upload

Kartu dataset dan laporan validasi menampilkan:

- nama file dan sumber (bundled sample / uploaded CSV);
- jumlah senyawa;
- dimensi baris × kolom;
- status validasi (Passed/Failed);
- jumlah sel kosong/non-numerik dan non-finite;
- rentang Gower off-diagonal (min–maks), rata-rata;
- status simetri beserta `max |M − Mᵀ|`;
- status diagonal nol dan `max |diag|`;
- duplikasi nama, squareness, kecocokan label, dan apakah nilai berada di [0, 1].

## Perilaku saat file tidak valid

- Endpoint `POST /api/dataset/upload` mengembalikan HTTP **422** dengan `detail.message`, `detail.errors` (daftar alasan), dan `detail.report` (laporan lengkap).
- **Dataset aktif tidak berubah.** File yang gagal tidak menggantikan dataset sebelumnya dan tidak mengubah cache linkage.
- UI menampilkan laporan validasi gagal berwarna merah dan pesan `Validation failed: CSV validation failed. The active dataset was not changed.`; tabel, dendrogram, dan angka cluster tetap menunjukkan dataset aktif sebelumnya.
- File kosong ditolak dengan 422; file > 25 MB ditolak dengan 413.

Contoh isi `detail.errors`:

```json
[
  "Matrix is not symmetric (max |M − Mᵀ| = 0.15 > 1e-06). The tolerance is 1e-6."
]
```

## Dataset contoh untuk pengujian

Selain CSV asli, pengujian memakai matriks kecil 4 × 4 yang valid:

```csv
,R1,R2,R3,R4
R1,0,0.10,0.50,0.60
R2,0.10,0,0.55,0.62
R3,0.50,0.55,0,0.20
R4,0.60,0.62,0.20,0
```

Pada Average linkage cutoff 0.30, matriks ini menghasilkan 2 cluster: `{R1, R2}` dan `{R3, R4}`. Karena tidak ada nama kandidat referensi default di dalamnya, referensi default kosong dan pengguna dapat memilih senyawa mana pun lewat tampilan *Reference compounds*.
