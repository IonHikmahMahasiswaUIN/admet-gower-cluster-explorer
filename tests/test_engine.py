"""Validation tests for the ADMET Gower Cluster Explorer.

Run with:
    .venv/bin/python -m unittest discover -s tests -v

The tests recompute linkage, leaf order and flat clusters independently with
SciPy from the original CSV and compare them with the app's API responses.
"""

from __future__ import annotations

import io
import json
import sys
import unittest
from pathlib import Path

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from scipy.cluster.hierarchy import (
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
from backend.main import app, store  # noqa: E402

ORIGINAL_CSV = ROOT / "gower_distance (2).csv"
SAMPLE_CSV = ROOT / "sample_data" / "gower_distance.csv"
NOTEBOOK = ROOT / "Clustering_Gower_Otomatis (1).ipynb"
METHODS = ["single", "complete", "average", "weighted", "ward"]
REFERENCE_NAMES = ["IBUPROFEN", "5IKR", "2OYU"]


def independent_pipeline(method: str) -> tuple[list[str], np.ndarray, np.ndarray]:
    """Independent SciPy pipeline that mirrors the source notebook."""
    df = pd.read_csv(ORIGINAL_CSV, index_col=0)
    df.index = [str(x).strip() for x in df.index]
    df.columns = [str(x).strip() for x in df.columns]
    names = [str(x) for x in df.index]
    matrix = df.to_numpy(dtype=float)
    sym = (matrix + matrix.T) / 2.0
    np.fill_diagonal(sym, 0.0)
    condensed = squareform(sym, checks=False)
    raw = linkage(condensed, method=method)
    Z = optimal_leaf_ordering(raw, condensed)
    return names, Z, condensed


def payload_to_Z(payload: dict) -> np.ndarray:
    return np.array(
        [[m["left"], m["right"], m["height"], m["size"]] for m in payload["merges"]],
        dtype=float,
    )


class EngineValidationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client_cm = TestClient(app)
        cls.client = cls.client_cm.__enter__()
        cls.client.post("/api/dataset/sample")
        cls.independent: dict[str, tuple[list[str], np.ndarray, np.ndarray]] = {}
        for method in METHODS:
            cls.independent[method] = independent_pipeline(method)

    @classmethod
    def tearDownClass(cls):
        cls.client_cm.__exit__(None, None, None)

    def setUp(self):
        # Every test starts from the bundled sample as the active dataset.
        self.client.post("/api/dataset/sample")

    # ------------------------------------------------------------------ data
    def test_sample_csv_is_byte_copy_of_original(self):
        self.assertEqual(ORIGINAL_CSV.read_bytes(), SAMPLE_CSV.read_bytes())

    def test_csv_validation_matches_original_matrix(self):
        df = pd.read_csv(ORIGINAL_CSV, index_col=0)
        matrix = df.to_numpy(dtype=float)
        state = self.client.get("/api/state").json()
        report = state["report"]
        self.assertTrue(report["valid"])
        self.assertEqual(report["n_compounds"], 140)
        self.assertEqual(report["rows"], 140)
        self.assertEqual(report["columns"], 140)
        self.assertTrue(report["square"])
        self.assertTrue(report["labels_match"])
        self.assertTrue(report["symmetric"])
        self.assertTrue(report["diagonal_zero"])
        self.assertTrue(report["range_valid"])
        self.assertEqual(report["missing_count"], 0)
        self.assertEqual(report["duplicate_count"], 0)
        self.assertEqual(report["max_asymmetry"], 0.0)
        self.assertEqual(report["max_diagonal"], 0.0)
        # Off-diagonal range and mean must match the raw CSV.
        off = matrix[~np.eye(140, dtype=bool)]
        self.assertEqual(report["gower_min"], float(off.min()))
        self.assertAlmostEqual(report["gower_max"], float(off.max()), places=12)
        self.assertAlmostEqual(report["gower_mean"], float(off.mean()), places=12)
        self.assertAlmostEqual(report["gower_max"], 0.589354455, places=9)

        # Active matrix used by the engine equals the CSV matrix exactly.
        ds = store.dataset
        self.assertEqual(ds.names, [str(x) for x in df.index])
        np.testing.assert_array_equal(ds.matrix, matrix)
        np.testing.assert_array_equal(ds.sym_matrix, matrix)
        expected_condensed = squareform(matrix, checks=False)
        np.testing.assert_array_equal(ds.condensed, expected_condensed)

    # --------------------------------------------------------------- linkage
    def test_linkage_matches_independent_scipy_pipeline_for_all_methods(self):
        """Compare merge distances, hierarchy and leaf order with SciPy (OLO on)."""
        for method in METHODS:
            with self.subTest(method=method):
                # Reset the cache so every method is computed fresh here.
                store.linkage_cache.clear()
                names, Z_expected, _condensed = self.independent[method]
                res = self.client.post("/api/linkage", json={"method": method})
                self.assertEqual(res.status_code, 200, res.text)
                payload = res.json()
                self.assertTrue(payload["linkage_computed"])
                self.assertTrue(payload["optimal_leaf_ordering"])
                self.assertEqual(payload["n"], 140)
                self.assertEqual(len(payload["merges"]), 139)
                Z_app = payload_to_Z(payload)
                np.testing.assert_allclose(Z_app, Z_expected, rtol=0, atol=1e-12)
                self.assertTrue(
                    np.array_equal(Z_app[:, :2], Z_expected[:, :2]),
                    f"merge topology differs from source pipeline for {method}",
                )
                expected_order = [int(i) for i in leaves_list(Z_expected)]
                self.assertEqual(payload["leaf_order"], expected_order, f"leaf order differs for {method}")
                self.assertAlmostEqual(payload["max_height"], float(Z_expected[:, 2].max()), places=12)

                # Second call must reuse the cache and return identical linkage.
                res2 = self.client.post("/api/linkage", json={"method": method})
                payload2 = res2.json()
                self.assertFalse(payload2["linkage_computed"])
                np.testing.assert_array_equal(payload_to_Z(payload2), Z_app)

    def test_olo_changes_leaf_order_at_least_for_average(self):
        _, Z_raw, condensed = independent_pipeline("average")
        # Recompute raw linkage without OLO to show OLO is actually active.
        df = pd.read_csv(ORIGINAL_CSV, index_col=0)
        m = df.to_numpy(dtype=float)
        sym = (m + m.T) / 2.0
        np.fill_diagonal(sym, 0.0)
        raw = linkage(squareform(sym, checks=False), method="average")
        Z_olo = optimal_leaf_ordering(raw, condensed)
        payload = self.client.post("/api/linkage", json={"method": "average"}).json()
        self.assertEqual(payload["leaf_order"], [int(i) for i in leaves_list(Z_olo)])
        self.assertNotEqual(list(leaves_list(raw)), payload["leaf_order"])

    def test_invalid_or_incompatible_methods(self):
        for bad in ("centroid", "median", "unknown"):
            with self.subTest(method=bad):
                res = self.client.post("/api/linkage", json={"method": bad})
                self.assertEqual(res.status_code, 422)
        methods = {m["key"]: m for m in self.client.get("/api/state").json()["methods"]}
        self.assertEqual(list(methods), ["single", "complete", "average", "weighted", "ward"])
        self.assertTrue(methods["average"]["default"])
        for valid in ("single", "complete", "average", "weighted"):
            self.assertTrue(methods[valid]["valid_for_gower"])
        self.assertFalse(methods["ward"]["valid_for_gower"])
        self.assertNotIn("centroid", methods)
        self.assertNotIn("median", methods)

    # ---------------------------------------------------------------- cutoff
    def test_cutoff_membership_matches_independent_fcluster(self):
        names, Z_ref, _ = self.independent["average"]
        # Warm the linkage cache once; every cutoff below must reuse it.
        warm = self.client.post("/api/linkage", json={"method": "average"})
        self.assertEqual(warm.status_code, 200)
        expected_counts = {
            0.10: (140, 140),
            0.15: (135, 130),
            0.20: (116, 93),
            0.25: (63, 19),
            0.30: (27, 1),
            0.36: (4, 0),
        }
        for cutoff, (n_clusters, n_singletons) in expected_counts.items():
            with self.subTest(cutoff=cutoff):
                labels = fcluster(Z_ref, t=cutoff, criterion="distance")
                expected_members: dict[int, set[str]] = {}
                for name, cid in zip(names, labels.tolist()):
                    expected_members.setdefault(int(cid), set()).add(name)
                res = self.client.post(
                    "/api/analyze",
                    json={"method": "average", "cutoff": cutoff, "references": REFERENCE_NAMES},
                )
                self.assertEqual(res.status_code, 200, res.text)
                data = res.json()
                self.assertFalse(data["linkage_computed"], "cutoff must reuse cached linkage")
                self.assertAlmostEqual(data["cutoff"], cutoff)
                self.assertEqual(data["cluster_count"], n_clusters)
                self.assertEqual(data["cluster_count"], len(expected_members))
                self.assertEqual(data["singleton_count"], n_singletons)
                app_members = {c["id"]: set(c["members"]) for c in data["clusters"]}
                self.assertEqual(app_members, expected_members)
                self.assertEqual(sum(len(v) for v in app_members.values()), 140)
                # compound_cluster and leaf_cluster agree with fcluster labels.
                for i, name in enumerate(names):
                    self.assertEqual(data["compound_cluster"][name], int(labels[i]))
                self.assertEqual(data["leaf_cluster"], [int(x) for x in labels.tolist()])
                self.assertTrue(data["optimal_leaf_ordering"])

    def test_moving_cutoff_does_not_recompute_linkage(self):
        store.linkage_cache.clear()
        first = self.client.post("/api/analyze", json={"method": "average", "cutoff": 0.30, "references": REFERENCE_NAMES})
        self.assertTrue(first.json()["linkage_computed"])
        for cutoff in (0.20, 0.25, 0.36, 0.10, 0.30):
            res = self.client.post("/api/analyze", json={"method": "average", "cutoff": cutoff, "references": REFERENCE_NAMES})
            self.assertEqual(res.status_code, 200)
            self.assertFalse(res.json()["linkage_computed"])
        # Compare and XLSX must also use the cached hierarchy.
        comp = self.client.post(
            "/api/compare",
            json={"method": "average", "cutoffs": [0.10, 0.15, 0.20, 0.25], "references": REFERENCE_NAMES},
        )
        self.assertEqual(comp.status_code, 200)
        self.assertFalse(comp.json()["linkage_computed"])
        self.assertEqual([r["cluster_count"] for r in comp.json()["rows"]], [140, 135, 116, 63])

    def test_cutoff_validation_errors(self):
        for cutoff in (-0.01, 1.01, 2.0):
            res = self.client.post("/api/analyze", json={"method": "average", "cutoff": cutoff})
            self.assertEqual(res.status_code, 422)

    # ------------------------------------------------------------ references
    def test_reference_tracking_and_group_deduplication(self):
        # At 0.30 the three references sit in three separate clusters.
        res = self.client.post(
            "/api/analyze",
            json={"method": "average", "cutoff": 0.30, "references": REFERENCE_NAMES},
        )
        data = res.json()
        self.assertEqual(len(data["reference_groups"]), 3)
        self.assertEqual([g["references"] for g in data["reference_groups"]], [["IBUPROFEN"], ["2OYU"], ["5IKR"]])
        self.assertEqual([g["code"] for g in data["reference_groups"]], ["C4", "C13", "C20"])
        self.assertEqual([g["size"] for g in data["reference_groups"]], [6, 7, 5])
        self.assertEqual(
            [(i["name"], i["code"], i["cluster_size"]) for i in data["reference_info"]],
            [("IBUPROFEN", "C4", 6), ("5IKR", "C20", 5), ("2OYU", "C13", 7)],
        )
        # IBUPROFEN cluster contains exactly the expected six compounds.
        ibu = next(c for c in data["clusters"] if c["code"] == "C4")
        self.assertEqual(
            ibu["members"],
            ["A0698", "A0747", "A0772", "A0814", "A0817", "IBUPROFEN"],
        )

        # At 0.36 IBUPROFEN and 2OYU share one cluster: one group, no duplicate.
        res = self.client.post(
            "/api/analyze",
            json={"method": "average", "cutoff": 0.36, "references": REFERENCE_NAMES},
        )
        data = res.json()
        self.assertEqual(data["cluster_count"], 4)
        self.assertEqual(len(data["reference_groups"]), 2)
        groups = {tuple(g["references"]): g for g in data["reference_groups"]}
        self.assertIn(("IBUPROFEN", "2OYU"), groups)
        self.assertIn(("5IKR",), groups)
        self.assertEqual(groups[("IBUPROFEN", "2OYU")]["size"], 102)
        self.assertEqual(groups[("5IKR",)]["size"], 22)
        # No cluster is listed twice among groups.
        codes = [g["code"] for g in data["reference_groups"]]
        self.assertEqual(len(codes), len(set(codes)))
        # Every reference appears in exactly one group.
        flat = [r for g in data["reference_groups"] for r in g["references"]]
        self.assertEqual(sorted(flat), sorted(REFERENCE_NAMES))

        # At 0.50 all references collapse into one cluster -> one group.
        res = self.client.post(
            "/api/analyze",
            json={"method": "average", "cutoff": 0.50, "references": REFERENCE_NAMES},
        )
        data = res.json()
        self.assertEqual(data["cluster_count"], 1)
        self.assertEqual(len(data["reference_groups"]), 1)
        self.assertEqual(sorted(data["reference_groups"][0]["references"]), sorted(REFERENCE_NAMES))
        self.assertEqual(data["reference_groups"][0]["size"], 140)

    def test_reference_validation(self):
        res = self.client.post(
            "/api/analyze",
            json={"method": "average", "cutoff": 0.30, "references": ["ASPIRIN"]},
        )
        self.assertEqual(res.status_code, 422)
        self.assertIn("Unknown reference", res.text)
        # Duplicates in the request are collapsed, not duplicated in groups.
        res = self.client.post(
            "/api/analyze",
            json={"method": "average", "cutoff": 0.30, "references": ["IBUPROFEN", "IBUPROFEN"]},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["references"], ["IBUPROFEN"])
        self.assertEqual(len(res.json()["reference_groups"]), 1)

    def test_default_references_only_use_names_present_in_csv(self):
        names = self.independent["average"][0]
        defaults = engine.default_references(names)
        self.assertEqual(defaults, REFERENCE_NAMES)
        for missing in ("ASPIRIN", "MEFENAMIC ACID", "CELECOXIB", "ETORICOXIB"):
            self.assertNotIn(missing, names)
            self.assertNotIn(missing, defaults)
        self.assertEqual(engine.default_references(["A", "B", "C"]), [])

    def test_cluster_palette_follows_notebook(self):
        data = self.client.post(
            "/api/analyze",
            json={"method": "average", "cutoff": 0.30, "references": REFERENCE_NAMES},
        ).json()
        by_code = {c["code"]: c for c in data["clusters"]}
        # tab20 even indices first: blue, orange, green, red, ...
        self.assertEqual(by_code["C1"]["color"], "#1f77b4")
        self.assertEqual(by_code["C2"]["color"], "#ff7f0e")
        self.assertEqual(by_code["C3"]["color"], "#2ca02c")
        self.assertEqual(by_code["C4"]["color"], "#d62728")
        # The single singleton uses grey, as in palet_cluster.
        singleton = next(c for c in data["clusters"] if c["is_singleton"])
        self.assertEqual(singleton["color"], "#8c8c8c")
        self.assertGreater(len(by_code), 3)

    # ------------------------------------------------------------- comparison
    def test_compare_cutoffs_reference_placement_and_stability(self):
        cutoffs = [0.10, 0.15, 0.20, 0.25, 0.30, 0.36]
        res = self.client.post(
            "/api/compare",
            json={"method": "average", "cutoffs": cutoffs, "references": REFERENCE_NAMES},
        )
        self.assertEqual(res.status_code, 200, res.text)
        data = res.json()
        self.assertEqual(data["cutoffs"], cutoffs)
        self.assertEqual([r["cluster_count"] for r in data["rows"]], [140, 135, 116, 63, 27, 4])
        self.assertEqual([r["singleton_count"] for r in data["rows"]], [140, 130, 93, 19, 1, 0])

        _, Z_ref, _ = self.independent["average"]
        names = self.independent["average"][0]
        for row in data["rows"]:
            labels = fcluster(Z_ref, t=row["cutoff"], criterion="distance")
            self.assertEqual(row["cluster_count"], len(set(labels.tolist())))
            self.assertEqual(row["singleton_count"], sum(1 for c in set(labels.tolist()) if (labels == c).sum() == 1))
            # Reference cluster placement matches independent fcluster.
            for ref in REFERENCE_NAMES:
                cid = int(labels[names.index(ref)])
                self.assertEqual(row["reference_info"][ref]["cluster"], cid)
                self.assertEqual(row["reference_info"][ref]["code"], f"C{cid}")
            # Groups are deduplicated by cluster id.
            group_codes = [g["code"] for g in row["reference_groups"]]
            self.assertEqual(len(group_codes), len(set(group_codes)))
            flat_refs = sorted(r for g in row["reference_groups"] for r in g["references"])
            self.assertEqual(flat_refs, sorted(REFERENCE_NAMES))

        rows_by_cut = {r["cutoff"]: r for r in data["rows"]}
        # At 0.25 each reference gains 2 members compared to 0.20.
        for ref, added in {
            "IBUPROFEN": ["A0772", "A0817"],
            "5IKR": ["A0737", "A0778"],
            "2OYU": ["A0782"],
        }.items():
            change = next(c for c in rows_by_cut[0.25]["changes"] if c["references"] == [ref])
            self.assertEqual(change["added"], added)
            self.assertEqual(change["removed"], [])
            self.assertEqual(change["size_before"], 1)
            self.assertEqual(change["size_after"], 1 + len(added))
        # At 0.36 IBUPROFEN + 2OYU are grouped; the change is marked as a merge
        # of two previous clusters, while 5IKR continues from its own cluster.
        merge = next(c for c in rows_by_cut[0.36]["changes"] if c["references"] == ["IBUPROFEN", "2OYU"])
        self.assertEqual(merge["kind"], "merged")
        # At 0.30 IBUPROFEN had 6 members and 2OYU had 7 members.
        self.assertEqual(merge["size_before"], 6 + 7)
        self.assertEqual(merge["size_after"], 102)
        ibu_change = next(c for c in rows_by_cut[0.36]["changes"] if c["references"] == ["5IKR"])
        self.assertEqual(ibu_change["kind"], "continuing")
        self.assertEqual(ibu_change["size_after"], 22)

        # Stability trajectories cover every compared cutoff.
        stability = {s["reference"]: s for s in data["stability"]}
        self.assertEqual(set(stability), set(REFERENCE_NAMES))
        for ref, s in stability.items():
            self.assertEqual([t["cutoff"] for t in s["trajectory"]], cutoffs)
            self.assertFalse(s["member_set_stable"])
        self.assertEqual(stability["IBUPROFEN"]["grouped_with_all_cutoffs"], [])
        self.assertEqual(stability["IBUPROFEN"]["grouped_with_any_cutoff"], ["2OYU"])

        # No duplicates or >12 cutoffs.
        dup = self.client.post(
            "/api/compare",
            json={"method": "average", "cutoffs": [0.2, 0.2, 0.3], "references": REFERENCE_NAMES},
        )
        self.assertEqual(dup.status_code, 200)
        self.assertEqual(dup.json()["cutoffs"], [0.2, 0.3])
        too_many = self.client.post(
            "/api/compare",
            json={"method": "average", "cutoffs": [i / 20 for i in range(13)], "references": REFERENCE_NAMES},
        )
        self.assertEqual(too_many.status_code, 422)

    # ---------------------------------------------------------------- exports
    def test_xlsx_export(self):
        res = self.client.post(
            "/api/export/xlsx",
            json={
                "method": "average",
                "cutoff": 0.30,
                "references": REFERENCE_NAMES,
                "comparison_cutoffs": [0.10, 0.15, 0.20, 0.25],
            },
        )
        self.assertEqual(res.status_code, 200, res.text)
        self.assertIn(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            res.headers["content-type"],
        )
        self.assertIn('filename="admet_clusters_average_cut0.3.xlsx"', res.headers["content-disposition"])
        wb = load_workbook(io.BytesIO(res.content), read_only=True)
        self.assertEqual(
            wb.sheetnames,
            ["Summary", "Cluster membership", "Compound assignment", "Reference groups", "Cutoff comparison"],
        )
        rows = {name: list(wb[name].iter_rows(values_only=True)) for name in wb.sheetnames}
        self.assertEqual(rows["Cluster membership"][0][:5], (
            "Cluster", "Compound count", "Reference compounds", "Member compounds", "Status",
        ))
        self.assertEqual(len(rows["Cluster membership"]) - 1, 27)
        self.assertEqual(len(rows["Compound assignment"]) - 1, 140)
        self.assertEqual(len(rows["Reference groups"]) - 1, 3)
        ref_names = sorted(r[0] for r in rows["Reference groups"][1:])
        self.assertEqual(ref_names, sorted(REFERENCE_NAMES))
        # Compound assignment covers every compound exactly once.
        self.assertEqual(sorted(r[0] for r in rows["Compound assignment"][1:]), sorted(self.independent["average"][0]))
        comparison_cutoffs = [r[0] for r in rows["Cutoff comparison"][1:] if isinstance(r[0], str) and r[0].startswith("0.")]
        self.assertEqual(comparison_cutoffs, ["0.100", "0.150", "0.200", "0.250"])
        summary_text = " ".join(str(c) for r in rows["Summary"] for c in r if c is not None)
        self.assertIn("average", summary_text)

    def test_xlsx_export_formula_injection_is_neutralised(self):
        ds = engine.Dataset(
            id="test",
            filename="inj.csv",
            source="upload",
            names=["=1+1", "A2", "A3"],
            matrix=np.array([[0, .1, .2], [.1, 0, .3], [.2, .3, 0]], dtype=float),
            sym_matrix=np.array([[0, .1, .2], [.1, 0, .3], [.2, .3, 0]], dtype=float),
            condensed=np.array([.1, .2, .3], dtype=float),
            report={"filename": "inj.csv", "valid": True},
        )
        from backend import exports

        Z, _ = engine.compute_linkage(ds, "average")
        content, _ = exports.build_xlsx(ds, Z, "average", 0.30, ["=1+1"], [0.30])
        wb = load_workbook(io.BytesIO(content), read_only=True)
        values = [c for ws in wb for row in ws.iter_rows(values_only=True) for c in row if isinstance(c, str)]
        self.assertTrue(any(v.startswith("'=1+1") for v in values))
        self.assertFalse(any(v == "=1+1" for v in values))

    # ---------------------------------------------------------------- uploads
    def _upload(self, name: str, text: str):
        return self.client.post(
            "/api/dataset/upload",
            files={"file": (name, text.encode("utf-8"), "text/csv")},
        )

    def test_invalid_uploads_are_rejected_and_active_dataset_stays(self):
        self.client.post("/api/dataset/sample")
        bad_cases = [
            ("empty.csv", "", ["empty"]),
            ("asym.csv", ",A,B,C\nA,0,0.1,0.4\nB,0.25,0,0.3\nC,0.4,0.3,0\n", ["not symmetric"]),
            ("diag.csv", ",A,B,C\nA,0.05,0.1,0.4\nB,0.1,0,0.3\nC,0.4,0.3,0\n", ["Diagonal is not zero"]),
            ("range.csv", ",A,B,C\nA,0,0.1,1.2\nB,0.1,0,0.3\nC,1.2,0.3,0\n", ["outside the [0, 1]"]),
            ("missing.csv", ",A,B,C\nA,0,,0.4\nB,0.1,0,0.3\nC,0.4,0.3,0\n", ["missing or non-numeric"]),
            ("dup.csv", ",A,A,C\nA,0,0.1,0.4\nA,0.1,0,0.3\nC,0.4,0.3,0\n", ["Duplicate compound names"]),
            ("labels.csv", ",A,B,C\nA,0,0.1,0.4\nC,0.1,0,0.3\nB,0.4,0.3,0\n", ["Row labels do not match"]),
            ("nonsquare.csv", ",A,B,C\nA,0,0.1,0.4\nB,0.1,0,0.3\n", ["not square"]),
            ("ragged.csv", ",A,B,C\nA,0,0.1\nB,0.1,0,0.3\nC,0.4,0.3,0\n", ["do not have"]),
        ]
        for name, text, keywords in bad_cases:
            with self.subTest(file=name):
                res = self._upload(name, text)
                self.assertEqual(res.status_code, 422, res.text)
                detail = res.json()["detail"]
                self.assertFalse(detail["report"]["valid"])
                joined = " ".join(detail["errors"]).lower()
                for kw in keywords:
                    self.assertIn(kw.lower(), joined, f"{name}: {detail['errors']}")
                state = self.client.get("/api/state").json()
                self.assertEqual(state["dataset"]["filename"], "gower_distance.csv")
                self.assertEqual(state["dataset"]["source"], "sample")
                self.assertEqual(state["dataset"]["n_compounds"], 140)
                # Active dataset is still fully clusterable.
                ana = self.client.post(
                    "/api/analyze",
                    json={"method": "average", "cutoff": 0.30, "references": REFERENCE_NAMES},
                )
                self.assertEqual(ana.status_code, 200)
                self.assertEqual(ana.json()["cluster_count"], 27)

    def test_valid_small_upload_replaces_active_dataset_and_sample_can_be_restored(self):
        small = (
            ",R1,R2,R3,R4\n"
            "R1,0,0.1,0.5,0.6\n"
            "R2,0.1,0,0.55,0.62\n"
            "R3,0.5,0.55,0,0.2\n"
            "R4,0.6,0.62,0.2,0\n"
        )
        res = self._upload("small.csv", small)
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual(body["dataset"]["filename"], "small.csv")
        self.assertEqual(body["dataset"]["n_compounds"], 4)
        self.assertEqual(body["defaults"]["references"], [])  # candidate names not in CSV
        self.assertEqual(body["defaults"]["cutoff"], 0.30)
        self.assertEqual(body["defaults"]["method"], "average")

        ana = self.client.post("/api/analyze", json={"method": "average", "cutoff": 0.30, "references": []})
        self.assertEqual(ana.status_code, 200)
        data = ana.json()
        self.assertEqual(data["cluster_count"], 2)
        self.assertEqual(data["singleton_count"], 0)
        members = {frozenset(c["members"]) for c in data["clusters"]}
        self.assertEqual(members, {frozenset({"R1", "R2"}), frozenset({"R3", "R4"})})

        restored = self.client.post("/api/dataset/sample")
        self.assertEqual(restored.status_code, 200)
        self.assertEqual(restored.json()["dataset"]["n_compounds"], 140)
        self.assertEqual(restored.json()["dataset"]["filename"], "gower_distance.csv")

    # -------------------------------------------------------------- notebook
    def test_source_notebook_constants_and_calls(self):
        if not NOTEBOOK.exists():
            self.skipTest("source notebook not in workspace")
        nb = json.loads(NOTEBOOK.read_text(encoding="utf-8"))
        code = "\n".join(
            "".join(cell.get("source", []))
            for cell in nb.get("cells", [])
            if cell.get("cell_type") == "code"
        )
        self.assertIn("CUTOFF = 0.30", code)
        self.assertIn('METODE = ["average", "complete", "single", "ward"]', code)
        self.assertIn("optimal_leaf_ordering(linkage(", code)
        self.assertIn('fcluster(Z, t=cut, criterion="distance")', code)
        self.assertIn("def palet_cluster", code)
        # Constants in the engine must remain aligned with the notebook.
        self.assertEqual(engine.DEFAULT_CUTOFF, 0.30)
        self.assertEqual(engine.DEFAULT_METHOD, "average")
        self.assertEqual(engine.TOL, 1e-6)


if __name__ == "__main__":
    unittest.main()
