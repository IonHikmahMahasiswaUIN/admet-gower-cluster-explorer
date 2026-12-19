"""Local launcher for the ADMET Gower Cluster Explorer.

Usage:
    python run.py            # http://localhost:3000
    PORT=8080 python run.py
"""
from __future__ import annotations

import os

import uvicorn

if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "3000"))
    uvicorn.run("backend.main:app", host=host, port=port, log_level="info")
