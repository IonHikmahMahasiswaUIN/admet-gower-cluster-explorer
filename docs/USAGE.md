# Panduan Penggunaan

Aplikasi dibuka di browser pada `http://localhost:3000` setelah menjalankan `python run.py`. UI memakai bahasa Inggris mengikuti desain Figma; dokumen ini menjelaskan arti setiap kontrol. Tata letak menyesuaikan layar laptop kecil dan ponsel (lihat bagian 12).

## Tata letak

- **Sidebar**: *Cluster explorer*, *Datasets*, *Reference compounds*, *Cutoff comparison*, *Settings*, dan tombol *Open Guide*. Pada tablet (≤900 px) sidebar menyempit menjadi rel ikon bertooltip; pada ponsel (≤640 px) sidebar menjadi bilah navigasi di bawah layar.
- **Topbar (header)**: baris atas berisi breadcrumb, judul `ADMET comparison · N compounds`, lencana status (`CSV LOADED`, `UPLOADING…`, `NO DATASET`). Di dalam header yang sama terdapat **panel header** (judul halaman *Gower distance dendrogram*, kartu dataset, dan kartu kontrol) yang sebelumnya berada di atas halaman explorer. Panel header hanya tampil di tampilan *Cluster explorer*.
- **Kartu dataset**: nama file, ringkasan jumlah senyawa, dimensi, rentang, simetri, missing, status validasi, tombol *Change CSV*.
- **Kartu kontrol**: metode linkage, cut height, dan cut strategy.
- **Dendrogram**: area utama dengan toolbar pencarian dan zoom; legenda serta petunjuk interaksi di bawahnya. Tombol **FOCUS** ada di kanan atas kartu.
- **Selection & clusters** (kanan): statistik cluster, referensi aktif, kelompok referensi (tanpa duplikat), cluster terpilih, tombol ekspor cluster.
- **Cluster membership**: tabel interaktif di bawah dendrogram.
- **Cutoff comparison**: perbandingan beberapa cutoff dan stabilitas referensi. Tersembunyi secara default; buka lewat tombol *SHOW CUTOFF COMPARISON* atau menu sidebar *Cutoff comparison*.
- **Modal panduan**: tombol *OPEN GUIDE* membuka ringkasan 6 bagian; tutup dengan tombol × atau Escape.

## 0. Menghitung Gower dari Excel (beranda)

- Di beranda, klik **Hitung Gower** pada kartu *Hitung Gower dari Excel* untuk membuka modal tiga langkah.
- **Langkah 1 — Unggah berkas**: seret & lepas atau pilih berkas `.xlsx`/`.xlsm` (maks. 25 MB). Format: nama senyawa di baris 1 mulai kolom D, nama variabel di kolom B mulai baris 2. Templat Excel dan templat CSV tersedia untuk disimpan.
- **Langkah 2 — Atur input**: pilih sheet, lalu periksa/ubah kolom awal, kolom akhir, dan kolom parameter. Nilai awal terisi otomatis dari berkas.
- **Langkah 3 — Hasil**: ringkasan jarak minimum/maksimum/rata-rata, pratinjau matriks 5 × 5, tombol **Simpan matriks Gower CSV** (di aplikasi desktop membuka dialog Save As), dan **Buka di cluster explorer** untuk memakai matriks sebagai dataset aktif.

## 1. Memuat data

- Dataset contoh dimuat otomatis saat server mulai.
- Buka **Datasets** untuk melihat dataset aktif dan laporan validasi.
- **Upload**: klik area drop atau tombol *Browse CSV*, pilih file `.csv`; atau seret file ke area drop. File juga dapat dijatuhkan ke halaman Datasets.
- Setelah unggah valid: nama file, jumlah senyawa, dimensi, rentang Gower, status simetri, jumlah missing, dan status validasi muncul di kartu dataset serta laporan validasi. Dataset aktif langsung diganti dan seluruh tampilan dihitung ulang.
- Jika file tidak valid: laporan merah menampilkan semua alasan (mis. tidak simetris, diagonal tidak nol, sel kosong, duplikat, nilai > 1, tidak bujursangkar). Dataset aktif sebelumnya tetap dipakai dan tidak ada clustering baru.
- Tombol *Load bundled sample* memuat ulang salinan `sample_data/gower_distance.csv`.

