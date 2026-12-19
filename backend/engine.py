"""Scientific engine for the ADMET Gower Cluster Explorer.

The clustering pipeline mirrors the source notebook ``Clustering_Gower_Otomatis (1).ipynb``:

    Step 1  validate the Gower matrix -> symmetrise (M + M.T) / 2 -> diagonal 0 -> squareform
    Step 2  Z = optimal_leaf_ordering(linkage(condensed, method=method), condensed)
            label = fcluster(Z, t=cutoff, criterion="distance")

Nothing here recomputes Gower distances.  The uploaded matrix is the single source
of truth, exactly as in the notebook's ``SUMBER = "csv"`` branch.
"""

from __future__ import annotations

import colorsys
import csv
import io
import math
import time
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import numpy as np
from scipy.cluster.hierarchy import (
    cophenet,
    fcluster,
    leaves_list,
    linkage,
    optimal_leaf_ordering,
)
from scipy.spatial.distance import squareform

# ---------------------------------------------------------------------------
# Constants shared with the source notebook
# ---------------------------------------------------------------------------

TOL = 1e-6                    # notebook: TOLERANSI / TOL
DEFAULT_METHOD = "average"
DEFAULT_CUTOFF = 0.30         # source notebook: CUTOFF = 0.30
DEFAULT_SLIDER_MIN = 0.0
DEFAULT_SLIDER_MAX = 0.5
DEFAULT_SLIDER_STEP = 0.001
DEFAULT_COMPARISON_CUTOFFS = [0.10, 0.15, 0.20, 0.25]
MAX_CUTOFF = 1.0
MAX_COMPARISON_CUTOFFS = 12

# Candidate default references, in priority order.  Only names that really
# exist in the active CSV are selected (the Figma mockup names are not assumed
# to be present).
DEFAULT_REFERENCE_CANDIDATES = [
    "IBUPROFEN",
    "ASPIRIN",
    "MEFENAMIC ACID",
    "CELECOXIB",
    "ETORICOXIB",
    "5IKR",
    "2OYU",
]

SINGLETON_COLOR = "#8c8c8c"

# matplotlib tab20 (tab20.colors), used by the source notebook.
TAB20 = [
    "#1f77b4", "#aec7e8", "#ff7f0e", "#ffbb78", "#2ca02c", "#98df8a",
    "#d62728", "#ff9896", "#9467bd", "#c5b0d5", "#8c564b", "#c49c94",
    "#e377c2", "#f7b6d2", "#7f7f7f", "#c7c7c7", "#bcbd22", "#dbdb8d",
    "#17becf", "#9edae5",
]
# Source notebook: even indices first, then odd indices.
CLUSTER_PALETTE_ORDER = [TAB20[i] for i in list(range(0, 20, 2)) + list(range(1, 20, 2))]


METHOD_ORDER = ["single", "complete", "average", "weighted", "ward"]

METHOD_INFO: dict[str, dict[str, Any]] = {
    "single": {
        "key": "single",
        "label": "Single",
        "valid_for_gower": True,
        "source_in_notebook": True,
        "note": "Single linkage (nearest neighbour). Valid for any dissimilarity, including Gower.",
    },
    "complete": {
        "key": "complete",
        "label": "Complete",
        "valid_for_gower": True,
        "source_in_notebook": True,
        "note": "Complete linkage (farthest neighbour). Valid for any dissimilarity, including Gower.",
    },
    "average": {
        "key": "average",
        "label": "Average",
        "valid_for_gower": True,
        "source_in_notebook": True,
        "note": "UPGMA average linkage. Valid for any dissimilarity, including Gower.",
    },
    "weighted": {
        "key": "weighted",
        "label": "Weighted",
        "valid_for_gower": True,
        "source_in_notebook": False,
        "note": "WPGMA weighted average linkage. Valid for any dissimilarity, including Gower.",
    },
    "ward": {
        "key": "ward",
        "label": "Ward*",
        "valid_for_gower": False,
        "source_in_notebook": True,
        "note": (
            "Ward linkage assumes squared Euclidean distances. Gower dissimilarity is "
            "not Euclidean in general, so Ward heights and memberships must be read with "
            "caution. It is provided because the source notebook computes Ward as well."
        ),
    },
}


