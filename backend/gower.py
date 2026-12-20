"""Hitung matriks jarak Gower dari data ADMET berformat Excel, plus templat.

Logika mengikuti notebook Clustering_Gower_Otomatis dan sejajar dengan
worker/lib/gower.js: nama senyawa di baris 1 mulai kolom D, nama variabel di
kolom B mulai baris 2. Variabel numerik dinormalkan dengan rentang; variabel
kategorik memakai beda/sama. Jarak = rata-rata kontribusi variabel yang terisi.
"""

from __future__ import annotations

import io
import re

import numpy as np
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import column_index_from_string, get_column_letter

TEMPLATE_SHEET = "ADMET dh di kode"

TEMPLATE_VARIABLES = [
    "Molecular Weight", "LogP", "#Rotatable Bonds", "#Acceptors", "#Donors", "Surface Area",
    "Water solubility", "Caco2 permeability", "Intestinal absorption (human)", "Skin Permeability",
    "P-glycoprotein substrate", "P-glycoprotein I inhibitor", "P-glycoprotein II inhibitor",
    "VDss (human)", "Fraction unbound (human)", "BBB permeability", "CNS permeability",
    "CYP2D6 substrate", "CYP3A4 substrate", "CYP1A2 inhibitior", "CYP2C19 inhibitior",
    "CYP2C9 inhibitior", "CYP2D6 inhibitior", "CYP3A4 inhibitior", "Total Clearance",
    "Renal OCT2 substrate", "AMES toxicity", "Max. tolerated dose (human)", "hERG I inhibitor",
    "hERG II inhibitor", "Oral Rat Acute Toxicity (LD50)", "Oral Rat Chronic Toxicity (LOAEL)",
    "Hepatotoxicity", "Skin Sensitisation", "T.Pyriformis toxicity", "Minnow toxicity",
]