## 2. Memilih metode linkage

Pil di kartu kontrol: **Single**, **Complete**, **Average** (default), **Weighted**, **Ward\***.

- Mengganti metode menghitung linkage baru + OLO untuk metode tersebut, lalu memotongnya pada cutoff aktif. Cache linkage per metode di server membuat perpindahan kembali ke metode yang sudah dihitung menjadi cepat.
- **Ward\*** menampilkan catatan peringatan di bawah kartu kontrol karena mengasumsikan jarak Euclidean kuadrat, sedangkan Gower tidak selalu Euclidean. Ward tetap tersedia karena notebook sumber menghitungnya.
- Centroid dan median tidak ditawarkan.

## 3. Mengatur cut height

- **Slider** (*Cut height*): rentang awal 0.000–0.500, langkah 0.001. Menggeser slider langsung memindahkan garis putus-putus, memperbarui angka cluster/singleton, keanggotaan, referensi, tabel, inspector, pita cluster, dan highlight tanpa menghitung ulang linkage.
- **Input manual**: ketik angka 0–1 (3 desimal), tekan Enter atau pindah fokus. Nilai di luar 0–1 ditolak dengan pesan `Cut height must be between 0 and 1.` dan nilai sebelumnya dipertahankan. Bila cutoff > 0.5 (mis. 0.55), slider otomatis memanjang sampai nilai tersebut.
- **Cut strategy**:
  - *Distance* — memakai nilai Gower pada slider/input.
  - *Max clusters* — mengganti slider dengan *Target clusters*; nilai yang dapat dipilih adalah jumlah cluster yang benar-benar dapat dicapai dari tinggi merge unik linkage saat ini. Bila jumlah cluster saat ini tidak terjangkau (merge bertinggi sama), mode memilih jumlah terdekat. Mengetik cutoff Gower otomatis kembali ke *Distance*.
- Label `CUT-OFF = 0.xxx` di atas dendrogram dan garis putus-putus selalu sejajar dengan tick sumbu pada nilai cutoff.

## 4. Menentukan senyawa referensi

Buka **Reference compounds**:

1. Cari senyawa di kotak *Search compounds…* (daftar menyaring sesuai potongan nama).
2. Centang satu atau beberapa senyawa. Setiap referensi mendapat warna tetap dari palet referensi.
3. Panel **Active references** (dan panel *Reference compounds* di inspector) menampilkan cluster tiap referensi pada cutoff aktif: kode cluster, ukuran, dan catatan bila berbagi cluster dengan referensi lain.
4. **Deduplikasi**: bila beberapa referensi berada di cluster yang sama, hanya ada satu kelompok untuk cluster itu. Contoh: pada Average cutoff 0.36, IBUPROFEN dan 2OYU sama-sama di C2 (102 anggota) dan hanya muncul satu kelompok; 5IKR di C3 (22 anggota). Pada 0.55 semua referensi berada di C1 (140) → satu kelompok.
5. Tombol × melepas referensi; *Use defaults* mengembalikan kandidat default yang ada di CSV (`IBUPROFEN, 5IKR, 2OYU` untuk dataset contoh). Untuk dataset yang tidak memuat nama kandidat, default kosong dan pengguna dapat memilih senyawa mana pun.
6. Tombol *Inspect* pada kartu referensi memilih cluster tersebut dan kembali ke dendrogram.

Referensi yang tidak ada di dataset akan ditolak backend (HTTP 422). Panel referensi tidak mengandaikan nama seperti ASPIRIN selalu tersedia.

## 5. Menjelajah dendrogram

