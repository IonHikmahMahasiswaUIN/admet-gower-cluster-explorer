"""FastAPI application for the ADMET Gower Cluster Explorer."""

from __future__ import annotations

import threading
import uuid
from pathlib import Path
from typing import Any

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import engine, exports, gower as gower_calc

ROOT = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT / "static"
SAMPLE_PATH = ROOT / "sample_data" / "gower_distance.csv"
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
GOWER_UPLOADS: dict[str, dict[str, Any]] = {}
GOWER_UPLOAD_LIMIT = 8

# ---------------------------------------------------------------------------
# In-memory session store (dataset + cached linkage matrices)
# ---------------------------------------------------------------------------

class Store:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.dataset: engine.Dataset | None = None
        self.linkage_cache: dict[str, dict[str, Any]] = {}
        self.sample_error: str | None = None

    # -- dataset management -------------------------------------------------
    def _install(self, filename: str, source: str, validated, report: dict[str, Any]) -> engine.Dataset:
        ds = engine.build_dataset(validated, report, filename, source)
        self.dataset = ds
        self.linkage_cache = {}
        return ds

    def load_sample(self) -> engine.Dataset:
        with self.lock:
            if not SAMPLE_PATH.exists():
                raise FileNotFoundError(f"Bundled sample CSV not found at {SAMPLE_PATH}.")
            data = SAMPLE_PATH.read_bytes()
            report, validated = engine.validate_csv_bytes(data, SAMPLE_PATH.name)
            if validated is None:
                self.sample_error = "; ".join(report["errors"])
                raise ValueError(f"Bundled sample CSV is invalid: {self.sample_error}")
            self.sample_error = None
            return self._install(SAMPLE_PATH.name, "sample", validated, report)

    def upload(self, filename: str, data: bytes) -> tuple[engine.Dataset, dict[str, Any]]:
        report, validated = engine.validate_csv_bytes(data, filename)
        if validated is None:
            return None, report  # type: ignore[return-value]
        with self.lock:
            ds = self._install(filename, "upload", validated, report)
            return ds, report

    def require_dataset(self) -> engine.Dataset:
        if self.dataset is None:
            raise HTTPException(status_code=409, detail="No dataset is loaded. Upload a Gower distance CSV first.")
        return self.dataset

    def get_linkage(self, method: str) -> tuple[engine.Dataset, np.ndarray, float, bool]:
        """Return (dataset, Z, compute_ms, computed_now)."""
        engine.validate_method(method)
        with self.lock:
            ds = self.require_dataset()
            cached = self.linkage_cache.get(method)
            if cached is not None:
                return ds, cached["Z"], cached["compute_ms"], False
            Z, elapsed_ms = engine.compute_linkage(ds, method)
            self.linkage_cache[method] = {"Z": Z, "compute_ms": elapsed_ms}
            return ds, Z, elapsed_ms, True


store = Store()


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

app = FastAPI(
    title="ADMET Gower Cluster Explorer",
    description=(
        "Interactive hierarchical clustering explorer for Gower distance matrices "
        "(ADMET compound grouping)."
    ),
    version="1.0.0",
)


def _state_payload() -> dict[str, Any]:
    with store.lock:
        if store.dataset is None:
            return {
                "dataset": None,
                "report": None,
                "defaults": engine.defaults(None),
                "methods": engine.methods_list(),
                "sample": {"available": SAMPLE_PATH.exists(), "error": store.sample_error},
            }
        ds = store.dataset
        return {
            "dataset": ds.meta(),
            "report": ds.report,
            "defaults": engine.defaults(ds),
            "methods": engine.methods_list(),
            "sample": {"available": SAMPLE_PATH.exists(), "error": store.sample_error},
        }


def _validation_error_payload(report: dict[str, Any], message: str) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "detail": {
                "message": message,
                "errors": report.get("errors", []),
                "report": report,
            }
        },
    )


def _dataset_response(ds: engine.Dataset, report: dict[str, Any]) -> dict[str, Any]:
    return {
        "ok": True,
        "dataset": ds.meta(),
        "report": report,
        "defaults": engine.defaults(ds),
    }


# ---------------------------------------------------------------------------
# Request models
# ---------------------------------------------------------------------------

class LinkageRequest(BaseModel):
    method: str = engine.DEFAULT_METHOD


class AnalyzeRequest(BaseModel):
    method: str = engine.DEFAULT_METHOD
    cutoff: float = engine.DEFAULT_CUTOFF
    references: list[str] = Field(default_factory=list)
    slider_max: float = engine.DEFAULT_SLIDER_MAX


class CompareRequest(BaseModel):
    method: str = engine.DEFAULT_METHOD
    cutoffs: list[float] = Field(default_factory=list)
    references: list[str] = Field(default_factory=list)


class ExportRequest(BaseModel):
    method: str = engine.DEFAULT_METHOD
    cutoff: float = engine.DEFAULT_CUTOFF
    references: list[str] = Field(default_factory=list)
    comparison_cutoffs: list[float] = Field(default_factory=list)


class GowerComputeRequest(BaseModel):
    token: str
    sheet: str
    kolom_awal: str = "D"
    kolom_akhir: str = "EM"
    kolom_variabel: str = "B"


# ---------------------------------------------------------------------------
# Routes: state and datasets
# ---------------------------------------------------------------------------

@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/state")
def get_state() -> dict[str, Any]:
    return _state_payload()


