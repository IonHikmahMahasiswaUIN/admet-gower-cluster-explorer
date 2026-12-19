# Branch Traversal dan Neon Glow

Dokumen ini menjelaskan bagaimana hover pada daun atau cabang ditelusuri dari matriks linkage, bagaimana peran visual ditentukan, dan mengapa merge di atas cutoff tidak pernah tampil sebagai satu cluster.

## 1. Model data pohon

Backend mengirim payload linkage (`merges`, `leaf_order`, `max_height`) dan hasil potong (`leaf_cluster`). `static/js/tree-logic.js` mengubahnya menjadi struktur traversal tanpa DOM:

- **Id**: daun `0..n-1` (indeks baris CSV); merge ke-`i` memiliki id `n + i`; akar `2n - 2`.
- `buildTree(linkage)` membangun array bertipe:
  - `parent[id]`, `left[id]`, `right[id]` (dari `Z`);
  - `height[id]`, `size[id]`, `isLeaf[id]`;
  - `leafOrder` dan `rowOfLeaf` (urutan tampil dari `leaves_list(Z)`);
  - `row[id]`: posisi vertikal baris; daun di `rowOfLeaf[i]`, node merge di rata-rata dua anaknya;
  - cache `leavesUnder(id)` (daun di bawah node, urut OLO) dan `mergesUnder(id)` (pre-order: node itu lalu subtree kiri/kanan).
- `buildClusterIndex(tree, leafCluster)` membangun cache untuk cutoff aktif:
  - `uniform[id]` = id cluster datar bila **semua** daun di bawah `id` berada di cluster yang sama; `0` bila node berada di atas cutoff (daunnya tersebar di ≥ 2 cluster);
  - `clusters.get(cid)` = `{ leaves: Set<leafId>, nodes: Set<mergeId> }`.

Aturan `uniform` dihitung sekali dari daun ke atas:

```text
uniform[leaf] = leafCluster[leaf]
uniform[id]   = uniform[left]  jika uniform[left] != 0 dan sama dengan uniform[right]
              = 0              selainnya
```

Konsekuensinya, node dengan `uniform[id] > 0` adalah merge yang berada **pada atau di bawah cutoff**; node dengan `uniform[id] == 0` adalah merge **di atas cutoff**. Ini menjamin klasifikasi cabang memakai linkage + cutoff, bukan kedekatan posisi visual.

## 2. Hover pada senyawa (daun)

`hoverLeaf(tree, leafId, clusterIndexData)`:

1. Ambil `clusterId = uniform[leafId]` dan `cluster = clusters.get(clusterId)`.
2. `activeLeaves` = semua daun di cluster tersebut (jika singleton, hanya daun itu).
3. Untuk setiap node merge di `cluster.nodes`, tambahkan ketiga segmennya ke `primarySegments`:
   - bar vertikal node: `${node}|bar`;
   - dua arm horizontal ke anak kiri/kanan: `${node}|arm|${child}`.
4. Cari akar cluster (`clusterRoot`): node di `cluster.nodes` yang parent-nya bukan bagian cluster yang sama (atau daun itu sendiri bila singleton).
5. Dari `clusterRoot` naik ke akar global. Di setiap langkah `cur -> p`:
   - tambahkan `${p}|bar` dan `${p}|arm|${cur}` ke `contextSegments`.
   - Hanya **spine leluhur** yang masuk; subtree saudara tidak ikut menyala.

Hasil untuk dataset contoh, hover IBUPROFEN pada Average cutoff 0.30 (cluster C4, 6 senyawa):
- `primarySegments` = 15 segmen (5 merge di dalam C4 × 3 segmen);
- `contextSegments` = 12 segmen (jalur leluhur di atas cutoff sampai akar);
- `activeLeaves` = 6 senyawa C4; 134 label lain diredupkan.

Catatan singleton: `primarySegments` kosong; hanya jalur leluhur yang menyala amber. Ini benar karena tidak ada cabang di dalam cluster yang beranggotakan satu senyawa.

## 3. Hover pada garis penghubung (merge node)

Setiap segmen garis (bar/arm) memiliki `data-node` = id merge. Hover pada segmen memanggil `hoverMerge(tree, nodeId, clusterIndexData)`:

