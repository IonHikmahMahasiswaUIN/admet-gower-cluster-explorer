"""XLSX export for clustering results, reference groups and cutoff comparison."""

from __future__ import annotations

import io
from datetime import datetime, timezone
from typing import Any

import numpy as np
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from . import engine

HEADER_FILL = PatternFill("solid", fgColor="D9E1F2")
HEADER_FONT = Font(bold=True, color="1F2E45")
TITLE_FONT = Font(bold=True, size=14, color="131F33")
SUB_FONT = Font(bold=True, size=11, color="1F4FA8")
THIN = Side(style="thin", color="D5DDE8")
BORDER = Border(bottom=THIN)


def _safe(value: Any) -> Any:
    """Prevent spreadsheet formula injection from untrusted compound names."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@"):
        return "'" + value
    return value


def _join_names(names: list[str], sep: str = " · ") -> str:
    return sep.join(str(n) for n in names)


def _style_header(ws, row: int, ncols: int) -> None:
    for col in range(1, ncols + 1):
        cell = ws.cell(row=row, column=col)
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER


def _autosize(ws, min_width: int = 12, max_width: int = 64, wrap_cols: set[int] | None = None) -> None:
    wrap_cols = wrap_cols or set()
    for col in range(1, ws.max_column + 1):
        width = min_width
        for cell in ws[get_column_letter(col)]:
            if cell.value is None:
                continue
            text = str(cell.value)
            longest = max((len(part) for part in text.split("\n")), default=0)
            width = max(width, min(max_width, longest + 2))
        ws.column_dimensions[get_column_letter(col)].width = width
        if col in wrap_cols:
            for row in range(2, ws.max_row + 1):
                ws.cell(row=row, column=col).alignment = Alignment(vertical="top", wrap_text=True)


def _table_sort_key(cluster: dict[str, Any]) -> tuple:
    return (0 if cluster["has_reference"] else 1, -cluster["size"], cluster["id"])


def build_xlsx(
    ds: engine.Dataset,
    Z: np.ndarray,
    method: str,
    cutoff: float,
    references: list[str],
    comparison_cutoffs: list[float] | None = None,
) -> tuple[bytes, str]:
    """Build the workbook from cached linkage.  The linkage is not recomputed."""
    analysis = engine.analyze(ds, Z, method, cutoff, references)
    comparison = None
    if comparison_cutoffs:
        comparison = engine.compare_cutoffs(ds, Z, method, comparison_cutoffs, references)
    method_info = engine.METHOD_INFO[method]
    generated = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    clusters_sorted = sorted(analysis["clusters"], key=_table_sort_key)
    clusters_by_id = {c["id"]: c for c in analysis["clusters"]}
    refs = analysis["references"]
    ref_groups = analysis["reference_groups"]

    wb = Workbook()
    wb.remove(wb.active)

    # ------------------------------------------------------------------ Summary
    ws = wb.create_sheet("Summary")
    ws["A1"] = "ADMET Gower Cluster Explorer — clustering export"
    ws["A1"].font = TITLE_FONT
    ws["A2"] = "Generated"
    ws["B2"] = generated
    info_rows = [
        ("Dataset", ds.filename),
        ("Linkage method", f"{method_info['label']} ({method})"),
        ("Cut height (Gower distance)", f"{analysis['cutoff']:.3f}"),
        ("Optimal leaf ordering", "On (scipy.cluster.hierarchy.optimal_leaf_ordering)"),
        ("Compounds", analysis["n"]),
        ("Clusters", analysis["cluster_count"]),
        ("Singletons", analysis["singleton_count"]),
        ("Largest cluster", analysis["largest_cluster_size"]),
        ("References selected", ", ".join(refs) if refs else "—"),
        ("Matrix", "Gower distance matrix from CSV (not recomputed)"),
    ]
    row = 4
    for key, value in info_rows:
        ws.cell(row=row, column=1, value=key).font = Font(bold=True, color="3B4A61")
        ws.cell(row=row, column=2, value=_safe(value))
        row += 1
    if not method_info["valid_for_gower"]:
        ws.cell(row=row, column=1, value="Method note").font = Font(bold=True, color="B45309")
        ws.cell(row=row, column=2, value=method_info["note"])
        row += 1
    row += 1
    ws.cell(row=row, column=1, value="Reference groups (deduplicated by cluster)").font = SUB_FONT
    row += 1
    headers = ["Reference compounds", "Cluster", "Cluster size", "All members (sample)", "Status"]
    for col, text in enumerate(headers, start=1):
        ws.cell(row=row, column=col, value=text)
    _style_header(ws, row, len(headers))
    header_row = row
    row += 1
    if ref_groups:
        for group in ref_groups:
            ws.cell(row=row, column=1, value=_safe(", ".join(group["references"])))
            ws.cell(row=row, column=2, value=group["code"])
            ws.cell(row=row, column=3, value=group["size"])
            ws.cell(row=row, column=4, value=_safe(_join_names(group["members"])))
            ws.cell(row=row, column=5, value="Reference match")
            row += 1
    else:
        ws.cell(row=row, column=1, value="No reference compounds selected.")
        row += 1
    _autosize(ws, wrap_cols={1, 4})
    ws.column_dimensions["A"].width = max(ws.column_dimensions["A"].width or 12, 30)

    # ------------------------------------------------------- Cluster membership
    ws2 = wb.create_sheet("Cluster membership")
    headers2 = ["Cluster", "Compound count", "Reference compounds", "Member compounds", "Status"]
    ws2.append(headers2)
    _style_header(ws2, 1, len(headers2))
    for cluster in clusters_sorted:
        ws2.append([
            cluster["code"],
            cluster["size"],
            _safe(", ".join(cluster["references"])) if cluster["references"] else "—",
            _safe(_join_names(cluster["members"])),
            cluster["status"],
        ])
    ws2.freeze_panes = "A2"
    _autosize(ws2, wrap_cols={3, 4})

    # ------------------------------------------------------ Compound assignment
    ws3 = wb.create_sheet("Compound assignment")
    headers3 = ["Compound", "Cluster", "Cluster size", "Is reference", "Co-cluster references"]
    ws3.append(headers3)
    _style_header(ws3, 1, len(headers3))
    refs_by_compound: dict[str, list[str]] = {}
    for cluster in clusters_sorted:
        for member in cluster["members"]:
            others = [r for r in cluster["references"] if r != member]
            refs_by_compound[member] = others
    for cluster in clusters_sorted:
        for member in cluster["members"]:
            ws3.append([
                _safe(member),
                cluster["code"],
                cluster["size"],
                "Yes" if member in refs else "",
                _safe(", ".join(refs_by_compound.get(member, []))) or "—",
            ])
    ws3.freeze_panes = "A2"
    _autosize(ws3)

    # --------------------------------------------------------- Reference groups
    ws4 = wb.create_sheet("Reference groups")
    headers4 = ["Reference compound", "Cluster", "Cluster size", "Other references in cluster", "Cluster members"]
    ws4.append(headers4)
    _style_header(ws4, 1, len(headers4))
    for group in ref_groups:
        for ref in group["references"]:
            others = [r for r in group["references"] if r != ref]
            ws4.append([
                _safe(ref),
                group["code"],
                group["size"],
                _safe(", ".join(others)) or "—",
                _safe(_join_names(group["members"])),
            ])
    if not ref_groups:
        ws4.append(["No reference compounds selected.", "", "", "", ""])
    ws4.freeze_panes = "A2"
    _autosize(ws4, wrap_cols={5})

    # --------------------------------------------------------- Cutoff comparison
    if comparison is not None:
        ws5 = wb.create_sheet("Cutoff comparison")
        headers5 = ["Cutoff", "Clusters", "Singletons", "Largest cluster", "Reference clusters", "Membership changes vs previous cutoff"]
        ws5.append(headers5)
        _style_header(ws5, 1, len(headers5))
        for rowdata in comparison["rows"]:
            groups = rowdata["reference_groups"]
            if groups:
                group_text = "; ".join(
                    f"{', '.join(g['references'])} → {g['code']} ({g['size']})" for g in groups
                )
            else:
                group_text = "—"
            change_parts: list[str] = []
            for ch in rowdata["changes"]:
                if ch["kind"] == "merged":
                    label = f"merged: {', '.join(ch['references'])} → {ch['code']} ({ch['size_after']})"
                else:
                    label = f"{', '.join(ch['references'])}: {ch['size_before']} → {ch['size_after']}"
                if ch["added"]:
                    label += f"; +{len(ch['added'])} ({', '.join(ch['added'][:12])}{'…' if len(ch['added']) > 12 else ''})"
                if ch["removed"]:
                    label += f"; −{len(ch['removed'])} ({', '.join(ch['removed'][:12])}{'…' if len(ch['removed']) > 12 else ''})"
                if ch["kind"] != "merged" and not ch["added"] and not ch["removed"]:
                    label += "; no membership change"
                change_parts.append(label)
            ws5.append([
                f"{rowdata['cutoff']:.3f}",
                rowdata["cluster_count"],
                rowdata["singleton_count"],
                rowdata["largest_cluster_size"],
                _safe(group_text),
                _safe(" | ".join(change_parts)) if change_parts else ("Baseline" if rowdata is comparison["rows"][0] else "—"),
            ])
        row = ws5.max_row + 3
        ws5.cell(row=row, column=1, value="Reference stability across compared cutoffs").font = SUB_FONT
        row += 1
        stab_headers = ["Reference", "Trajectory", "Grouped with (all cutoffs)", "Grouped with (any cutoff)", "Same members at every cutoff"]
        for col, text in enumerate(stab_headers, start=1):
            ws5.cell(row=row, column=col, value=text)
        _style_header(ws5, row, len(stab_headers))
        row += 1
        for stab in comparison["stability"]:
            traj = " → ".join(f"{t['cutoff']:.2f}: {t['code']} ({t['size']})" for t in stab["trajectory"])
            ws5.cell(row=row, column=1, value=_safe(stab["reference"]))
            ws5.cell(row=row, column=2, value=traj)
            ws5.cell(row=row, column=3, value=_safe(", ".join(stab["grouped_with_all_cutoffs"])) or "—")
            ws5.cell(row=row, column=4, value=_safe(", ".join(stab["grouped_with_any_cutoff"])) or "—")
            ws5.cell(row=row, column=5, value="Yes" if stab["member_set_stable"] else "No")
            row += 1
        ws5.freeze_panes = "A2"
        _autosize(ws5, wrap_cols={2, 5, 6})

    buffer = io.BytesIO()
    wb.save(buffer)
    cutoff_label = f"{analysis['cutoff']:.3f}".rstrip("0").rstrip(".")
    filename = f"admet_clusters_{method}_cut{cutoff_label}.xlsx"
    return buffer.getvalue(), filename