def _blank(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def parse_workbook(data: bytes) -> dict:
    try:
        wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    except Exception as exc:
        raise ValueError(f"Berkas Excel tidak dapat dibaca: {exc}") from exc
    sheets = []
    try:
        for ws in wb.worksheets:
            max_row = ws.max_row or 0
            max_col = ws.max_column or 0
            rows = [
                list(row)
                for row in ws.iter_rows(min_row=1, max_row=max_row, max_col=max_col, values_only=True)
            ]
            sheets.append({"name": ws.title, "rows": rows})
    finally:
        wb.close()
    if not sheets:
        raise ValueError("Tidak ada sheet data yang dapat dibaca dari berkas Excel.")
    return {"sheets": sheets}


def _cell(sheet: dict, row: int, col: int):
    rows = sheet["rows"]
    if row - 1 >= len(rows):
        return None
    r = rows[row - 1]
    if col - 1 >= len(r):
        return None
    return r[col - 1]


def _col_number(value, label: str) -> int:
    text = str(value or "").strip().upper()
    if not text:
        raise ValueError(f"{label} belum diisi.")
    if not re.fullmatch(r"[A-Z]{1,3}", text):
        raise ValueError(f"{label} '{value}' bukan huruf kolom Excel yang valid.")
    return column_index_from_string(text)


def inspect_workbook(workbook: dict) -> dict:
    sheets = []
    for sheet in workbook["sheets"]:
        rows = sheet["rows"]
        max_row = len(rows)
        max_col = max((len(r) for r in rows), default=0)

        variabel = []
        for r in range(2, max_row + 1):
            v = _cell(sheet, r, 2)
            if not _blank(v):
                variabel.append(str(v).strip())

        headers: dict[int, str] = {}
        for c in range(4, max_col + 1):
            v = _cell(sheet, 1, c)
            if not _blank(v):
                headers[c] = str(v).strip()
        if not headers:
            for c in range(2, max_col + 1):
                if c == 2:
                    continue
                v = _cell(sheet, 1, c)
                if not _blank(v):
                    headers[c] = str(v).strip()
        cols = sorted(headers)
        k_awal = min(cols) if cols else 4
        k_akhir = max(cols) if cols else 4
        senyawa = [headers[c] for c in cols]

        pratinjau = []
        shown = 0
        for r in range(2, max_row + 1):
            if shown >= 8:
                break
            v = _cell(sheet, r, 2)
            if _blank(v):
                continue
            shown += 1
            nilai = []
            for c in range(k_awal, min(k_akhir, k_awal + 3) + 1):
                val = _cell(sheet, r, c)
                nilai.append("" if val is None else val)
            pratinjau.append({"variabel": str(v).strip(), "nilai": nilai})

        sheets.append(
            {
                "nama_sheet": sheet["name"],
                "kolom_variabel": "B",
                "kolom_awal": get_column_letter(k_awal),
                "kolom_akhir": get_column_letter(k_akhir),
                "variabel": variabel,
                "senyawa": senyawa,
                "n_senyawa": len(senyawa),
                "n_variabel": len(variabel),
                "pratinjau": pratinjau,
            }
        )

    default = next((s for s in sheets if s["nama_sheet"] == TEMPLATE_SHEET), None)
    if default is None:
        default = next((s for s in sheets if s["n_senyawa"] > 0 and s["n_variabel"] > 0), None)
    if default is None:
        default = sheets[0]
    return {"sheets": sheets, "default_sheet": default["nama_sheet"]}


def _numeric_or_none(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if np.isfinite(float(value)) else None
    if isinstance(value, str) and value.strip() != "":
        try:
            num = float(value.strip())
        except ValueError:
            return None
        return num if np.isfinite(num) else None
    return None


def _csv_name(value) -> str:
    s = str(value)
    return '"' + s.replace('"', '""') + '"' if re.search(r'[",\n\r]', s) else s


def _fmt_gower(v: float) -> str:
    text = f"{v:.10f}".rstrip("0").rstrip(".")
    return text if text and text != "-0" else "0"


def compute_gower(workbook: dict, sheet: str, kolom_awal: str, kolom_akhir: str, kolom_variabel: str) -> dict:
    target = next((s for s in workbook["sheets"] if s["name"] == sheet), None)
    if target is None:
        names = ", ".join(s["name"] for s in workbook["sheets"])
        raise ValueError(f"Sheet '{sheet}' tidak ditemukan. Sheet tersedia: {names}")

    k_awal = _col_number(kolom_awal, "Kolom awal")
    k_akhir = _col_number(kolom_akhir, "Kolom akhir")
    k_var = _col_number(kolom_variabel, "Kolom parameter")
    if k_awal > k_akhir:
        raise ValueError("Kolom awal harus berada di kiri kolom akhir.")

    rows = target["rows"]
    max_row = len(rows)

    var_rows = []
    variabel = []
    for r in range(2, max_row + 1):
        v = _cell(target, r, k_var)
        if _blank(v):
            continue
        var_rows.append(r)
        variabel.append(str(v).strip())
    if not variabel:
        raise ValueError(f"Tidak ada nama variabel di kolom {get_column_letter(k_var)} mulai baris 2.")
    dup_var = sorted({v for v in variabel if variabel.count(v) > 1})
    if dup_var:
        raise ValueError("Nama variabel ganda: " + ", ".join(dup_var))

    compound_cols = []
    names = []
    for c in range(k_awal, k_akhir + 1):
        v = _cell(target, 1, c)
        if _blank(v):
            continue
        name = str(v).strip()
        if name in names:
            raise ValueError(f"Nama senyawa ganda pada header: {name}")
        names.append(name)
        compound_cols.append(c)
    if not names:
        raise ValueError(
            f"Tidak ada nama senyawa di baris 1 pada kolom {get_column_letter(k_awal)} sampai {get_column_letter(k_akhir)}."
        )
    if len(names) < 2:
        raise ValueError("Minimal dua senyawa diperlukan untuk clustering.")

    n = len(names)
    m = len(variabel)
    columns = []
    for j in range(m):
        row = var_rows[j]
        raw = [_cell(target, row, c) for c in compound_cols]
        present = [v for v in raw if not _blank(v)]
        all_numeric = all(_numeric_or_none(v) is not None for v in present)
        if all_numeric:
            values = [None if _blank(v) else _numeric_or_none(v) for v in raw]
            nums = [v for v in values if v is not None]
            rng = (max(nums) - min(nums)) if nums else 0.0
            columns.append(("numeric", values, rng))
        else:
            values = [None if _blank(v) else str(v).strip() for v in raw]
            columns.append(("categorical", values, 0.0))
    n_numerik = sum(1 for c in columns if c[0] == "numeric")
    n_kategorik = m - n_numerik

    matrix = np.zeros((n, n), dtype=float)
    for i in range(n):
        for k in range(i + 1, n):
            total = 0.0
            count = 0
            for kind, values, rng in columns:
                a = values[i]
                b = values[k]
                if a is None or b is None:
                    continue
                count += 1
                if kind == "numeric":
                    if rng > 0:
                        total += abs(a - b) / rng
                elif a != b:
                    total += 1.0
            d = total / count if count else 0.0
            d = min(1.0, max(0.0, d))
            matrix[i, k] = d
            matrix[k, i] = d

    upper = matrix[np.triu_indices(n, k=1)] if n > 1 else np.array([0.0])
    d_min = float(upper.min())
    d_max = float(upper.max())
    d_mean = float(upper.mean())

    preview_size = min(5, n)
    preview = {
        "baris": names[:preview_size],
        "kolom": names[:preview_size],
        "nilai": [[round(float(v), 4) for v in row[:preview_size]] for row in matrix[:preview_size]],
    }

    lines = ["," + ",".join(_csv_name(nm) for nm in names)]
    for i in range(n):
        lines.append(_csv_name(names[i]) + "," + ",".join(_fmt_gower(float(v)) for v in matrix[i]))
    csv_text = "\n".join(lines) + "\n"

    return {
        "info": {
            "n_senyawa": n,
            "n_variabel": m,
            "n_numerik": n_numerik,
            "n_kategorik": n_kategorik,
            "nama_sheet": sheet,
            "kolom_awal": get_column_letter(k_awal),
            "kolom_akhir": get_column_letter(k_akhir),
            "kolom_variabel": get_column_letter(k_var),
            "jarak_min": d_min,
            "jarak_maks": d_max,
            "jarak_rata": d_mean,
            "gower_pratinjau": preview,
        },
        "senyawa": names,
        "preview": preview,
        "csv": csv_text,
    }


def build_template_xlsx() -> bytes:
    n_compounds = 6
    wb = Workbook()
    ws = wb.active
    ws.title = TEMPLATE_SHEET

    teal = "0E6B5C"
    teal_soft = "E2F0EC"
    ws["B1"] = "Nama Variabel"
    ws["B1"].font = Font(bold=True, color="FFFFFF")
    ws["B1"].fill = PatternFill("solid", fgColor=teal)
    ws["B1"].alignment = Alignment(horizontal="center", vertical="center")
    for i in range(n_compounds):
        cell = ws.cell(row=1, column=4 + i, value=f"Senyawa_{i + 1}")
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor=teal)
        cell.alignment = Alignment(horizontal="center", vertical="center")
    for i, name in enumerate(TEMPLATE_VARIABLES):
        cell = ws.cell(row=2 + i, column=2, value=name)
        cell.font = Font(bold=True, color="12212B")
        cell.fill = PatternFill("solid", fgColor=teal_soft)
    ws.column_dimensions["A"].width = 3
    ws.column_dimensions["B"].width = 30
    ws.column_dimensions["C"].width = 3
    for c in range(4, 4 + n_compounds):
        ws.column_dimensions[get_column_letter(c)].width = 15
    ws.freeze_panes = "D2"

    guide = wb.create_sheet("Petunjuk")
    guide.column_dimensions["A"].width = 4
    guide.column_dimensions["B"].width = 110
    lines = [
        ("TEMPLAT HITUNG GOWER DARI DATA EXCEL", True),
        ("", False),
        ("Format yang dibaca aplikasi (sama dengan notebook Clustering_Gower_Otomatis):", True),
        ("1. Nama senyawa ditulis di baris 1, mulai kolom D dan ke kanan (ganti Senyawa_1, Senyawa_2, ...).", False),
        ("2. Nama variabel ADMET ditulis di kolom B, mulai baris 2 dan ke bawah.", False),
        ("3. Nilai tiap senyawa diisi di perpotongan kolom senyawa dan baris variabel (mulai sel D2).", False),
        ("4. Nilai boleh angka (numerik) atau teks (kategorik). Hindari sel kosong.", False),
        ("5. Jangan memakai nama senyawa atau nama variabel yang sama dua kali.", False),
        ("6. Nama sheet data: 'ADMET dh di kode' (boleh diganti, lalu pilih di aplikasi).", False),
        ("", False),
        ("Saat mengunggah di aplikasi, isi input berikut:", True),
        ("• Kolom awal: kolom huruf untuk senyawa pertama, contoh D.", False),
        ("• Kolom akhir: kolom huruf untuk senyawa terakhir yang dipakai, contoh I untuk templat ini.", False),
        ("• Kolom parameter: kolom huruf untuk nama variabel, contoh B.", False),
        ("", False),
        ("Hapus kolom placeholder yang tidak dipakai, atau tambah kolom senyawa baru sesudahnya", False),
        ("dan perbarui Kolom akhir. Sheet 'Petunjuk' ini tidak ikut dihitung.", False),
    ]
    for i, (text, bold) in enumerate(lines, start=1):
        cell = guide.cell(row=i, column=2, value=text)
        if bold:
            cell.font = Font(bold=True, color="0E6B5C" if i > 1 else "12212B", size=12 if i == 1 else 11)
        else:
            cell.font = Font(color="3C4A52")
        cell.alignment = Alignment(wrap_text=True, vertical="top")

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_gower_template_csv() -> str:
    nama = ["Senyawa_1", "Senyawa_2", "Senyawa_3", "Senyawa_4"]
    jarak = [
        [0.0, 0.25, 0.40, 0.60],
        [0.25, 0.0, 0.30, 0.50],
        [0.40, 0.30, 0.0, 0.20],
        [0.60, 0.50, 0.20, 0.0],
    ]
    lines = ["," + ",".join(nama)]
    for nm, values in zip(nama, jarak):
        lines.append(nm + "," + ",".join(f"{v:.2f}" for v in values))
    return "\n".join(lines) + "\n"