def methods_list() -> list[dict[str, Any]]:
    out = []
    for key in METHOD_ORDER:
        info = dict(METHOD_INFO[key])
        info["default"] = key == DEFAULT_METHOD
        out.append(info)
    return out


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _hex_to_rgb(color: str) -> tuple[float, float, float]:
    color = color.lstrip("#")
    return tuple(int(color[i:i + 2], 16) / 255.0 for i in (0, 2, 4))  # type: ignore[return-value]


def _rgb_to_hex(rgb: tuple[float, float, float]) -> str:
    return "#%02x%02x%02x" % tuple(max(0, min(255, round(c * 255))) for c in rgb)


def _relative_luminance(color: str) -> float:
    r, g, b = _hex_to_rgb(color)
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (r, g, b)]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def _mix(color_a: str, color_b: str, t: float) -> str:
    a = _hex_to_rgb(color_a)
    b = _hex_to_rgb(color_b)
    return _rgb_to_hex(tuple(a[i] * (1 - t) + b[i] * t for i in range(3)))


def ink_color(color: str) -> str:
    """Return a contrast-safe variant of a palette colour for lines and text.

    The source palette is kept untouched in ``color``.  Light tab20 shades are
    darkened here so labels and branches stay readable on the white canvas.
    """
    if color.lower() == SINGLETON_COLOR:
        return "#6b7280"
    out = color.lower()
    if _relative_luminance(out) <= 0.20:
        return out
    t = 0.08
    while t < 0.78 and _relative_luminance(out) > 0.20:
        out = _mix(color, "#0b1220", t)
        t += 0.08
    return out


def cluster_palette(cluster_sizes: dict[int, int]) -> dict[int, dict[str, str]]:
    """Replicate ``palet_cluster`` from the source notebook.

    Singleton clusters are grey.  Non-singleton clusters receive tab20 colours
    in sorted-cluster-id order (even tab20 indices first, then odd ones).  Past
    20 non-singleton clusters the source switches to golden-angle HSV with
    saturation 0.7; we use value 0.9 for readability.
    """
    palette: dict[int, dict[str, str]] = {}
    order = 0
    for cid in sorted(cluster_sizes):
        if cluster_sizes[cid] == 1:
            col = SINGLETON_COLOR
        else:
            if order < len(CLUSTER_PALETTE_ORDER):
                col = CLUSTER_PALETTE_ORDER[order]
            else:
                hue = (order * 0.618034) % 1.0
                r, g, b = colorsys.hsv_to_rgb(hue, 0.7, 0.9)
                col = _rgb_to_hex((r, g, b))
            order += 1
        palette[cid] = {"color": col, "ink_color": ink_color(col)}
    return palette


def compute_x_max(max_height: float, cutoff: float = 0.0, slider_max: float = DEFAULT_SLIDER_MAX) -> float:
    """Horizontal axis maximum, following the source dendrogram scaling.

    Source: ``xmaks = max(tinggi_maks, cut) * 1.04``; if ``xmaks <= 1`` round up
    to the next 0.05 (``math.ceil(xmaks * 20) / 20``).  We include the slider
    maximum as well so the axis does not jump while the slider moves.
    """
    x = max(float(max_height), float(cutoff), float(slider_max)) * 1.04
    if x <= 1.0:
        return math.ceil(x * 20 - 1e-9) / 20.0
    return round(x, 4)


def axis_step(x_max: float) -> float:
    """Tick spacing from the source: 0.1 up to ~1, otherwise x_max / 10."""
    return 0.1 if x_max <= 1.01 else round(x_max / 10.0, 2)


def nice_number(value: float) -> str:
    return f"{value:g}"


# ---------------------------------------------------------------------------
# CSV validation (mirrors validasi_matriks in the notebook, with a full report)
# ---------------------------------------------------------------------------

