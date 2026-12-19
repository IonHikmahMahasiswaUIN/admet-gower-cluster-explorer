"""Compute a Gower distance matrix from an Excel ADMET workbook.

Adapted from the attached ``gower-cluster-tools`` project (``app/clustering.py``).
The resulting matrix is a normal Gower distance CSV that can be fed straight
into the existing explorer pipeline.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pandas as pd
from openpyxl import load_workbook
from openpyxl.utils import column_index_from_string, get_column_letter

import gower

TOLERANSI = 1e-6


def _huruf_kolom(nilai, nama):
    teks = str(nilai or "").strip().upper()
    if not teks:
        raise ValueError(f"{nama} belum diisi.")
    try:
        return column_index_from_string(teks)
    except ValueError as exc:
        raise ValueError(f"{nama} '{nilai}' bukan huruf kolom Excel yang valid.") from exc


def inspeksi_excel(berkas):
    """Read an Excel workbook structure so the UI can auto-fill inputs."""
    wb = load_workbook(berkas, data_only=True)
    daftar = []
    for nama_sheet in wb.sheetnames:
        sheet = wb[nama_sheet]
        baris_var = [
            (b, c.value)
            for b, c in enumerate(sheet["B"], start=1)
            if c.value is not None and b > 1
        ]
        nama_variabel = [str(v).strip() for _, v in baris_var]

        max_kolom = sheet.max_column
        header_per_kolom = {}
        for idx in range(4, max_kolom + 1):
            nilai = sheet.cell(row=1, column=idx).value
            if nilai is not None and str(nilai).strip() != "":
                header_per_kolom[idx] = str(nilai).strip()
        if not header_per_kolom:
            for idx in range(2, max_kolom + 1):
                if idx == 2:
                    continue
                nilai = sheet.cell(row=1, column=idx).value
                if nilai is not None and str(nilai).strip() != "":
                    header_per_kolom[idx] = str(nilai).strip()
        if header_per_kolom:
            k_awal = min(header_per_kolom)
            k_akhir = max(header_per_kolom)
            senyawa = [header_per_kolom[i] for i in range(k_awal, k_akhir + 1) if i in header_per_kolom]
        else:
            k_awal, k_akhir, senyawa = 4, 4, []

        pratinjau = []
        for b, v in baris_var[:8]:
            baris = {"variabel": str(v).strip(), "nilai": []}
            for idx in range(k_awal, min(k_akhir, k_awal + 4) + 1):
                sel = sheet.cell(row=b, column=idx).value
                baris["nilai"].append("" if sel is None else sel)
            pratinjau.append(baris)

        daftar.append(
            {
                "nama_sheet": nama_sheet,
                "kolom_variabel": "B",
                "kolom_awal": get_column_letter(k_awal),
                "kolom_akhir": get_column_letter(k_akhir),
                "variabel": nama_variabel,
                "senyawa": senyawa,
                "n_senyawa": len(senyawa),
                "n_variabel": len(nama_variabel),
                "pratinjau": pratinjau,
            }
        )

    default = None
    for s in daftar:
        if s["nama_sheet"] == "ADMET dh di kode":
            default = s
            break
    if default is None:
        for s in daftar:
            if s["n_senyawa"] > 0 and s["n_variabel"] > 0:
                default = s
                break
    if default is None and daftar:
        default = daftar[0]
    return {"sheets": daftar, "default_sheet": (default["nama_sheet"] if default else None)}


def muat_excel_menjadi_gower(
    berkas,
    nama_sheet,
    kolom_awal,
    kolom_akhir,
    kolom_variabel,
    toleransi=TOLERANSI,
):
    """Compute a Gower distance matrix from an Excel ADMET workbook."""
    wb = load_workbook(berkas, data_only=True)
    if nama_sheet not in wb.sheetnames:
        raise ValueError(
            f"Sheet '{nama_sheet}' tidak ditemukan. Sheet tersedia: {', '.join(wb.sheetnames)}"
        )
    sheet = wb[nama_sheet]

    k_awal = _huruf_kolom(kolom_awal, "Kolom awal")
    k_akhir = _huruf_kolom(kolom_akhir, "Kolom akhir")
    k_var = _huruf_kolom(kolom_variabel, "Kolom parameter")
    if k_awal > k_akhir:
        raise ValueError("Kolom awal harus berada di kiri kolom akhir.")
    kolom_awal_h = get_column_letter(k_awal)
    kolom_akhir_h = get_column_letter(k_akhir)
    kolom_var_h = get_column_letter(k_var)

    baris_var = [
        (b, c.value)
        for b, c in enumerate(sheet[kolom_var_h], start=1)
        if c.value is not None and b > 1
    ]
    nama_variabel = [str(v).strip() for _, v in baris_var]
    nomor_baris = [b for b, _ in baris_var]
    if not nama_variabel:
        raise ValueError(f"Tidak ada nama variabel di kolom {kolom_var_h} mulai baris 2.")
    if len(set(nama_variabel)) != len(nama_variabel):
        ganda = pd.Series(nama_variabel)[pd.Series(nama_variabel).duplicated()].unique()
        raise ValueError(f"Nama variabel ganda: {list(ganda)}")

    kolom_data = {}
    for kolom in sheet[f"{kolom_awal_h}:{kolom_akhir_h}"]:
        header = kolom[0].value
        if header is None:
            continue
        header = str(header).strip()
        if header == "":
            continue
        if header in kolom_data:
            raise ValueError(f"Nama senyawa ganda pada header: {header}")
        kolom_data[header] = [kolom[b - 1].value for b in nomor_baris]
    if not kolom_data:
        raise ValueError(
            f"Tidak ada nama senyawa di baris 1 pada kolom {kolom_awal_h} sampai {kolom_akhir_h}."
        )
    if len(kolom_data) < 2:
        raise ValueError("Minimal dua senyawa diperlukan untuk clustering.")

    data_analisis = pd.DataFrame(
        kolom_data, index=pd.Index(nama_variabel, name="Nama Variabel")
    ).T
    data_analisis.index = data_analisis.index.astype(str)

    for kolom in data_analisis.columns:
        angka = pd.to_numeric(data_analisis[kolom], errors="coerce")
        if angka.notna().sum() == data_analisis[kolom].notna().sum():
            data_analisis[kolom] = angka
        else:
            data_analisis[kolom] = data_analisis[kolom].astype(str).str.strip().astype(object)

    info = {
        "n_senyawa": int(data_analisis.shape[0]),
        "n_variabel": int(data_analisis.shape[1]),
        "n_numerik": int(data_analisis.select_dtypes("number").shape[1]),
        "n_kategorik": int(data_analisis.select_dtypes(exclude="number").shape[1]),
        "nama_sheet": nama_sheet,
        "kolom_awal": kolom_awal_h,
        "kolom_akhir": kolom_akhir_h,
        "kolom_variabel": kolom_var_h,
    }

    hitung = np.asarray(gower.gower_matrix(data_analisis), dtype=np.float64)
    gower_tabel = pd.DataFrame(hitung, index=data_analisis.index, columns=data_analisis.index)

    # Validate via engine.validasi? Use local minimal validation: reuse engine.validate_csv_bytes by serialising.
    return gower_tabel, data_analisis, info


def gower_table_to_csv_bytes(gower_tabel: pd.DataFrame) -> bytes:
    buf = gower_tabel.to_csv()
    return buf.encode("utf-8")
