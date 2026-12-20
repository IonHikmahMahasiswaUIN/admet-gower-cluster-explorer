"""Desktop entry point for the ADMET Gower Cluster Explorer.

Runs the existing FastAPI backend in a background thread and presents it through
a pywebview window. A small frameless splash window is shown first; the main
window is created only after the backend answers /api/health, so the user never
sees an empty or half-loaded UI.
"""

from __future__ import annotations

import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request


def _unblock_bundled_files() -> None:
    """Remove the Windows download mark from bundled binaries.

    A ZIP downloaded from the internet gives every extracted file a
    Zone.Identifier stream. .NET Framework then refuses to load
    Python.Runtime.dll, and clr_loader reports that it cannot resolve
    Python.Runtime.Loader.Initialize. Remove the stream before webview starts.
    """
    if sys.platform != "win32":
        return
    roots = []
    if getattr(sys, "frozen", False):
        roots.append(sys._MEIPASS)  # type: ignore[attr-defined]
        roots.append(os.path.dirname(os.path.abspath(sys.executable)))
    seen = set()
    for root in roots:
        if not root or root in seen or not os.path.isdir(root):
            continue
        seen.add(root)
        for dirpath, _dirnames, filenames in os.walk(root):
            for name in filenames:
                if os.path.splitext(name)[1].lower() not in {".dll", ".pyd", ".exe"}:
                    continue
                try:
                    os.remove(os.path.join(dirpath, name) + ":Zone.Identifier")
                except OSError:
                    pass


_unblock_bundled_files()
# Let .NET Framework load assemblies extracted from a downloaded ZIP.
os.environ.setdefault("COMPLUS_LoadFromRemoteSources", "1")

import webview


def _base_dir() -> str:
    if getattr(sys, "frozen", False):
        return sys._MEIPASS  # type: ignore[attr-defined]
    return os.path.dirname(os.path.abspath(__file__))


BASE_DIR = _base_dir()
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)
os.chdir(BASE_DIR)


LOADING_HTML = """<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<title>Memuat ADMET Gower Cluster Explorer</title>
<style>
  html, body { margin: 0; padding: 0; height: 100%; }
  body {
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%);
    color: #e2e8f0;
    display: flex; align-items: center; justify-content: center;
    user-select: none; overflow: hidden;
  }
  .card { text-align: center; padding: 28px 36px; }
  .spinner {
    width: 46px; height: 46px; margin: 0 auto 18px;
    border: 4px solid rgba(148, 163, 184, 0.25);
    border-top-color: #38bdf8;
    border-radius: 50%;
    animation: spin .85s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  h1 { font-size: 16px; font-weight: 600; margin: 0 0 6px; }
  p { font-size: 12.5px; color: #94a3b8; margin: 0; line-height: 1.5; }
  .dots::after { content: ""; animation: dots 1.4s steps(4, end) infinite; }
  @keyframes dots { 0%, 20% { content: ""; } 40% { content: "."; } 60% { content: ".."; } 80%, 100% { content: "..."; } }
</style>
</head>
<body>
  <div class="card">
    <div class="spinner"></div>
    <h1>Memuat ADMET Gower Cluster Explorer</h1>
    <p>Menyiapkan mesin clustering dan antarmuka<span class="dots"></span></p>
  </div>
</body>
</html>
"""

ERROR_HTML = """<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<title>Gagal memuat</title>
<style>
  html, body { margin: 0; padding: 0; height: 100%; }
  body {
    font-family: "Segoe UI", system-ui, sans-serif;
    background: #0f172a; color: #e2e8f0;
    display: flex; align-items: center; justify-content: center;
  }
  .card { max-width: 460px; padding: 28px; text-align: center; }
  h1 { font-size: 16px; color: #f87171; margin: 0 0 8px; }
  p { font-size: 13px; color: #94a3b8; line-height: 1.5; word-break: break-word; }
</style>
</head>
<body>
  <div class="card">
    <h1>Gagal memuat aplikasi</h1>
    <p id="msg">Terjadi kesalahan saat memulai server lokal.</p>
  </div>
</body>
</html>
"""


def find_free_port() -> int:
    for port in range(8765, 8900):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.bind(("127.0.0.1", port))
                return port
        except OSError:
            continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run_server(port: int, errors: list[str]) -> None:
    try:
        import uvicorn

        from backend.main import app

        uvicorn.run(
            app,
            host="127.0.0.1",
            port=port,
            log_level="warning",
            access_log=False,
        )
    except Exception as exc:  # noqa: BLE001 - reported to the splash screen
        errors.append(str(exc))


def wait_for_server(url: str, errors: list[str], timeout: float = 180.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if errors:
            return False
        try:
            with urllib.request.urlopen(url + "api/health", timeout=1.0) as response:
                if response.status == 200:
                    return True
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            pass
        time.sleep(0.15)
    return False


def bootstrap(port: int) -> None:
    global splash

    url = f"http://127.0.0.1:{port}/"
    errors: list[str] = []
    server_thread = threading.Thread(target=run_server, args=(port, errors), daemon=True)
    server_thread.start()

    if not wait_for_server(url, errors):
        message = errors[0] if errors else "Server lokal tidak merespons."
        try:
            splash.load_html(ERROR_HTML.replace("Terjadi kesalahan saat memulai server lokal.", message))
        except Exception:
            pass
        return

    # Pre-load the bundled sample dataset so the explorer opens with data.
    try:
        request = urllib.request.Request(
            url + "api/dataset/sample",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(request, timeout=60)
    except Exception:
        pass

    time.sleep(0.25)
    webview.create_window(
        "ADMET Gower Cluster Explorer",
        url,
        width=1360,
        height=860,
        min_size=(1024, 680),
        text_select=False,
    )

    try:
        splash.destroy()
    except Exception:
        try:
            splash.hide()
        except Exception:
            pass


def main() -> None:
    global splash

    port = find_free_port()
    splash = webview.create_window(
        "Memuat ADMET Gower Cluster Explorer",
        html=LOADING_HTML,
        width=420,
        height=250,
        resizable=False,
        frameless=True,
        on_top=True,
        easy_drag=True,
    )
    webview.start(func=bootstrap, args=(port,), debug=False)


splash = None

if __name__ == "__main__":
    main()