- **Sumbu**: jarak Gower mengecil ke kanan; daun (senyawa) berada di kanan pada jarak 0. Garis putus-putus merah adalah cutoff aktif.
- **Warna**: cabang dan label dalam satu cluster memakai warna cluster; singleton abu-abu. Label referensi tebal dengan tanda ★ berwarna referensi.
- **Klik daun**, **klik cabang di bawah cutoff**, atau **klik baris tabel** untuk memilih cluster; pita tipis berwarna cluster muncul di latar dan inspector menampilkan seluruh anggotanya. Klik cabang di atas cutoff tidak mengubah pemilihan karena cabang itu bukan satu cluster. Pemilihan mengikuti senyawa jangkar yang sama saat cutoff berubah.
- **Zoom**: tombol − / + (80%–260%), *Reset* untuk kembali 100% dan scroll ke awal. Ctrl/Cmd + roda mouse melakukan zoom di sekitar kursor.
- **Pan**: seret area dendrogram ke kiri/kanan/atas/bawah.
- **Pencarian**: ketik nama di *Search compound…*; semua kecocokan disorot kuning, kecocokan aktif disorot lebih kuat dan digulir ke tampilan. Enter / Shift+Enter berpindah antar-kecocokan; tombol ▲▼ dan × juga tersedia; Escape menghapus pencarian.
- Karena 140 senyawa lebih tinggi dari viewport, area dendrogram menggulir vertikal; gunakan scroll atau pencarian untuk mencapai senyawa tertentu. Zoom horizontal membantu membaca label dan cabang yang rapat.

## 6. Branch Highlight

Toggle **Branch Highlight** di kanan atas kartu Dendrogram.

- **ON** (default):
  - Hover label senyawa: seluruh cabang cluster-nya pada cutoff aktif menyala dengan neon glow warna cluster; jalur leluhur di atas cutoff menyala amber putus-putus sebagai konteks hierarki; cabang dan label lain diredupkan; label anggota cluster ditebalkan; tooltip menampilkan nama, status referensi, cluster, dan ukuran.
  - Hover garis cabang: seluruh subtree turunan disorot. Jika merge di bawah cutoff, tooltip menyebut satu cluster. Jika merge di atas cutoff, tooltip menyebut jumlah cluster yang tercakup (bukan satu cluster) dan merge tersebut bergaya amber putus-putus; sub-cluster di bawahnya tetap berwarna cluster.
- **OFF**:
  - Tidak ada penelusuran cabang, tooltip, atau glow saat hover.
  - Zoom, pan, pencarian, klik pemilihan cluster, dan kontrol cutoff tetap bekerja normal.
  - Clustering, cutoff, dan data tabel tidak berubah.

## 7. Tabel Cluster membership

Kolom: **Cluster**, **Compound count**, **Reference compounds**, **Member compounds**, **Status**.

- Satu baris per cluster; bila beberapa referensi satu cluster, keduanya tampil di kolom referensi pada baris yang sama.
- **Search**: menyaring berdasarkan kode cluster, nama referensi, atau nama anggota.
- **Reference**: pilih *All clusters*, *With any reference*, *Without reference*, atau *Contains <nama>* untuk tiap referensi aktif.
- **Cluster size**: *Singleton (1)*, *2–5*, *6–20*, *21–50*, *51+*.
- **Sorting**: klik judul kolom Cluster, Compound count, Reference compounds, atau Status; klik lagi untuk membalik arah. Indikator ▲/▼ muncul pada judul aktif.
- **Pilih baris**: klik atau Enter/Spasi untuk memilih cluster; pita dan inspector ikut diperbarui.
- Penghitung di kanan filter menampilkan `x of y clusters`.
- Urutan default: cluster yang memuat referensi lebih dulu, lalu ukuran menurun, lalu id cluster.

## 8. Perbandingan cutoff

Bagian **Cutoff comparison** (atau menu sidebar *Cutoff comparison* yang menggulir ke bagian ini):

