/**
 * Interactive horizontal dendrogram rendered with plain SVG.
 * Geometry, colours and hover roles are fully controlled by the app; no
 * charting library is involved.
 */
import {
  armKey,
  axisStep,
  barKey,
  clusterRowRange,
  computeXMax,
} from './tree-logic.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ROW_H = 26;
const TOP_PAD = 48;
const BOTTOM_PAD = 54;
const LEFT_PAD = 12;
const ZOOM_MIN = 0.8;
const ZOOM_MAX = 2.6;
const ZOOM_STEP = 0.2;

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function hexToRgba(hex, alpha) {
  if (!hex || hex[0] !== '#') return `rgba(100,116,139,${alpha})`;
  const clean = hex.length === 4
    ? hex.slice(1).split('').map((c) => c + c).join('')
    : hex.slice(1, 7);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class DendrogramView {
  constructor({ viewport, stage, callbacks = {} }) {
    this.viewport = viewport;
    this.stage = stage;
    this.callbacks = callbacks;

    this.linkage = null;
    this.tree = null;
    this.names = [];
    this.xMax = 0.65;
    this.baseW = 700;
    this.baseH = 300;
    this.rightPad = 152;
    this.zoom = 1;
    this.cutoff = 0.3;
    this.state = {};

    this.svg = null;
    this.segs = new Map();            // segment key -> line element
    this.segsByNode = new Map();      // merge node id -> [{key, el}]
    this.leafEls = new Map();         // leaf id -> {group, bg, text}
    this.selectedBand = null;
    this.cutoffLine = null;
    this.cutoffLabel = null;

    this.hoverActive = false;
    this.panning = false;
    this._panStart = null;
    this._suppressClickUntil = 0;

    this._bindEvents();
  }

  // ------------------------------------------------------------------ events
  _bindEvents() {
    const vp = this.viewport;

    vp.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.linkage) return;
      this._panStart = {
        x: event.clientX,
        y: event.clientY,
        left: vp.scrollLeft,
        top: vp.scrollTop,
        moved: false,
        pointerId: event.pointerId,
      };
      // Pointer capture starts only when a drag really begins. Capturing on
      // pointerdown would retarget the click to the viewport and break leaf /
      // branch click selection.
    });

    vp.addEventListener('pointermove', (event) => {
      const pan = this._panStart;
      if (!pan) return;
      const dx = event.clientX - pan.x;
      const dy = event.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) > 5) {
        pan.moved = true;
        this.panning = true;
        vp.classList.add('is-panning');
        try { vp.setPointerCapture(pan.pointerId); } catch { /* ignore */ }
        this.callbacks.onHoverEnd?.();
      }
      if (pan.moved) {
        vp.scrollLeft = pan.left - dx;
        vp.scrollTop = pan.top - dy;
      }
    });

    const endPan = (event) => {
      const pan = this._panStart;
      if (!pan) return;
      this._panStart = null;
      try { vp.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      if (pan.moved) {
        this._suppressClickUntil = performance.now() + 180;
      }
      this.panning = false;
      vp.classList.remove('is-panning');
    };
    vp.addEventListener('pointerup', endPan);
    vp.addEventListener('pointercancel', endPan);

    // Hover delegation over the SVG.
    vp.addEventListener('pointerover', (event) => {
      if (this.panning || this.zoomAnimating) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const seg = target.closest('[data-seg]');
      if (seg) {
        const nodeId = Number(seg.getAttribute('data-node'));
        if (Number.isFinite(nodeId)) {
          this.callbacks.onMergeHover?.(nodeId, event);
          return;
        }
      }
      const leafRow = target.closest('[data-leaf]');
      if (leafRow) {
        const leafId = Number(leafRow.getAttribute('data-leaf'));
        if (Number.isFinite(leafId)) this.callbacks.onLeafHover?.(leafId, event);
        return;
      }
      this.callbacks.onHoverEnd?.();
    });

    vp.addEventListener('pointermove', (event) => {
      if (this.hoverActive) this.callbacks.onHoverMove?.(event);
    });

    vp.addEventListener('pointerleave', () => {
      this.callbacks.onHoverEnd?.();
    });

    vp.addEventListener('click', (event) => {
      if (performance.now() < this._suppressClickUntil) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const leafRow = target.closest('[data-leaf]');
      if (leafRow) {
        const leafId = Number(leafRow.getAttribute('data-leaf'));
        if (Number.isFinite(leafId)) this.callbacks.onLeafClick?.(leafId, event);
        return;
      }
      const seg = target.closest('[data-seg]');
      if (seg) {
        const nodeId = Number(seg.getAttribute('data-node'));
        if (Number.isFinite(nodeId)) this.callbacks.onMergeClick?.(nodeId, event);
      }
    });

    // Ctrl/Cmd + wheel zoom around the pointer.
    vp.addEventListener('wheel', (event) => {
      if (!this.linkage) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.setZoom(this.zoom * factor, { clientX: event.clientX, clientY: event.clientY });
      }
    }, { passive: false });
  }

  // ------------------------------------------------------------------ loading
  load({ linkage, tree, names, cutoff = 0.3, resetZoom = false }) {
    this.linkage = linkage;
    this.tree = tree;
    this.names = names;
    this.cutoff = cutoff;
    this.state = {};
    this.xMax = computeXMax(linkage.max_height, cutoff, 0.5);

    const longest = names.reduce((max, name) => Math.max(max, String(name).length), 0);
    this._desiredRightPad = clamp(Math.round(longest * 7.6 + 76), 150, 260);

    if (resetZoom) {
      this.zoom = 1;
      this.viewport.scrollLeft = 0;
      this.viewport.scrollTop = 0;
      this.callbacks.onZoomChange?.(this.zoom);
    }
    this._measure();
    this._buildSvg();
    this._applyState(this.state);
    this._applyZoomSize();
  }

  clear() {
    this.linkage = null;
    this.tree = null;
    this.segs.clear();
    this.segsByNode.clear();
    this.leafEls.clear();
    this.selectedBand = null;
    this.cutoffLine = null;
    this.cutoffLabel = null;
    this.stage.replaceChildren();
    this.svg = null;
    this.hoverActive = false;
  }

  _minBaseWidth() {
    // Smaller floors on phones and zoomed laptops let the tree fit without panning.
    if (!window.matchMedia) return 540;
    if (window.matchMedia('(max-width: 640px)').matches) return 320;
    if (window.matchMedia('(max-width: 1000px)').matches) return 420;
    return 540;
  }

  _measure() {
    const available = this.viewport.clientWidth || 720;
    this.baseW = Math.max(this._minBaseWidth(), Math.floor(available) - 2);
    this.rightPad = Math.min(this._desiredRightPad || 152, Math.floor(this.baseW * 0.42));
    this.baseH = TOP_PAD + this.tree.n * ROW_H + BOTTOM_PAD;
  }

  // ----------------------------------------------------------------- geometry
  _x(distance) {
    const plotRight = this.baseW - this.rightPad;
    const plotLeft = LEFT_PAD;
    return plotRight - (Number(distance) / this.xMax) * (plotRight - plotLeft);
  }

  _y(row) {
    return TOP_PAD + (row + 0.5) * ROW_H;
  }

  _nodeY(nodeId) {
    return this._y(this.tree.row[nodeId]);
  }

  _buildSvg() {
    const { tree, linkage } = this;
    if (!tree || !linkage) return;
    this.segs.clear();
    this.segsByNode.clear();
    this.leafEls.clear();

    const baseW = this.baseW;
    const baseH = this.baseH;
    const plotLeft = LEFT_PAD;
    const plotRight = baseW - this.rightPad;
    const axisY = TOP_PAD + tree.n * ROW_H;
    const n = tree.n;

    const svg = svgEl('svg', {
      class: 'dendro-svg',
      viewBox: `0 0 ${baseW} ${baseH}`,
      width: baseW,
      height: baseH,
      role: 'img',
      'aria-label': 'Gower distance dendrogram',
    });
    svg.style.width = `${baseW}px`;
    svg.style.height = `${baseH}px`;

    // 1. Grid lines, axis labels
    const gridLayer = svgEl('g', { class: 'dendro-grid', 'pointer-events': 'none' });
    const step = axisStep(this.xMax);
    const ticks = [];
    for (let v = 0; v <= this.xMax + 1e-9; v += step) {
      ticks.push(Math.round(v * 1e6) / 1e6);
      if (ticks.length > 80) break;
    }
    if (ticks.length === 0 || ticks[ticks.length - 1] < this.xMax - step * 0.15) {
      // Do not add an extra tick beyond the plot range; keep the loop values only.
    }
    for (const v of ticks) {
      const x = this._x(v);
      gridLayer.appendChild(svgEl('line', {
        class: 'grid-line', x1: x, y1: TOP_PAD - 16, x2: x, y2: axisY,
      }));
      const label = svgEl('text', {
        class: 'axis-tick', x, y: axisY + 18, 'text-anchor': 'middle',
      });
      label.textContent = v.toFixed(2);
      gridLayer.appendChild(label);
    }
    // Dashed baseline aligned with the plot width.
    gridLayer.appendChild(svgEl('line', {
      class: 'axis-baseline', x1: plotLeft, y1: axisY, x2: plotRight, y2: axisY,
    }));
    const xTitle = svgEl('text', {
      class: 'axis-title', x: (plotLeft + plotRight) / 2, y: axisY + 40, 'text-anchor': 'middle',
    });
    xTitle.textContent = 'Gower distance';
    gridLayer.appendChild(xTitle);
    svg.appendChild(gridLayer);

    // 2. Selected-cluster band (behind branches and labels)
    this.selectedBand = svgEl('rect', {
      class: 'selected-band', x: 2, y: 0, width: baseW - 4, height: 0, rx: 9,
      'pointer-events': 'none', visibility: 'hidden',
    });
    svg.appendChild(this.selectedBand);

    // 3. Merge segments (visible lines + wider transparent hit lines)
    const segLayer = svgEl('g', { class: 'dendro-segments' });
    const hitLayer = svgEl('g', { class: 'dendro-seg-hits' });
    for (const m of linkage.merges) {
      const id = m.id;
      const a = m.left;
      const b = m.right;
      const xP = this._x(m.height);
      const yA = this._nodeY(a);
      const yB = this._nodeY(b);
      const xA = this._x(tree.height[a]);
      const xB = this._x(tree.height[b]);

      const mk = (key, kind, child, attrs) => {
        const shared = {
          'data-seg': key,
          'data-node': id,
          'data-kind': kind,
          'data-child': child === null ? '' : child,
          ...attrs,
        };
        const line = svgEl('line', { class: 'seg', ...shared });
        segLayer.appendChild(line);
        const hit = svgEl('line', { class: 'seg-hit', ...shared });
        hitLayer.appendChild(hit);
        this.segs.set(key, line);
        let list = this.segsByNode.get(id);
        if (!list) {
          list = [];
          this.segsByNode.set(id, list);
        }
        list.push({ key, el: line });
      };

      mk(barKey(id), 'bar', null, { x1: xP, y1: yA, x2: xP, y2: yB });
      mk(armKey(id, a), 'arm', a, { x1: xP, y1: yA, x2: xA, y2: yA });
      mk(armKey(id, b), 'arm', b, { x1: xP, y1: yB, x2: xB, y2: yB });
    }
    svg.appendChild(segLayer);
    svg.appendChild(hitLayer);

    // 4. Cutoff line + label
    this.cutoffLine = svgEl('line', {
      class: 'cutoff-line', x1: 0, x2: 0, y1: TOP_PAD - 18, y2: axisY,
      'pointer-events': 'none',
    });
    this.cutoffLabel = svgEl('text', {
      class: 'cutoff-label', x: 0, y: TOP_PAD - 28, 'text-anchor': 'middle',
      'pointer-events': 'none',
    });
    svg.appendChild(this.cutoffLine);
    svg.appendChild(this.cutoffLabel);

    // 5. Leaf rows (labels + hit areas)
    const leafLayer = svgEl('g', { class: 'dendro-leaves' });
    for (let r = 0; r < n; r += 1) {
      const leafId = tree.leafOrder[r];
      const cy = this._y(r);
      const group = svgEl('g', { class: 'leaf-row', 'data-leaf': leafId });
      const bg = svgEl('rect', {
        class: 'leaf-row-bg',
        x: plotRight + 5,
        y: cy - ROW_H / 2 + 2.5,
        width: baseW - plotRight - 11,
        height: ROW_H - 5,
        rx: 7,
      });
      const text = svgEl('text', {
        class: 'leaf-label', x: plotRight + 13, y: cy, 'dominant-baseline': 'central',
      });
      const hit = svgEl('rect', {
        class: 'leaf-hit',
        x: plotRight + 1,
        y: cy - ROW_H / 2,
        width: Math.max(10, baseW - plotRight - 2),
        height: ROW_H,
        fill: 'transparent',
      });
      group.appendChild(bg);
      group.appendChild(text);
      group.appendChild(hit);
      leafLayer.appendChild(group);
      this.leafEls.set(leafId, { group, bg, text });
    }
    svg.appendChild(leafLayer);

    this.svg = svg;
    this.stage.replaceChildren(svg);
    this._applyZoomSize();
  }

  _applyZoomSize() {
    if (!this.svg) return;
    const w = this.baseW * this.zoom;
    const h = this.baseH * this.zoom;
    this.svg.setAttribute('width', String(w));
    this.svg.setAttribute('height', String(h));
    this.svg.style.width = `${w}px`;
    this.svg.style.height = `${h}px`;
    this.stage.style.width = `${w}px`;
    this.stage.style.height = `${h}px`;
  }

  // ------------------------------------------------------------------ state
  update(state) {
    if (!this.linkage || !this.tree) return;
    const next = { ...this.state, ...state };
    this.state = next;

    const desiredX = computeXMax(this.linkage.max_height, next.cutoff ?? this.cutoff, 0.5);
    const xChanged = Math.abs(desiredX - this.xMax) > 1e-9;
    if (xChanged) {
      const cx = (this.viewport.scrollLeft + this.viewport.clientWidth / 2) / (this.baseW * this.zoom);
      const cy = (this.viewport.scrollTop + this.viewport.clientHeight / 2) / (this.baseH * this.zoom);
      this.xMax = desiredX;
      this._buildSvg();
      this._applyState(next);
      this.viewport.scrollLeft = Math.max(0, cx * this.baseW * this.zoom - this.viewport.clientWidth / 2);
      this.viewport.scrollTop = Math.max(0, cy * this.baseH * this.zoom - this.viewport.clientHeight / 2);
      return;
    }
    this._applyState(next);
  }

  _clearHoverClasses() {
    this.hoverActive = false;
    if (this.svg) this.svg.classList.remove('has-focus');
    for (const el of this.segs.values()) {
      el.classList.remove('seg--primary', 'seg--context');
    }
    for (const { group } of this.leafEls.values()) {
      group.classList.remove('is-hover-active');
    }
  }

  _applyState(state) {
    if (!this.svg || !this.tree) return;
    this._clearHoverClasses();

    const analysis = state.analysis || null;
    const leafCluster = analysis ? analysis.leaf_cluster : null;
    const clusterMap = new Map();
    if (analysis) {
      for (const c of analysis.clusters) clusterMap.set(c.id, c);
    }
    const uniform = state.clusterIndexData ? state.clusterIndexData.uniform : null;
    const selected = state.selectedCluster ?? null;
    const references = new Set(state.references || []);
    const refColors = state.refColors || {};
    const search = state.search || { matches: new Set(), current: null };
    const showCodes = Boolean(state.showCodes);
    const cutoff = state.cutoff ?? this.cutoff;

    // Segments
    for (const [id, segObjs] of this.segsByNode) {
      const cid = uniform ? uniform[id] : 0;
      const cluster = cid > 0 ? clusterMap.get(cid) : null;
      const isSelected = Boolean(cluster && selected === cid);
      const color = cluster ? cluster.ink_color : '#c2ccd9';
      const glow = cluster ? hexToRgba(cluster.ink_color, 0.72) : 'rgba(148,163,184,0.5)';
      for (const { el } of segObjs) {
        el.classList.toggle('seg-cluster', Boolean(cluster));
        el.classList.toggle('seg-above', !cluster);
        el.classList.toggle('is-cluster-selected', isSelected);
        el.style.stroke = color;
        el.style.strokeWidth = cluster ? (isSelected ? '2.5px' : '1.75px') : '1.35px';
        el.style.opacity = cluster ? '1' : '0.9';
        el.style.setProperty('--glow', glow);
      }
    }

    // Selected cluster band
    if (this.selectedBand) {
      const cluster = selected != null ? clusterMap.get(selected) : null;
      if (cluster && leafCluster) {
        const range = clusterRowRange(this.tree, leafCluster, selected);
        if (range) {
          const yTop = TOP_PAD + range.minRow * ROW_H + 1;
          const height = (range.maxRow - range.minRow + 1) * ROW_H - 2;
          this.selectedBand.setAttribute('x', '2');
          this.selectedBand.setAttribute('y', String(yTop));
          this.selectedBand.setAttribute('width', String(this.baseW - 4));
          this.selectedBand.setAttribute('height', String(height));
          this.selectedBand.style.fill = cluster.color;
          this.selectedBand.style.opacity = '0.085';
          this.selectedBand.setAttribute('visibility', 'visible');
        } else {
          this.selectedBand.setAttribute('visibility', 'hidden');
        }
      } else {
        this.selectedBand.setAttribute('visibility', 'hidden');
      }
    }

    // Leaf rows + labels
    for (const leafId of this.tree.leafOrder) {
      const obj = this.leafEls.get(leafId);
      if (!obj) continue;
      const { group, bg, text } = obj;
      const name = String(this.names[leafId]);
      const cid = leafCluster ? leafCluster[leafId] : 0;
      const cluster = clusterMap.get(cid);
      const isRef = references.has(name);

      text.replaceChildren();
      let label = name;
      if (showCodes && cluster) label += ` [C${cid}]`;
      text.appendChild(document.createTextNode(label));
      if (isRef) {
        const star = svgEl('tspan', { class: 'leaf-ref-star' });
        star.style.fill = refColors[name] || '#c74045';
        star.textContent = ' ★';
        text.appendChild(star);
      }
      text.style.fill = cluster ? cluster.ink_color : '#64748b';
      text.style.fontWeight = isRef ? '700' : (selected != null && cid === selected ? '650' : '500');
      group.classList.toggle('is-reference', isRef);
      group.classList.toggle('is-selected-leaf', selected != null && cid === selected);

      const isMatch = search.matches ? search.matches.has(leafId) : false;
      const isCurrent = search.current === leafId;
      group.classList.toggle('is-search-match', isMatch && !isCurrent);
      group.classList.toggle('is-search-current', isCurrent);
      bg.style.fill = isCurrent ? '#ffe08a' : (isMatch ? '#fff2c2' : 'transparent');
      bg.style.opacity = isCurrent ? '0.95' : (isMatch ? '0.8' : '0');
    }

    // Cutoff line
    this.cutoff = cutoff;
    if (this.cutoffLine && this.cutoffLabel) {
      const x = this._x(cutoff);
      const plotLeft = LEFT_PAD;
      const plotRight = this.baseW - this.rightPad;
      this.cutoffLine.setAttribute('x1', String(x));
      this.cutoffLine.setAttribute('x2', String(x));
      this.cutoffLabel.setAttribute('x', String(clamp(x, plotLeft + 62, plotRight - 62)));
      this.cutoffLabel.textContent = `CUT-OFF = ${Number(cutoff).toFixed(3)}`;
    }
  }

  previewCutoff(cutoff) {
    if (!this.cutoffLine || !this.cutoffLabel) return;
    const value = Number(cutoff);
    if (!Number.isFinite(value)) return;
    const x = this._x(value);
    const plotLeft = LEFT_PAD;
    const plotRight = this.baseW - this.rightPad;
    this.cutoffLine.setAttribute('x1', String(x));
    this.cutoffLine.setAttribute('x2', String(x));
    this.cutoffLabel.setAttribute('x', String(clamp(x, plotLeft + 62, plotRight - 62)));
    this.cutoffLabel.textContent = `CUT-OFF = ${value.toFixed(3)}`;
  }

  // ------------------------------------------------------------------- hover
  setHoverState(active) {
    this.hoverActive = active;
  }

  applyHoverRoles(roles) {
    if (!this.svg) return;
    this._clearHoverClasses();
    if (!roles) return;
    this.hoverActive = true;
    this.svg.classList.add('has-focus');
    for (const [key, el] of this.segs) {
      if (roles.primarySegments.has(key)) el.classList.add('seg--primary');
      else if (roles.contextSegments.has(key)) el.classList.add('seg--context');
    }
    for (const leafId of roles.activeLeaves) {
      const obj = this.leafEls.get(leafId);
      if (obj) obj.group.classList.add('is-hover-active');
    }
  }

  clearHoverVisuals() {
    this._clearHoverClasses();
  }

  // -------------------------------------------------------------------- zoom
  setZoom(nextZoom, { clientX = null, clientY = null } = {}) {
    if (!this.svg) return;
    const next = clamp(nextZoom, ZOOM_MIN, ZOOM_MAX);
    if (Math.abs(next - this.zoom) < 1e-4) return;
    const vp = this.viewport;
    const old = this.zoom;
    const rect = vp.getBoundingClientRect();
    let anchorX;
    let anchorY;
    if (clientX !== null && clientY !== null) {
      anchorX = (vp.scrollLeft + (clientX - rect.left)) / (this.baseW * old);
      anchorY = (vp.scrollTop + (clientY - rect.top)) / (this.baseH * old);
    } else {
      anchorY = (vp.scrollTop + vp.clientHeight / 2) / (this.baseH * old);
      // Keep the leaf labels (right edge) visible when zooming from the fitted view.
      anchorX = vp.scrollLeft <= 4 ? 1 : (vp.scrollLeft + vp.clientWidth / 2) / (this.baseW * old);
    }
    this.zoom = next;
    this._applyZoomSize();
    const newW = this.baseW * next;
    const newH = this.baseH * next;
    let targetLeft;
    let targetTop;
    if (clientX !== null && clientY !== null) {
      targetLeft = anchorX * newW - (clientX - rect.left);
      targetTop = anchorY * newH - (clientY - rect.top);
    } else if (anchorX === 1) {
      targetLeft = newW - vp.clientWidth;
      targetTop = anchorY * newH - vp.clientHeight / 2;
    } else {
      targetLeft = anchorX * newW - vp.clientWidth / 2;
      targetTop = anchorY * newH - vp.clientHeight / 2;
    }
    vp.scrollLeft = clamp(targetLeft, 0, Math.max(0, vp.scrollWidth - vp.clientWidth));
    vp.scrollTop = clamp(targetTop, 0, Math.max(0, vp.scrollHeight - vp.clientHeight));
    this.callbacks.onZoomChange?.(next);
  }

  zoomIn() { this.setZoom(this.zoom + ZOOM_STEP); }
  zoomOut() { this.setZoom(this.zoom - ZOOM_STEP); }

  resetZoom() {
    this.zoom = 1;
    this._applyZoomSize();
    this.viewport.scrollLeft = 0;
    this.viewport.scrollTop = 0;
    this.callbacks.onZoomChange?.(this.zoom);
  }

  scrollToLeaf(leafId, { smooth = true } = {}) {
    if (!this.tree || !this.svg) return;
    const row = this.tree.rowOfLeaf[leafId];
    if (row === undefined) return;
    const vp = this.viewport;
    const targetTop = (TOP_PAD + row * ROW_H + ROW_H / 2) * this.zoom - vp.clientHeight / 2;
    const targetLeft = Math.max(0, this.baseW * this.zoom - vp.clientWidth);
    const behavior = smooth ? 'smooth' : 'auto';
    vp.scrollTo({ top: Math.max(0, targetTop), left: targetLeft, behavior });
  }

  // ---------------------------------------------------------------- resize
  handleResize() {
    if (!this.linkage || !this.tree) return;
    const newW = Math.max(this._minBaseWidth(), Math.floor(this.viewport.clientWidth || 720) - 2);
    if (Math.abs(newW - this.baseW) <= 12) return;
    const vp = this.viewport;
    const ratioX = (vp.scrollLeft + vp.clientWidth / 2) / (this.baseW * this.zoom);
    const ratioY = (vp.scrollTop + vp.clientHeight / 2) / (this.baseH * this.zoom);
    this.baseW = newW;
    this.rightPad = Math.min(this._desiredRightPad || 152, Math.floor(this.baseW * 0.42));
    this._buildSvg();
    this._applyState(this.state);
    vp.scrollLeft = Math.max(0, ratioX * this.baseW * this.zoom - vp.clientWidth / 2);
    vp.scrollTop = Math.max(0, ratioY * this.baseH * this.zoom - vp.clientHeight / 2);
  }

  getZoom() { return this.zoom; }
}