@app.post("/api/dataset/upload")
async def upload_dataset(file: UploadFile = File(...)) -> Any:
    filename = Path(file.filename or "uploaded.csv").name
    data = await file.read()
    if not data:
        report = {"filename": filename, "errors": ["The file is empty."], "valid": False}
        return JSONResponse(
            status_code=422,
            content={"detail": {"message": "CSV validation failed. The active dataset was not changed.",
                                "errors": ["The file is empty."], "report": report}},
        )
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="CSV file is larger than 25 MB.")
    ds, report = store.upload(filename, data)
    if ds is None:
        result = _validation_error_payload(
            report, "CSV validation failed. The active dataset was not changed."
        )
        return result
    return _dataset_response(ds, report)


@app.post("/api/dataset/sample")
def load_sample_dataset() -> Any:
    if not SAMPLE_PATH.exists():
        raise HTTPException(status_code=404, detail="Bundled sample CSV is not available.")
    try:
        ds = store.load_sample()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _dataset_response(ds, ds.report)


# ---------------------------------------------------------------------------
# Routes: clustering
# ---------------------------------------------------------------------------

@app.post("/api/linkage")
def post_linkage(req: LinkageRequest) -> dict[str, Any]:
    try:
        engine.validate_method(req.method)
        ds, Z, compute_ms, computed_now = store.get_linkage(req.method)
        return engine.linkage_payload(ds, Z, req.method, cache_hit=not computed_now, compute_ms=compute_ms)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/analyze")
def post_analyze(req: AnalyzeRequest) -> dict[str, Any]:
    try:
        engine.validate_method(req.method)
        ds, Z, compute_ms, computed_now = store.get_linkage(req.method)
        slider_max = max(engine.DEFAULT_SLIDER_MAX, min(engine.MAX_CUTOFF, float(req.slider_max)))
        payload = engine.analyze(
            ds, Z, req.method, req.cutoff, req.references,
            linkage_computed=computed_now, slider_max=slider_max,
        )
        payload["compute_ms"] = round(compute_ms, 3)
        return payload
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/compare")
def post_compare(req: CompareRequest) -> dict[str, Any]:
    try:
        engine.validate_method(req.method)
        ds, Z, compute_ms, computed_now = store.get_linkage(req.method)
        payload = engine.compare_cutoffs(
            ds, Z, req.method, req.cutoffs, req.references, linkage_computed=computed_now
        )
        payload["compute_ms"] = round(compute_ms, 3)
        return payload
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/export/xlsx")
def post_export_xlsx(req: ExportRequest) -> Response:
    try:
        engine.validate_method(req.method)
        ds, Z, _compute_ms, _computed_now = store.get_linkage(req.method)
        content, filename = exports.build_xlsx(
            ds, Z, req.method, req.cutoff, req.references,
            comparison_cutoffs=req.comparison_cutoffs or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Routes: hitung Gower dari Excel + templat
# ---------------------------------------------------------------------------

@app.get("/api/template/excel")
def template_excel() -> Response:
    return Response(
        content=gower_calc.build_template_xlsx(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="templat_hitung_gower.xlsx"'},
    )


@app.get("/api/template/gower")
def template_gower() -> Response:
    return Response(
        content=gower_calc.build_gower_template_csv().encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="templat_gower_distance.csv"'},
    )


@app.post("/api/gower/inspect")
async def gower_inspect(file: UploadFile = File(...)) -> dict[str, Any]:
    filename = Path(file.filename or "data.xlsx").name
    if not filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(status_code=400, detail="Format berkas tidak didukung. Pilih berkas Excel (.xlsx atau .xlsm).")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Berkas kosong. Pilih berkas yang berisi data.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="Ukuran berkas melebihi batas 25 MB.")
    try:
        workbook = gower_calc.parse_workbook(data)
        inspection = gower_calc.inspect_workbook(workbook)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Gagal membaca berkas Excel: {exc}") from exc
    token = uuid.uuid4().hex
    while len(GOWER_UPLOADS) >= GOWER_UPLOAD_LIMIT:
        GOWER_UPLOADS.pop(next(iter(GOWER_UPLOADS)))
    GOWER_UPLOADS[token] = {"workbook": workbook, "filename": filename, "size": len(data)}
    return {"token": token, "filename": filename, "size": len(data), **inspection}


@app.post("/api/gower/compute")
def gower_compute(req: GowerComputeRequest) -> dict[str, Any]:
    upload = GOWER_UPLOADS.get(req.token)
    if not upload:
        raise HTTPException(status_code=400, detail="Sesi unggahan tidak ditemukan. Unggah ulang berkas Excel.")
    try:
        result = gower_calc.compute_gower(
            upload["workbook"], req.sheet, req.kolom_awal, req.kolom_akhir, req.kolom_variabel
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    csv_name = f"gower_dari_{Path(upload['filename']).stem}.csv"
    ds, report = store.upload(csv_name, result["csv"].encode("utf-8"))
    if ds is None:
        raise HTTPException(status_code=422, detail="; ".join(report.get("errors", [])))
    return {
        "ok": True,
        "info": {**result["info"], "filename": upload["filename"]},
        "senyawa": result["senyawa"],
        "preview": result["preview"],
        "csv": result["csv"],
        "dataset": ds.meta(),
        "report": report,
    }


# ---------------------------------------------------------------------------
# Static frontend
# ---------------------------------------------------------------------------

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
app.mount("/css", StaticFiles(directory=str(STATIC_DIR / "css")), name="css")
app.mount("/js", StaticFiles(directory=str(STATIC_DIR / "js")), name="js")


@app.get("/app", include_in_schema=False)
def explorer() -> FileResponse:
    return FileResponse(STATIC_DIR / "explorer.html")


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> Response:
    return Response(status_code=204)