- Chip cutoff default: 0.10, 0.15, 0.20, 0.25. Tambah cutoff lewat kolom *Add cut height* (0–1, maksimal 12, duplikat ditolak), hapus dengan × pada chip, atau *Reset defaults*.
- Tabel menampilkan per cutoff: jumlah cluster, singleton, penempatan referensi (kelompok tanpa duplikat), dan perubahan keanggotaan dibanding cutoff sebelumnya (anggota bertambah/berkurang, Jaccard, atau penggabungan kelompok referensi).
- Bagian stabilitas menampilkan lintasan tiap referensi, referensi yang selalu/penah satu cluster, dan apakah himpunan anggotanya sama di semua cutoff.
- Semua perhitungan memakai linkage yang sama; tidak ada linkage baru yang dihitung.

## 9. Ekspor

- **EXPORT CLUSTER CSV** (inspector): anggota cluster terpilih; kolom Compound, Cluster, Cluster size, Is reference, Co-cluster references.
- **EXPORT CSV** (tabel): seluruh cluster dengan urutan default, tidak terpengaruh filter/sort tampilan.
- **EXPORT COMPARISON CSV**: baris ringkasan per cutoff + bagian stabilitas referensi.
- **EXPORT XLSX**: lima sheet: **Summary** (identitas dataset, metode, cutoff, catatan Ward*, kelompok referensi), **Cluster membership**, **Compound assignment** (satu baris per senyawa), **Reference groups**, **Cutoff comparison** (termasuk stabilitas).

## 10. Settings

- **Branch Highlight on load**: nilai awal toggle saat halaman dimuat.
- **Show cluster code on leaf labels**: menambahkan `[C#]` pada label daun, seperti gambar referensi.
- **Reduce motion**: mematikan transisi dan smooth scrolling.
- **Save preferences** menyimpan ke `localStorage` browser; **Reset** mengembalikan default. Preferensi tidak memengaruhi data atau hasil clustering.

## 11. Panel header, fitur hide, dan Focus

- **Panel header (judul + kartu dataset + kartu kontrol)**: tampil secara default. Tombol **HIDE** di kanan judul menyembunyikannya; tombol **SHOW HEADER PANEL** di baris atas header memunculkannya lagi. Mengubah cutoff, metode, atau mengunggah CSV tetap bekerja di panel ini.
- **Selection & clusters (inspector)**: tampil secara default. Tombol **HIDE** di kanan judul kartu menyembunyikannya; dendrogram melebar memenuhi ruang, dan tombol **SHOW INSPECTOR** muncul di kanan atas kartu Dendrogram untuk menampilkannya lagi.
- **Cutoff comparison**: tersembunyi secara default. Tombol **SHOW CUTOFF COMPARISON** di bawah tabel membership menampilkannya; tombol **HIDE** di kanan atas kartu menyembunyikannya lagi. Menu sidebar *Cutoff comparison* selalu membuka kartu ini lalu menggulir ke sana.
- **Focus**: tombol **FOCUS** di kanan atas kartu Dendrogram membuat kartu Dendrogram memenuhi seluruh layar (tombol berubah menjadi **EXIT FOCUS**; Escape juga keluar dari Focus).
  - Di dalam Focus muncul panel melayang **Focus panel** (flowcard) berisi dua tab: **Control card** dan **Membership card**. Hanya satu kartu yang tampil pada satu waktu; klik tab lain untuk beralih. Kartu kontrol dan kartu membership yang asli dipindahkan ke panel ini, jadi semua kontrol, filter, sortir, pemilihan baris, dan ekspor tetap bekerja dan tetap sinkron dengan dendrogram.
  - Seret bagian header gelap panel untuk memindahkannya. Tombol **–** / **+** mengecilkan atau membuka panel. Bila panel ditutup, tab tetap menyimpan pilihan terakhir.
  - Saat Focus aktif, halaman di belakang dikunci dari scroll; keluar dari Focus mengembalikan kartu kontrol ke header dan kartu membership ke bawah dendrogram, lalu ukuran dendrogram menyesuaikan lagi.
  - Focus tetap bekerja walaupun panel header atau inspector sedang disembunyikan.

## 12. Layar kecil dan ponsel

