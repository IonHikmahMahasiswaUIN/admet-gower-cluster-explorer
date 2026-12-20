/* GowerLab — animasi float card + modal hitung Gower dari Excel */
(() => {
  "use strict";

  /* ---------------- animasi float card: parallax scroll ---------------- */
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const floatCards = Array.from(document.querySelectorAll(".float-card[data-parallax]"));
  if (!reduceMotion && floatCards.length) {
    let parallaxRaf = 0;
    const updateFloatParallax = () => {
      parallaxRaf = 0;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      floatCards.forEach((card, index) => {
        const factor = index === 0 ? -0.12 : -0.08;
        card.style.transform = `translate3d(0, ${y * factor}px, 0)`;
      });
    };
    const requestFloatParallax = () => {
      if (parallaxRaf) return;
      parallaxRaf = requestAnimationFrame(updateFloatParallax);
    };
    window.addEventListener("scroll", requestFloatParallax, { passive: true });
    window.addEventListener("resize", requestFloatParallax);
    requestFloatParallax();
  }

  /* ---------------- modal hitung Gower ---------------- */
  const $ = (id) => document.getElementById(id);
  const overlay = $("overlay");
  if (!overlay) return;

  const dropzone = $("dropzone");
  const fileInput = $("fileInput");
  const PENDING_KEY = "gowerlab.pendingCsv";
  const PENDING_NAME_KEY = "gowerlab.pendingName";

  const state = {
    token: null,
    filename: "",
    size: 0,
    sheets: [],
    result: null,
  };

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));

  const formatSize = (bytes) => {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  };

  function showError(id, message) {
    const el = $(id);
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function hideError(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = true;
    el.textContent = "";
  }

  function setBtnLoading(btn, loading, loadingText) {
    if (!btn) return;
    if (loading) {
      if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span>${esc(loadingText || "Memproses…")}`;
    } else {
      btn.disabled = false;
      if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
    }
  }

  async function parseResponse(res) {
    let data = null;
    try { data = await res.json(); } catch (_) { /* bukan JSON */ }
    if (!res.ok) {
      let msg = data && data.detail ? data.detail : `Permintaan gagal (HTTP ${res.status}).`;
      if (msg && typeof msg === "object" && msg.message) msg = msg.message;
      if (Array.isArray(msg)) msg = msg.map((x) => x.msg || JSON.stringify(x)).join("; ");
      throw new Error(String(msg));
    }
    return data;
  }

  async function apiPostJSON(url, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseResponse(res);
  }

  function resetState() {
    state.token = null;
    state.filename = "";
    state.size = 0;
    state.sheets = [];
    state.result = null;
  }

  function openModal() {
    resetState();
    hideError("uploadError");
    hideError("gxError");
    hideError("gxResultError");
    fileInput.value = "";
    dropzone.classList.remove("is-dragover", "is-loading");
    setBtnLoading($("gxRun"), false);
    overlay.hidden = false;
    document.body.classList.add("modal-open");
    setStep(1);
    setTimeout(() => $("pickBtn") && $("pickBtn").focus(), 80);
  }

  function closeModal() {
    overlay.hidden = true;
    document.body.classList.remove("modal-open");
  }

  function setStep(step) {
    document.querySelectorAll("#stepper li").forEach((li) => {
      const s = Number(li.dataset.step);
      li.classList.toggle("active", s === step);
      li.classList.toggle("done", s < step);
    });
    document.querySelectorAll(".step").forEach((el) => { el.hidden = true; });
    const target = $(["", "stepUpload", "stepInput", "stepResult"][step]);
    if (target) target.hidden = false;
    $("modalBody").scrollTop = 0;
  }

  function backToUpload() {
    hideError("uploadError");
    hideError("gxError");
    fileInput.value = "";
    setStep(1);
  }

  /* ---------------- buka / tutup ---------------- */
  document.querySelectorAll("[data-open]").forEach((btn) => {
    btn.addEventListener("click", () => openModal());
  });
  document.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", closeModal);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !overlay.hidden) closeModal();
  });

  /* ---------------- upload: drag & drop / picker ---------------- */
  dropzone.addEventListener("click", (e) => {
    if (e.target.closest("button, a")) return;
    if (!dropzone.classList.contains("is-loading")) fileInput.click();
  });

  dropzone.addEventListener("keydown", (e) => {
    if (e.target !== dropzone) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!dropzone.classList.contains("is-loading")) fileInput.click();
    }
  });

  $("pickBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    fileInput.click();
  });

  $("templateLink").addEventListener("click", (e) => e.stopPropagation());

  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0]);
  });

  ["dragenter", "dragover"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!dropzone.classList.contains("is-loading")) dropzone.classList.add("is-dragover");
    })
  );

  ["dragleave", "dragend"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove("is-dragover");
    })
  );

  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.remove("is-dragover");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  async function handleFile(file) {
    hideError("uploadError");
    if (!/\.(xlsx|xlsm)$/i.test(file.name)) {
      showError("uploadError", "Format berkas tidak didukung. Pilih berkas Excel (.xlsx atau .xlsm).");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showError("uploadError", "Ukuran berkas melebihi batas 25 MB.");
      return;
    }

    const judulAsli = $("dropTitle").textContent;
    const teksAsli = $("dropText").textContent;
    $("dropTitle").textContent = "Memeriksa berkas…";
    $("dropText").textContent = `${file.name} sedang dibaca.`;
    dropzone.classList.add("is-loading");

    const formData = new FormData();
    formData.append("file", file, file.name);

    try {
      const res = await fetch("/api/gower/inspect", { method: "POST", body: formData });
      const data = await parseResponse(res);
      setupInput(data);
      setStep(2);
    } catch (err) {
      showError("uploadError", err.message || "Gagal memproses berkas.");
    } finally {
      dropzone.classList.remove("is-loading");
      $("dropTitle").textContent = judulAsli;
      $("dropText").textContent = teksAsli;
      fileInput.value = "";
    }
  }

  /* ---------------- langkah input ---------------- */
  function renderChipRow(el, items, max = 8) {
    const arr = items || [];
    if (!arr.length) {
      el.innerHTML = '<span class="chip chip--more">Tidak terdeteksi</span>';
      return;
    }
    let html = arr.slice(0, max)
      .map((v) => `<span class="chip" title="${esc(v)}">${esc(v)}</span>`)
      .join("");
    if (arr.length > max) html += `<span class="chip chip--more">+${arr.length - max} lagi</span>`;
    el.innerHTML = html;
  }

  function applySheet(sheetName) {
    const sheet = state.sheets.find((s) => s.nama_sheet === sheetName);
    if (!sheet) return;
    $("gxStart").value = sheet.kolom_awal;
    $("gxEnd").value = sheet.kolom_akhir;
    $("gxParam").value = sheet.kolom_variabel;
    $("gxNSenyawa").textContent = sheet.n_senyawa;
    $("gxNVar").textContent = sheet.n_variabel;
    renderChipRow($("gxSenyawaChips"), sheet.senyawa, 8);
    renderChipRow($("gxVarChips"), sheet.variabel, 8);
  }

  function setupInput(data) {
    state.token = data.token;
    state.filename = data.filename;
    state.size = data.size;
    state.sheets = data.sheets || [];
    state.result = null;

    $("gxFileName").textContent = data.filename;
    $("gxFileSize").textContent = formatSize(data.size);

    const sel = $("gxSheet");
    sel.innerHTML = state.sheets
      .map((s) => `<option value="${esc(s.nama_sheet)}">${esc(s.nama_sheet)}</option>`)
      .join("");
    const defaultSheet = state.sheets.some((s) => s.nama_sheet === data.default_sheet)
      ? data.default_sheet
      : state.sheets[0] && state.sheets[0].nama_sheet;
    sel.value = defaultSheet;
    applySheet(defaultSheet);
    hideError("gxError");
  }

  $("gxSheet").addEventListener("change", (e) => applySheet(e.target.value));
  $("gxChangeFile").addEventListener("click", backToUpload);
  $("gxBackToUpload").addEventListener("click", backToUpload);
  $("gxAgain").addEventListener("click", () => {
    hideError("gxError");
    hideError("gxResultError");
    setStep(2);
  });
  $("gxClose").addEventListener("click", closeModal);

  $("gxRun").addEventListener("click", async () => {
    hideError("gxError");
    if (!state.token) {
      showError("gxError", "Berkas belum diimport. Kembali ke langkah import.");
      return;
    }
    const payload = {
      token: state.token,
      sheet: $("gxSheet").value,
      kolom_awal: $("gxStart").value.trim().toUpperCase(),
      kolom_akhir: $("gxEnd").value.trim().toUpperCase(),
      kolom_variabel: $("gxParam").value.trim().toUpperCase(),
    };
    if (!payload.kolom_awal || !payload.kolom_akhir || !payload.kolom_variabel) {
      showError("gxError", "Lengkapi kolom awal, kolom akhir, dan kolom parameter.");
      return;
    }
    if (!payload.sheet) {
      showError("gxError", "Pilih sheet data terlebih dahulu.");
      return;
    }

    const btn = $("gxRun");
    setBtnLoading(btn, true, "Menghitung matriks Gower…");
    try {
      const data = await apiPostJSON("/api/gower/compute", payload);
      state.result = data;
      renderResult(data);
      setStep(3);
    } catch (err) {
      showError("gxError", err.message || "Perhitungan Gower gagal.");
    } finally {
      setBtnLoading(btn, false);
    }
  });

  /* ---------------- langkah hasil ---------------- */
  function fmtNum(value, digits = 3) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "–";
    return n.toFixed(digits);
  }

  function statBox(label, value, sub) {
    return `<div class="result-stat"><span>${esc(label)}</span><b>${esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>`;
  }

  function renderPreview(preview) {
    const wrap = $("gxPreviewWrap");
    const baris = (preview && preview.baris) || [];
    const kolom = (preview && preview.kolom) || [];
    const nilai = (preview && preview.nilai) || [];
    if (!baris.length) {
      wrap.innerHTML = '<div class="chip-row"><span class="chip chip--more">Tidak ada pratinjau</span></div>';
      return;
    }
    const head = `<tr><th></th>${kolom.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
    const body = baris.map((name, i) => {
      const row = nilai[i] || [];
      return `<tr><td>${esc(name)}</td>${row.map((v) => `<td>${Number(v).toFixed(2)}</td>`).join("")}</tr>`;
    }).join("");
    wrap.innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  function renderResult(data) {
    const info = data.info;
    $("gxResTitle").textContent = `${info.n_senyawa} senyawa · ${info.n_variabel} variabel`;
    $("gxResSub").textContent =
      `Sheet "${info.nama_sheet}" · ${info.n_numerik} variabel numerik, ${info.n_kategorik} kategorik · ` +
      `kolom ${info.kolom_awal}–${info.kolom_akhir}, parameter ${info.kolom_variabel}`;

    $("gxStats").innerHTML = [
      statBox("Senyawa", info.n_senyawa, "dalam matriks"),
      statBox("Variabel", info.n_variabel, `${info.n_numerik} numerik · ${info.n_kategorik} kategorik`),
      statBox("Jarak minimum", fmtNum(info.jarak_min, 3), "Gower"),
      statBox("Jarak maksimum", fmtNum(info.jarak_maks, 3), "Gower"),
      statBox("Jarak rata-rata", fmtNum(info.jarak_rata, 3), "Gower"),
    ].join("");
    renderPreview(data.preview || (info.gower_pratinjau || null));
    hideError("gxResultError");
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Gagal membaca berkas."));
      reader.readAsDataURL(blob);
    });
  }

  function browserDownload(filename, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  $("gxCsvDownload").addEventListener("click", async () => {
    const data = state.result;
    if (!data || !data.csv) return;
    hideError("gxResultError");
    const filename = (data.dataset && data.dataset.filename) || "gower_distance.csv";
    const blob = new Blob([data.csv], { type: "text/csv;charset=utf-8" });
    // Desktop app: native Save As dialog. Browser: normal download.
    const desktop = window.pywebview && window.pywebview.api;
    if (desktop && typeof desktop.save_file === "function") {
      const btn = $("gxCsvDownload");
      setBtnLoading(btn, true, "Menyimpan…");
      try {
        const result = await desktop.save_file(filename, await blobToBase64(blob));
        if (!result || result.ok !== true) {
          if (!(result && result.cancelled)) {
            showError("gxResultError", (result && result.error) || "Berkas tidak dapat disimpan.");
          }
        }
      } catch (err) {
        showError("gxResultError", (err && err.message) || "Berkas tidak dapat disimpan.");
      } finally {
        setBtnLoading(btn, false);
      }
      return;
    }
    browserDownload(filename, blob);
  });

  $("gxOpenExplorer").addEventListener("click", () => {
    const data = state.result;
    if (!data || !data.csv) {
      showError("gxResultError", "Matriks Gower belum tersedia. Hitung ulang terlebih dahulu.");
      return;
    }
    try {
      sessionStorage.setItem(PENDING_KEY, data.csv);
      sessionStorage.setItem(PENDING_NAME_KEY, (data.dataset && data.dataset.filename) || "gower_distance.csv");
    } catch (_) { /* tanpa sessionStorage, explorer tetap memakai dataset di server */ }
    window.location.href = "/app";
  });

  /* ---------------- simpan templat (desktop Save As / browser download) ---------------- */
  function filenameFromDisposition(disposition, fallback) {
    const match = /filename="?([^";]+)"?/i.exec(disposition || "");
    return match ? match[1] : fallback;
  }

  async function saveTemplateLink(link) {
    const url = link.getAttribute("href");
    if (!url) return;
    const fallback = url.endsWith(".csv") ? "templat_gower_distance.csv" : "templat_hitung_gower.xlsx";
    const originalHtml = link.innerHTML;
    link.classList.add("is-loading");
    link.setAttribute("aria-busy", "true");
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Gagal mengambil templat (HTTP ${res.status}).`);
      const blob = await res.blob();
      const filename = filenameFromDisposition(res.headers.get("Content-Disposition"), fallback);
      const desktop = window.pywebview && window.pywebview.api;
      if (desktop && typeof desktop.save_file === "function") {
        const result = await desktop.save_file(filename, await blobToBase64(blob));
        if (!result || result.ok !== true) {
          if (!(result && result.cancelled)) {
            const msg = (result && result.error) || "Templat tidak dapat disimpan.";
            if (overlay && !overlay.hidden) showError("uploadError", msg);
            else window.alert(msg);
          }
        }
      } else {
        browserDownload(filename, blob);
      }
    } catch (err) {
      const msg = (err && err.message) || "Templat tidak dapat disimpan.";
      if (overlay && !overlay.hidden) showError("uploadError", msg);
      else window.alert(msg);
    } finally {
      link.classList.remove("is-loading");
      link.removeAttribute("aria-busy");
      link.innerHTML = originalHtml;
    }
  }

  document.querySelectorAll('a[href^="/api/template/"]').forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      saveTemplateLink(link);
    });
  });
})();
