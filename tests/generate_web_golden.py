"""Generate SciPy golden data for the hosted (JavaScript Worker) engine tests.

Run with:
    .venv/bin/python tests/generate_web_golden.py

The Node test `tests/web_engine.test.mjs` calls worker/lib/engine.js and
compares every value with these SciPy / Python backend results.
"""

from __future__ import annotations

import csv
import io
import json
import sys
from pathlib import Path

import numpy as np
from scipy.cluster.hierarchy import (
    cophenet,
    fcluster,
    leaves_list,
    linkage,
    optimal_leaf_ordering,
)
from scipy.spatial.distance import squareform

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend import engine  # noqa: E402

OUT = ROOT / "tests" / "golden"
OUT.mkdir(parents=True, exist_ok=True)
SAMPLE = ROOT / "sample_data" / "gower_distance.csv"
METHODS = ["single", "complete", "average", "weighted", "ward"]
REFS = ["IBUPROFEN", "5IKR", "2OYU"]


def csv_text(names: list[str], sym: np.ndarray) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow([""] + names)
    for i, name in enumerate(names):
        writer.writerow([name] + [f"{v:.9f}" for v in sym[i]])
    return buf.getvalue()


def hierarchy_case(label: str, names: list[str], sym: np.ndarray) -> dict:
    sym = (sym + sym.T) / 2.0
    np.fill_diagonal(sym, 0.0)
    n = len(names)
    y = np.asarray(squareform(sym, checks=False), dtype=np.float64)
    out = {"label": label, "csv": csv_text(names, sym), "n": n, "methods": {}}
    cutoffs = sorted({0.0, 0.1, 0.2, 0.25, 0.3, 0.36, 0.5, 1.0, float(np.round(y.max() * 0.6, 4))})
    for method in METHODS:
        raw = linkage(y, method=method)
        Z = optimal_leaf_ordering(raw, y)
        entry = {
            "raw": raw.tolist(),
            "olo": Z.tolist(),
            "leaves": [int(i) for i in leaves_list(Z)],
            "cophenetic": float(cophenet(Z, y)[0]),
            "max_height": float(Z[:, 2].max()),
            "fcluster": {repr(float(t)): [int(x) for x in fcluster(Z, t=t, criterion="distance")] for t in cutoffs},
        }
        out["methods"][method] = entry
    return out


def main() -> None:
    cases = []

    # 1. Bundled sample through the real backend validation.
    data = SAMPLE.read_bytes()
    report, validated = engine.validate_csv_bytes(data, SAMPLE.name)
    names, matrix, sym, condensed = validated
    sample_csv = data.decode("utf-8-sig")
    sample = {"label": "sample", "csv": sample_csv, "n": len(names), "methods": {}}
    n = len(names)
    cutoffs = [0.0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.36, 0.5, 1.0]
    for method in METHODS:
        raw = linkage(condensed, method=method)
        Z = optimal_leaf_ordering(raw, condensed)
        sample["methods"][method] = {
            "raw": raw.tolist(),
            "olo": Z.tolist(),
            "leaves": [int(i) for i in leaves_list(Z)],
            "cophenetic": float(cophenet(Z, condensed)[0]),
            "max_height": float(Z[:, 2].max()),
            "fcluster": {repr(float(t)): [int(x) for x in fcluster(Z, t=t, criterion="distance")] for t in cutoffs},
        }
    cases.append(sample)

    # 2. Small symmetric matrices, including exact ties.
    rng = np.random.default_rng(20261217)
    for label, size, tie in [("small4", 4, False), ("ties8", 8, True), ("random12", 12, False), ("random30", 30, False)]:
        m = rng.integers(1, 50, size=(size, size)).astype(float) / 100.0 if tie else rng.random((size, size))
        m = (m + m.T) / 2.0
        np.fill_diagonal(m, 0.0)
        nm = [f"S{i:02d}" if i % 3 else f"REF{i}" for i in range(size)]
        cases.append(hierarchy_case(label, nm, m))

    # 3. Backend payloads for the bundled sample (same shape as FastAPI routes).
    ds = engine.build_dataset(validated, report, SAMPLE.name, "sample")
    payloads = {
        "report": report,
        "defaults": engine.defaults(ds),
        "meta": ds.meta(),
        "methods": engine.methods_list(),
        "analyze": {},
        "linkage": {},
        "compare": {},
    }
    for method in METHODS:
        Z, _ms = engine.compute_linkage(ds, method)
        link = engine.linkage_payload(ds, Z, method, cache_hit=False, compute_ms=0.0)
        payloads["linkage"][method] = link
    for cutoff in [0.1, 0.15, 0.2, 0.25, 0.3, 0.36, 0.5]:
        Z, _ms = engine.compute_linkage(ds, "average")
        payloads["analyze"][repr(float(cutoff))] = engine.analyze(
            ds, Z, "average", cutoff, REFS, linkage_computed=False
        )
    Z, _ms = engine.compute_linkage(ds, "average")
    payloads["compare"]["default"] = engine.compare_cutoffs(
        ds, Z, "average", [0.10, 0.15, 0.20, 0.25], REFS, linkage_computed=False
    )
    payloads["compare"]["wide"] = engine.compare_cutoffs(
        ds, Z, "average", [0.1, 0.15, 0.2, 0.25, 0.3, 0.36], REFS, linkage_computed=False
    )
    payloads["compare"]["ward"] = engine.compare_cutoffs(
        ds, engine.compute_linkage(ds, "ward")[0], "ward", [0.2, 0.3, 0.5], REFS, linkage_computed=False
    )

    # 4. Validation reports for invalid uploads (error strings and keys).
    bad = {
        "empty": "",
        "asym": ",A,B,C\nA,0,0.1,0.4\nB,0.25,0,0.3\nC,0.4,0.3,0\n",
        "diag": ",A,B,C\nA,0.05,0.1,0.4\nB,0.1,0,0.3\nC,0.4,0.3,0\n",
        "range": ",A,B,C\nA,0,0.1,1.2\nB,0.1,0,0.3\nC,1.2,0.3,0\n",
        "missing": ",A,B,C\nA,0,,0.4\nB,0.1,0,0.3\nC,0.4,0.3,0\n",
        "dup": ",A,A,C\nA,0,0.1,0.4\nA,0.1,0,0.3\nC,0.4,0.3,0\n",
        "labels": ",A,B,C\nA,0,0.1,0.4\nC,0.1,0,0.3\nB,0.4,0.3,0\n",
        "nonsquare": ",A,B,C\nA,0,0.1,0.4\nB,0.1,0,0.3\n",
        "ragged": ",A,B,C\nA,0,0.1\nB,0.1,0,0.3\nC,0.4,0.3,0\n",
        "nonfinite": ",A,B,C\nA,0,0.1,inf\nB,0.1,0,0.3\nC,inf,0.3,0\n",
        "quoted": '"",\"A,1\",B\n"A,1",0,0.2\nB,0.2,0\n',
    }
    reports = {}
    for key, text in bad.items():
        rep, _val = engine.validate_csv_bytes(text.encode("utf-8"), key + ".csv")
        reports[key] = rep

    (OUT / "hierarchy.json").write_text(json.dumps({"cases": cases}, ensure_ascii=False), encoding="utf-8")
    (OUT / "payloads.json").write_text(json.dumps(payloads, ensure_ascii=False), encoding="utf-8")
    (OUT / "reports.json").write_text(json.dumps(reports, ensure_ascii=False), encoding="utf-8")
    print("wrote golden files to", OUT)


if __name__ == "__main__":
    main()