- **Laptop dan monitor kecil (901–1500 px)**: seluruh antarmuka (sidebar, header, kartu, dendrogram) diperkecil bertahap menyerupai zoom-out browser — 95% pada ≤1500 px, 90% pada ≤1400 px, 86% pada ≤1300 px, 82% pada ≤1200 px, 78% pada ≤1100 px, dan 75% pada ≤1000 px. Tata letak desktop dua kolom (dendrogram + inspector) tetap dipertahankan sehingga lebih banyak ruang terlihat di layar laptop kecil. Panel melayang Focus, modal panduan, tooltip, dan toast tidak ikut diperkecil agar tetap mudah dibaca; saat Focus aktif, skala dikembalikan ke 100%.
- **Tablet (641–900 px)**: skala kembali 100%, sidebar menjadi rel ikon, workspace menjadi satu kolom (dendrogram di atas inspector), dan kartu kontrol memakai dua kolom.
- **Ponsel (≤640 px)**:
  - Sidebar berubah menjadi bilah navigasi tetap di bagian bawah layar berisi lima menu dan tombol **?** untuk membuka panduan; konten diberi ruang bawah agar tidak tertutup bilah.
  - Header, kartu dataset, kartu kontrol, kartu dendrogram, inspector, tabel, perbandingan cutoff, halaman Datasets/References/Settings, dan modal panduan disusun satu kolom dengan padding dan ukuran huruf yang lebih kecil serta tombol yang cukup besar untuk disentuh.
  - Toolbar dendrogram disusun vertikal (pencarian satu baris penuh, zoom di kanan). Lebar minimum gambar dendrogram diturunkan sehingga pohon muat di layar ponsel tanpa perlu menggeser; pada layar sangat sempit (≤320 px) dendrogram masih dapat digeser di dalam areanya.
  - Tabel membership dan tabel perbandingan dapat digulir horizontal di dalam kartunya; filter dan tombol ekspor memenuhi lebar kartu.
  - Focus tetap layar penuh; panel melayang muncul sebagai *bottom sheet* selebar layar di bagian bawah, tetap dapat digeser, dikecilkan, dan diganti tab. Menggulir atau memutar layar mengembalikan panel ke posisi bawaan.

## Contoh alur kerja

1. Buka aplikasi → dataset contoh 140 senyawa termuat; Average 0.300 menghasilkan 27 cluster, 1 singleton; referensi IBUPROFEN (C4, 6), 2OYU (C13, 7), 5IKR (C20, 5).
2. Hover IBUPROFEN → cluster C4 menyala merah; jalur di atas cutoff amber; tooltip menunjukkan 6 anggota.
3. Ubah cut height ke 0.36 → 4 cluster; IBUPROFEN dan 2OYU kini satu kelompok (C2, 102 anggota); 5IKR di C3 (22 anggota).
4. Tambahkan 0.30 di perbandingan cutoff → bandingkan lonjakan jumlah cluster dan perubahan anggota.
5. Ekspor XLSX untuk dokumentasi hasil; ekspor CSV tabel untuk pengolahan lanjutan.
6. Uji unggahan tidak valid (mis. matriks tidak simetris): laporan merah muncul dan dataset 140 senyawa tetap aktif.

## Pemecahan masalah singkat

- **Port sudah dipakai**: jalankan `PORT=8080 python run.py`.
- **Tidak ada dataset**: buka Datasets lalu unggah CSV atau klik *Load bundled sample*.
- **Nama referensi tidak ditemukan**: hanya nama yang ada di CSV aktif yang dapat dipilih; gunakan pencarian di tampilan Reference compounds.
- **Cutoff tidak berubah saat mengetik**: pastikan nilai 0–1 dan tekan Enter/keluar dari kolom; pesan kesalahan merah muncul bila di luar rentang.
- **Tampilan terasa terlalu kecil/besar di laptop**: skala mengikuti lebar jendela browser; ubah ukuran jendela atau gunakan zoom browser bila perlu.
- **Ward\* menampilkan angka berbeda**: ini akibat ketidakcocokan asumsi Ward dengan Gower; gunakan Average/Single/Complete/Weighted untuk interpretasi Gower langsung.