1. `leaves = leavesUnder(nodeId)` → `activeLeaves`; hitung sebaran daun per cluster (`clustersIn`: clusterId, jumlah, daftar daun) → inilah informasi "berapa cluster yang dicakup".
2. Untuk setiap `v` di `mergesUnder(nodeId)` (termasuk node yang di-hover), tambahkan ketiga segmennya:
   - bila `uniform[v] > 0` → `primarySegments` (di dalam satu cluster);
   - bila `uniform[v] == 0` → `contextSegments` (di atas cutoff).
3. `uniformCluster = uniform[nodeId]` bila > 0; jika 0 maka `null` yang berarti **merge berada di atas cutoff**.

Klasifikasi kasus:

| Posisi merge yang di-hover | `uniformCluster` | `primarySegments` | `contextSegments` | Tooltip |
|---|---|---|---|---|
| Di bawah/atau cutoff (`height <= cutoff`) | id cluster | Seluruh segmen subtree (satu cluster) | Kosong | "At or below cutoff 0.300 · One cluster: Cxx" |
| Di atas cutoff | `null` | Hanya segmen subtree yang seragam (cluster-cluster di bawahnya) | Merge yang di-hover + merge perantara di atas cutoff | "Above cutoff 0.300 · Spans N clusters — not one cluster at this cutoff" |

Contoh nyata (Average 0.30):
- Hover merge tinggi 0.2239 di dalam C25 (di bawah cutoff): subtree berisi 3 senyawa, semuanya milik C25; tooltip menyebut satu cluster; 6 segmen primary, 0 context. (Klik cabang tersebut memilih C25, yang seluruhnya beranggotakan 7 senyawa.)
- Hover akar (tinggi 0.3690, di atas cutoff): 140 senyawa turunan, tersebar di **27 cluster**; 339 segmen primary (cabang cluster) dan 78 segmen context (merge di atas cutoff). Akar tidak pernah digambarkan sebagai satu cluster.

Dengan demikian aturan "jangan menganggap dua senyawa satu cluster hanya karena posisinya berdekatan" terpenuhi: warna primary hanya diberikan pada node yang `uniform > 0` menurut `fcluster`, dan seluruh merge di atas cutoff memakai gaya amber putus-putus.

## 4. Peran visual dan efek neon

Peran kelas dipasang oleh `DendrogramView.applyHoverRoles` pada elemen SVG yang sudah ada (tanpa render ulang):

| Peran | Selektor/kelas | Gaya |
|---|---|---|
| Cabang aktif di dalam cutoff | `.seg.seg--primary` | Warna cluster (`ink_color`), lebar 2.5 px, dua lapis `drop-shadow`: 1.8 px dan 7 px dengan alpha 0.72 → inti garis tetap tajam, glow di belakang |
| Konteks hierarki di atas cutoff | `.seg.seg--context` | Amber `#d97706`, putus-putus `5 3.5`, lebar 2.15 px, glow amber lebih lembut |
| Cabang tidak relevan | `.seg` saat `.dendro-svg.has-focus` | `opacity: 0.14` |
| Label cluster aktif | `.leaf-row.is-hover-active .leaf-label` | Bold; label lain `opacity: 0.24` |
| Pita cluster terpilih | `.selected-band` saat hover | `opacity: 0.05` agar tidak bersaing dengan glow |
| Latar/grid | `.grid-line`, tick | Sedikit diredupkan (0.55 / 0.75) |

Semua transisi memakai `opacity` dan `stroke-width` 0.16 s. Garis utama memakai `ink_color` yang kontras-aman; glow memakai versi RGBA dari warna yang sama. Efek hanya dekoratif pada lapisan garis; label senyawa tetap terbaca dan tidak diberi blur.

Target hover adalah garis transparan `.seg-hit` dengan `stroke-width: 10` (`pointer-events: stroke`) di atas garis tampak, sehingga cabang 1.35–2.5 px mudah di-hover. Saat Branch Highlight OFF, `.dendro-stage.hover-disabled .seg-hit { pointer-events: none; }`.

## 5. Tooltip