def _empty_report(filename: str) -> dict[str, Any]:
    return {
        "filename": filename,
        "valid": False,
        "status": "invalid",
        "errors": [],
        "warnings": [],
        "n_compounds": 0,
        "rows": 0,
        "columns": 0,
        "square": False,
        "labels_match": False,
        "missing_count": 0,
        "missing_examples": [],
        "nonfinite_count": 0,
        "nonfinite_examples": [],
        "duplicate_names": [],
        "duplicate_count": 0,
        "empty_name_count": 0,
        "symmetric": None,
        "max_asymmetry": None,
        "diagonal_zero": None,
        "max_diagonal": None,
        "range_valid": None,
        "gower_min": None,
        "gower_max": None,
        "gower_mean": None,
        "matrix_min": None,
        "matrix_max": None,
        "ragged_rows": 0,
        "tolerance": TOL,
    }


def _decode_csv(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("latin-1")


def validate_csv_bytes(
    data: bytes, filename: str
) -> tuple[dict[str, Any], tuple[list[str], np.ndarray, np.ndarray, np.ndarray] | None]:
    """Validate a Gower distance CSV.

    Returns ``(report, validated)``.  ``validated`` is ``None`` when the CSV is
    not a valid square Gower distance matrix; the report always explains why.
    """
    report = _empty_report(filename)
    errors: list[str] = report["errors"]

    if not data or not data.strip():
        errors.append("The file is empty.")
        return report, None

    text = _decode_csv(data)
    try:
        rows = list(csv.reader(io.StringIO(text)))
    except csv.Error as exc:
        errors.append(f"CSV parsing failed: {exc}")
        return report, None

    # Drop trailing blank lines only.
    while rows and not any(cell.strip() for cell in rows[-1]):
        rows.pop()
    if not rows:
        errors.append("The file is empty.")
        return report, None
    if len(rows) < 2:
        errors.append("At least 2 compounds are required (header row plus data rows).")
        return report, None

    header = rows[0]
    data_rows = rows[1:]
    nrows = len(data_rows)
    ncols = len(header) - 1
    report["rows"] = nrows
    report["columns"] = ncols
    report["n_compounds"] = nrows

    if ncols < 0:
        errors.append("Header row is missing compound column labels.")
        return report, None

    col_names = [str(c).strip() for c in header[1:]]
    row_names = [(str(r[0]).strip() if len(r) > 0 else "") for r in data_rows]

    # Ragged rows check (every data row must have the same width as the header).
    expected_fields = ncols + 1
    ragged = [i + 2 for i, r in enumerate(data_rows) if len(r) != expected_fields]
    report["ragged_rows"] = len(ragged)
    if ragged:
        errors.append(
            f"Malformed CSV: {len(ragged)} row(s) do not have {expected_fields} fields "
            f"(first at line {ragged[0]})."
        )

    # Empty names and duplicates.
    empty_positions = [i + 1 for i, name in enumerate(row_names) if not name]
    empty_positions += [f"column {j + 1}" for j, name in enumerate(col_names) if not name]
    report["empty_name_count"] = len(empty_positions)
    if empty_positions:
        errors.append("Empty compound name(s) found: " + ", ".join(str(p) for p in empty_positions[:5]))

    row_counts = Counter(row_names)
    col_counts = Counter(col_names)
    dup_rows = sorted(k for k, v in row_counts.items() if v > 1 and k != "")
    dup_cols = sorted(k for k, v in col_counts.items() if v > 1 and k != "")
    duplicates = sorted(set(dup_rows) | set(dup_cols))
    report["duplicate_names"] = duplicates
    report["duplicate_count"] = len(duplicates)
    if duplicates:
        shown = ", ".join(duplicates[:10]) + ("…" if len(duplicates) > 10 else "")
        errors.append(f"Duplicate compound names: {shown}")

    square = nrows == ncols
    report["square"] = square
    if not square:
        errors.append(
            f"Matrix is not square: {nrows} rows × {ncols} columns. "
            "The first column must contain compound names and the first row must contain the same names."
        )

    labels_match = bool(square and row_names == col_names)
    report["labels_match"] = labels_match
    if square and not labels_match:
        mismatch = next((i for i, (a, b) in enumerate(zip(row_names, col_names)) if a != b), None)
        if mismatch is not None:
            errors.append(
                "Row labels do not match column labels "
                f"(position {mismatch + 1}: row '{row_names[mismatch]}' vs column '{col_names[mismatch]}')."
            )
        else:
            errors.append("Row labels do not match column labels.")

    # Numeric parsing.
    values = np.full((nrows, ncols), np.nan, dtype=float)
    missing_count = 0
    nonfinite_count = 0
    missing_examples: list[dict[str, Any]] = []
    nonfinite_examples: list[dict[str, Any]] = []
    if not ragged:
        for i, row in enumerate(data_rows):
            cells = row[1:]
            for j in range(ncols):
                raw = cells[j] if j < len(cells) else ""
                s = raw.strip()
                if s == "":
                    missing_count += 1
                    if len(missing_examples) < 8:
                        missing_examples.append({
                            "row": row_names[i] if i < len(row_names) else i + 1,
                            "column": col_names[j] if j < len(col_names) else j + 1,
                            "value": raw,
                        })
                    continue
                try:
                    v = float(s)
                except ValueError:
                    missing_count += 1
                    if len(missing_examples) < 8:
                        missing_examples.append({
                            "row": row_names[i] if i < len(row_names) else i + 1,
                            "column": col_names[j] if j < len(col_names) else j + 1,
                            "value": raw,
                        })
                    continue
                if math.isnan(v):
                    missing_count += 1
                    if len(missing_examples) < 8:
                        missing_examples.append({
                            "row": row_names[i] if i < len(row_names) else i + 1,
                            "column": col_names[j] if j < len(col_names) else j + 1,
                            "value": raw,
                        })
                    continue
                values[i, j] = v
                if not math.isfinite(v):
                    nonfinite_count += 1
                    if len(nonfinite_examples) < 8:
                        nonfinite_examples.append({
                            "row": row_names[i] if i < len(row_names) else i + 1,
                            "column": col_names[j] if j < len(col_names) else j + 1,
                            "value": raw,
                        })
    report["missing_count"] = missing_count
    report["missing_examples"] = missing_examples
    report["nonfinite_count"] = nonfinite_count
    report["nonfinite_examples"] = nonfinite_examples

    if missing_count:
        first = missing_examples[0]
        errors.append(
            f"{missing_count} missing or non-numeric cell(s). "
            f"Example: row '{first['row']}', column '{first['column']}' = {first['value']!r}."
        )
    if nonfinite_count:
        errors.append(f"{nonfinite_count} non-finite value(s) (inf) found.")

    if nrows < 2:
        errors.append("At least 2 compounds are required.")

    # Matrix checks only when a complete numeric square matrix is available.
    can_check = bool(square and nrows >= 1 and not ragged and missing_count == 0 and nonfinite_count == 0)
    if can_check:
        m = values
        max_asym = float(np.abs(m - m.T).max())
        symmetric = max_asym <= TOL
        max_diag = float(np.abs(np.diag(m)).max())
        diagonal_zero = max_diag <= TOL
        matrix_min = float(m.min())
        matrix_max = float(m.max())
        range_valid = bool(matrix_min >= -TOL and matrix_max <= 1.0 + TOL)

        off_diag = m[np.triu_indices(nrows, k=1)] if nrows >= 2 else np.array([])
        gower_min = float(off_diag.min()) if off_diag.size else 0.0
        gower_max = float(off_diag.max()) if off_diag.size else 0.0
        gower_mean = float(off_diag.mean()) if off_diag.size else 0.0

        report.update({
            "symmetric": symmetric,
            "max_asymmetry": max_asym,
            "diagonal_zero": diagonal_zero,
            "max_diagonal": max_diag,
            "range_valid": range_valid,
            "gower_min": gower_min,
            "gower_max": gower_max,
            "gower_mean": gower_mean,
            "matrix_min": matrix_min,
            "matrix_max": matrix_max,
        })

        if not symmetric:
            errors.append(
                f"Matrix is not symmetric (max |M − Mᵀ| = {max_asym:.4g} > {TOL:g}). "
                "The tolerance is 1e-6."
            )
        if not diagonal_zero:
            errors.append(
                f"Diagonal is not zero (max |diag| = {max_diag:.4g} > {TOL:g})."
            )
        if not range_valid:
            errors.append(
                f"Values are outside the [0, 1] Gower range: {matrix_min:.6g} to {matrix_max:.6g}."
            )

    valid = len(errors) == 0
    report["valid"] = valid
    report["status"] = "valid" if valid else "invalid"

    if not valid:
        return report, None

    # Build the exact matrices used by the clustering engine (notebook Step 2).
    names = list(row_names)
    matrix = np.asarray(values, dtype=np.float64)
    sym = (matrix + matrix.T) / 2.0          # strip rounding differences, like the notebook
    np.fill_diagonal(sym, 0.0)
    condensed = np.asarray(squareform(sym, checks=False), dtype=np.float64)
    return report, (names, matrix, sym, condensed)


# ---------------------------------------------------------------------------
# Dataset and linkage
# ---------------------------------------------------------------------------

@dataclass
class Dataset:
    id: str
    filename: str
    source: str
    names: list[str]
    matrix: np.ndarray
    sym_matrix: np.ndarray
    condensed: np.ndarray
    report: dict[str, Any]
    loaded_at: str = field(default_factory=_now_iso)
    index: dict[str, int] = field(init=False)

    def __post_init__(self) -> None:
        self.index = {name: i for i, name in enumerate(self.names)}

    def meta(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "filename": self.filename,
            "source": self.source,
            "n_compounds": len(self.names),
            "rows": int(self.matrix.shape[0]),
            "columns": int(self.matrix.shape[1]),
            "matrix_type": "Gower distance",
            "loaded_at": self.loaded_at,
            "range_min": self.report.get("gower_min"),
            "range_max": self.report.get("gower_max"),
            "range_mean": self.report.get("gower_mean"),
            "missing_count": self.report.get("missing_count", 0),
            "compounds": list(self.names),
        }


def build_dataset(
    validated: tuple[list[str], np.ndarray, np.ndarray, np.ndarray],
    report: dict[str, Any],
    filename: str,
    source: str,
) -> Dataset:
    names, matrix, sym, condensed = validated
    return Dataset(
        id=uuid.uuid4().hex[:12],
        filename=filename,
        source=source,
        names=names,
        matrix=matrix,
        sym_matrix=sym,
        condensed=condensed,
        report=report,
    )


def default_references(names: list[str]) -> list[str]:
    lowered = {n.lower(): n for n in names}
    found: list[str] = []
    for cand in DEFAULT_REFERENCE_CANDIDATES:
        actual = lowered.get(cand.lower())
        if actual and actual not in found:
            found.append(actual)
    return found


def normalize_references(ds: Dataset, references: Any) -> list[str]:
    if references is None:
        return []
    if isinstance(references, str):
        references = [references]
    out: list[str] = []
    unknown: list[str] = []
    seen: set[str] = set()
    for raw in references:
        name = str(raw).strip()
        if not name or name in seen:
            continue
        if name not in ds.index:
            unknown.append(name)
            continue
        seen.add(name)
        out.append(name)
    if unknown:
        shown = ", ".join(unknown[:10]) + ("…" if len(unknown) > 10 else "")
        raise ValueError(f"Unknown reference compound(s): {shown}")
    return out


def validate_method(method: str) -> str:
    if method not in METHOD_INFO:
        raise ValueError(
            f"Unknown linkage method '{method}'. Available: {', '.join(METHOD_ORDER)}."
        )
    return method


def validate_cutoff(cutoff: Any) -> float:
    try:
        value = float(cutoff)
    except (TypeError, ValueError):
        raise ValueError("Cut height must be a number.") from None
    if not math.isfinite(value) or value < 0.0 or value > MAX_CUTOFF:
        raise ValueError(f"Cut height must be between 0 and {MAX_CUTOFF:g}.")
    return value


def compute_linkage(ds: Dataset, method: str) -> tuple[np.ndarray, float]:
    """Compute linkage + optimal leaf ordering exactly like the notebook."""
    validate_method(method)
    started = time.perf_counter()
    raw = linkage(ds.condensed, method=method)
    # The source notebook applies optimal leaf ordering to every method.
    Z = optimal_leaf_ordering(raw, ds.condensed)
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    return np.ascontiguousarray(Z, dtype=np.float64), elapsed_ms


def linkage_payload(
    ds: Dataset,
    Z: np.ndarray,
    method: str,
    cache_hit: bool,
    compute_ms: float,
) -> dict[str, Any]:
    n = len(ds.names)
    if n < 2:
        raise ValueError("At least 2 compounds are required for clustering.")
    leaf_order = [int(i) for i in leaves_list(Z)]
    merges = []
    for i in range(n - 1):
        left = int(Z[i, 0])
        right = int(Z[i, 1])
        height = float(Z[i, 2])
        size = int(round(float(Z[i, 3])))
        merges.append({
            "id": n + i,
            "left": left,
            "right": right,
            "height": height,
            "size": size,
        })
    max_height = float(Z[:, 2].max())
    cophenetic = float(cophenet(Z, ds.condensed)[0])
    return {
        "method": method,
        "method_info": METHOD_INFO[method],
        "n": n,
        "root": 2 * n - 2,
        "leaf_order": leaf_order,
        "merges": merges,
        "max_height": max_height,
        "cophenetic": cophenetic,
        "x_max": compute_x_max(max_height, DEFAULT_CUTOFF, DEFAULT_SLIDER_MAX),
        "axis_step": axis_step(compute_x_max(max_height, DEFAULT_CUTOFF, DEFAULT_SLIDER_MAX)),
        "optimal_leaf_ordering": True,
        "linkage_computed": not cache_hit,
        "compute_ms": round(float(compute_ms), 3),
    }


# ---------------------------------------------------------------------------
# Cutting the hierarchy and reference tracking
# ---------------------------------------------------------------------------

def _members_by_cluster(ds: Dataset, labels: np.ndarray) -> dict[int, list[str]]:
    members: dict[int, list[str]] = {}
    for i, cid in enumerate(labels.tolist()):
        members.setdefault(int(cid), []).append(ds.names[i])
    for cid in members:
        members[cid] = sorted(members[cid])
    return members


def analyze(
    ds: Dataset,
    Z: np.ndarray,
    method: str,
    cutoff: float,
    references: Any,
    linkage_computed: bool = False,
    slider_max: float = DEFAULT_SLIDER_MAX,
) -> dict[str, Any]:
    """Cut the cached linkage hierarchy and resolve reference groups.

    ``fcluster(Z, t=cutoff, criterion="distance")`` is the exact call used by
    the source notebook.  The linkage is never recomputed here.
    """
    validate_method(method)
    cutoff = validate_cutoff(cutoff)
    refs = normalize_references(ds, references)
    n = len(ds.names)

    labels = np.asarray(fcluster(Z, t=cutoff, criterion="distance"), dtype=int)
    sizes_counter = Counter(int(x) for x in labels.tolist())
    palette = cluster_palette(dict(sizes_counter))
    members_by = _members_by_cluster(ds, labels)
    ref_rank = {name: i for i, name in enumerate(refs)}

    clusters: list[dict[str, Any]] = []
    reference_groups: list[dict[str, Any]] = []
    for cid in sorted(members_by):
        members = members_by[cid]
        cluster_refs = sorted((m for m in members if m in ref_rank), key=lambda x: ref_rank[x])
        item = {
            "id": cid,
            "code": f"C{cid}",
            "size": len(members),
            "is_singleton": len(members) == 1,
            "color": palette[cid]["color"],
            "ink_color": palette[cid]["ink_color"],
            "references": cluster_refs,
            "has_reference": bool(cluster_refs),
            "status": "Reference match" if cluster_refs else "No reference",
            "members": members,
        }
        clusters.append(item)
        if cluster_refs:
            reference_groups.append({
                "cluster": cid,
                "code": item["code"],
                "size": len(members),
                "references": cluster_refs,
                "color": item["color"],
                "ink_color": item["ink_color"],
                "members": members,
            })

    reference_info: list[dict[str, Any]] = []
    for name in refs:
        leaf_index = ds.index[name]
        cid = int(labels[leaf_index])
        reference_info.append({
            "name": name,
            "cluster": cid,
            "code": f"C{cid}",
            "cluster_size": int(sizes_counter[cid]),
            "color": palette[cid]["color"],
            "ink_color": palette[cid]["ink_color"],
        })

    max_height = float(Z[:, 2].max())
    x_max = compute_x_max(max_height, cutoff, max(DEFAULT_SLIDER_MAX, slider_max))
    singleton_count = sum(1 for s in sizes_counter.values() if s == 1)
    compound_cluster = {ds.names[i]: int(labels[i]) for i in range(n)}

    return {
        "method": method,
        "method_info": METHOD_INFO[method],
        "cutoff": cutoff,
        "n": n,
        "cluster_count": len(members_by),
        "singleton_count": int(singleton_count),
        "largest_cluster_size": int(max(sizes_counter.values())) if sizes_counter else 0,
        "clusters": clusters,
        "reference_groups": reference_groups,
        "reference_info": reference_info,
        "references": refs,
        "compound_cluster": compound_cluster,
        "leaf_cluster": [int(x) for x in labels.tolist()],
        "merges_included": int(np.sum(Z[:, 2] <= cutoff)),
        "max_height": max_height,
        "x_max": x_max,
        "axis_step": axis_step(x_max),
        "optimal_leaf_ordering": True,
        "linkage_computed": bool(linkage_computed),
    }


# ---------------------------------------------------------------------------
# Cutoff comparison (same linkage hierarchy)
# ---------------------------------------------------------------------------

def compare_cutoffs(
    ds: Dataset,
    Z: np.ndarray,
    method: str,
    cutoffs: Any,
    references: Any,
    linkage_computed: bool = False,
) -> dict[str, Any]:
    validate_method(method)
    refs = normalize_references(ds, references)
    if cutoffs is None:
        cutoffs = []
    cleaned: list[float] = []
    for raw in cutoffs:
        value = validate_cutoff(raw)
        if value not in cleaned:
            cleaned.append(value)
    cleanup_sorted = sorted(cleaned)
    if not cleanup_sorted:
        raise ValueError("Add at least one cut height to compare.")
    if len(cleanup_sorted) > MAX_COMPARISON_CUTOFFS:
        raise ValueError(f"Compare at most {MAX_COMPARISON_CUTOFFS} cut heights at once.")

    n = len(ds.names)
    rows: list[dict[str, Any]] = []
    per_cut: list[dict[str, Any]] = []

    prev_members: dict[int, list[str]] | None = None
    prev_info: dict[str, dict[str, Any]] | None = None

    for cutoff in cleanup_sorted:
        labels = np.asarray(fcluster(Z, t=cutoff, criterion="distance"), dtype=int)
        sizes_counter = Counter(int(x) for x in labels.tolist())
        palette = cluster_palette(dict(sizes_counter))
        members_by = _members_by_cluster(ds, labels)

        info: dict[str, dict[str, Any]] = {}
        for name in refs:
            cid = int(labels[ds.index[name]])
            info[name] = {
                "cluster": cid,
                "code": f"C{cid}",
                "size": int(sizes_counter[cid]),
                "color": palette[cid]["color"],
                "ink_color": palette[cid]["ink_color"],
            }

        grouped: dict[int, list[str]] = {}
        for name in refs:
            grouped.setdefault(info[name]["cluster"], []).append(name)
        groups = []
        for cid in sorted(grouped):
            groups.append({
                "cluster": cid,
                "code": f"C{cid}",
                "size": int(sizes_counter[cid]),
                "color": palette[cid]["color"],
                "ink_color": palette[cid]["ink_color"],
                "references": grouped[cid],
            })

        changes: list[dict[str, Any]] = []
        if prev_members is not None and prev_info is not None:
            for group in groups:
                grefs = group["references"]
                cid = group["cluster"]
                curr_set = set(members_by[cid])
                prev_cids = {prev_info[r]["cluster"] for r in grefs}
                if len(prev_cids) == 1:
                    pcid = next(iter(prev_cids))
                    pset = set(prev_members[pcid])
                    added = sorted(curr_set - pset)
                    removed = sorted(pset - curr_set)
                    union = curr_set | pset
                    inter = curr_set & pset
                    changes.append({
                        "references": grefs,
                        "cluster": cid,
                        "code": group["code"],
                        "kind": "same_group" if len(grefs) > 1 else "continuing",
                        "size_before": len(pset),
                        "size_after": len(curr_set),
                        "added": added,
                        "removed": removed,
                        "jaccard": round(len(inter) / len(union), 4) if union else 1.0,
                        "previous_clusters": [pcid],
                    })
                else:
                    prev_union: set[str] = set()
                    for pcid in sorted(prev_cids):
                        prev_union |= set(prev_members[pcid])
                    curr_union = curr_set | prev_union
                    inter = curr_set & prev_union
                    changes.append({
                        "references": grefs,
                        "cluster": cid,
                        "code": group["code"],
                        "kind": "merged",
                        "size_before": len(prev_union),
                        "size_after": len(curr_set),
                        "added": sorted(curr_set - prev_union),
                        "removed": sorted(prev_union - curr_set),
                        "jaccard": round(len(inter) / len(curr_union), 4) if curr_union else 1.0,
                        "previous_clusters": sorted(prev_cids),
                    })

        rows.append({
            "cutoff": cutoff,
            "cluster_count": len(sizes_counter),
            "singleton_count": sum(1 for s in sizes_counter.values() if s == 1),
            "largest_cluster_size": int(max(sizes_counter.values())) if sizes_counter else 0,
            "reference_groups": groups,
            "reference_info": info,
            "changes": changes,
        })
        per_cut.append({
            "cutoff": cutoff,
            "labels": labels,
            "sizes": dict(sizes_counter),
            "members": members_by,
            "palette": palette,
        })
        prev_members = members_by
        prev_info = info

    stability: list[dict[str, Any]] = []
    for name in refs:
        idx = ds.index[name]
        together: list[set[str]] = []
        member_sets: list[frozenset[str]] = []
        trajectory: list[dict[str, Any]] = []
        for entry in per_cut:
            cutoff = entry["cutoff"]
            labels = entry["labels"]
            members = entry["members"]
            sizes = entry["sizes"]
            cid = int(labels[idx])
            mset = frozenset(members[cid])
            member_sets.append(mset)
            co = [other for other in refs if other != name and int(labels[ds.index[other]]) == cid]
            together.append(set(co))
            trajectory.append({
                "cutoff": cutoff,
                "cluster": cid,
                "code": f"C{cid}",
                "size": len(mset),
                "grouped_with": co,
                "color": entry["palette"][cid]["color"],
                "ink_color": entry["palette"][cid]["ink_color"],
            })
        grouped_all = sorted(set.intersection(*together)) if together else []
        grouped_any = sorted(set.union(*together)) if together else []
        stability.append({
            "reference": name,
            "trajectory": trajectory,
            "grouped_with_all_cutoffs": grouped_all,
            "grouped_with_any_cutoff": grouped_any,
            "member_set_stable": len(set(member_sets)) == 1,
        })

    return {
        "method": method,
        "method_info": METHOD_INFO[method],
        "n": n,
        "cutoffs": cleanup_sorted,
        "references": refs,
        "rows": rows,
        "stability": stability,
        "optimal_leaf_ordering": True,
        "linkage_computed": bool(linkage_computed),
    }


def defaults(ds: Dataset | None) -> dict[str, Any]:
    return {
        "method": DEFAULT_METHOD,
        "cutoff": DEFAULT_CUTOFF,
        "slider_min": DEFAULT_SLIDER_MIN,
        "slider_max": DEFAULT_SLIDER_MAX,
        "slider_step": DEFAULT_SLIDER_STEP,
        "references": default_references(ds.names) if ds is not None else [],
        "comparison_cutoffs": list(DEFAULT_COMPARISON_CUTOFFS),
        "method_order": list(METHOD_ORDER),
    }