Tooltip (`#chart-tooltip`) hanya muncul bila Branch Highlight ON dan data hover tersedia.

- **Hover daun**: nama senyawa, penanda `★ Reference` bila referensi, cluster (`C# · N compounds`), daftar referensi lain di cluster yang sama bila ada, dan penjelasan singkat warna glow. Untuk singleton, teks menjelaskan bahwa hanya senyawa itu yang di-highlight.
- **Hover merge di bawah cutoff**: tinggi merge 4 desimal, label hijau "At or below cutoff", satu cluster + ukuran, jumlah senyawa turunan, ringkasan cluster, cuplikan hingga 8 nama (sisanya `+N more`).
- **Hover merge di atas cutoff**: tinggi merge, label peringatan "Above cutoff", "Spans N clusters — not one cluster at this cutoff", daftar cluster turunan beserta jumlahnya (C1 · 3, C2 · 2, …), cuplikan nama, dan keterangan bahwa cabang dalam cutoff berwarna cluster sedangkan di atas cutoff amber putus-putus.

## 6. Toggle "Branch Highlight"

Tombol toggle berada di kepala kartu Dendrogram. Saat **OFF**:

- `state.branchHighlight = false` dan stage mendapat kelas `hover-disabled`;
- hover tidak memanggil `hoverLeaf`/`hoverMerge`, tooltip disembunyikan, semua kelas hover dibersihkan;
- hit line segmen tidak menangkap pointer;
- zoom (+/−/Reset/Ctrl+wheel), pan (drag), pencarian, pemilihan cluster lewat klik daun/baris tabel, dan cutoff tetap berfungsi.

Toggle tidak mengirim request apa pun dan tidak menyentuh `linkage`, `Z`, `cutoff`, atau `analysis`; hasil clustering dan cutoff identik saat ON maupun OFF.

## 7. Optimasi

- Tidak ada pemanggilan ulang linkage saat pointer bergerak. Hover hanya membaca `parent/left/right`, `uniform`, `clusters`, `leavesUnder`, `mergesUnder`.
- Traversal memakai set segmen yang sudah dihitung per node; biaya hover daun O(ukuran cluster + kedalaman pohon), hover cabang O(ukuran subtree).
- Untuk 140 senyawa: 139 merge × 3 = 417 segmen garis + 417 hit line, 140 baris daun; total 417 node segmen. Hover hanya menambah/menghapus kelas CSS pada elemen yang sudah ada.
- Renderer memakai SVG bertingkat (`pointer-events` dimatikan pada lapisan garis tampak dan grid/label) dan `viewBox` tetap; zoom mengubah ukuran SVG tanpa membangun ulang pohon.
- Pencarian memakai highlight latar (`is-search-match`, `is-search-current`) dan `scrollToLeaf` ke baris OLO.

## 8. Bukti pengujian

`tests/tree_logic.test.mjs` (10 tes, semua lulus) memakai pohon 6 daun dengan cutoff 0.30:

- `buildTree`: link parent/anak, ukuran, baris, urutan `mergesUnder`.
- `buildClusterIndex`: hanya node yang seragam di bawah cutoff yang diberi cluster.
- `hoverLeaf`: cluster C1 {0,1,2,3} → 9 segmen primary + 2 segmen context; subtree saudara tidak ikut; anggota cluster lain memberi hasil sama; singleton → 0 primary + 4 context.
- `hoverMerge`: node di bawah cutoff → satu cluster + seluruh segmen primary; node 9 (h 0.40 > 0.30) → dua cluster terpisah {4} dan {5}, node itu context; akar → 3 cluster, node 9 dan 10 context, sub-node 6/7/8 primary.
- Konsistensi semua merge node: primary/context saling eksklusif dan jumlah daun per cluster sesuai subtree.
- `clusterRowRange` dan rumus `computeXMax`/`axisStep`.

Selain itu, pengujian browser pada aplikasi berjalan (Chromium) memverifikasi hover daun referensi (15 primary, 12 context, 6 daun aktif, 134 diredupkan), hover cabang di bawah cutoff, hover akar di atas cutoff (27 cluster), serta OFF menonaktifkan tooltip/glow tanpa mematikan zoom.
