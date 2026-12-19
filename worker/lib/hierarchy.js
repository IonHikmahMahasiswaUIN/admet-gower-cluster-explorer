/**
 * Hierarchy math for the hosted site: a JavaScript port of the SciPy calls
 * used by the source notebook and the local Python backend:
 *
 *   Z = optimal_leaf_ordering(linkage(condensed, method=method), condensed)
 *   labels = fcluster(Z, t=cutoff, criterion="distance")
 *
 * linkage() follows scipy.cluster.hierarchy (single -> MST, complete /
 * average / weighted / ward -> nearest-neighbour chain).  optimal_leaf_ordering
 * and fcluster follow the SciPy Cython sources (Bar-Joseph et al. 2001).
 * Float32 arithmetic in the OLO dynamic programme is kept with Math.fround so
 * the resulting leaf order matches SciPy.
 */

export const LINKAGE_METHODS = ['single', 'complete', 'average', 'weighted', 'ward'];
const INF = Number.POSITIVE_INFINITY;
const f32 = Math.fround;

// ---------------------------------------------------------------- indexing

export function condensedIndex(n, i, j) {
  if (i < j) return n * i - (i * (i + 1)) / 2 + (j - i - 1);
  if (i > j) return n * j - (j * (j + 1)) / 2 + (i - j - 1);
  return -1;
}

export function squareform(condensed, n) {
  const out = new Float64Array(n * n);
  let k = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const v = condensed[k];
      k += 1;
      out[i * n + j] = v;
      out[j * n + i] = v;
    }
  }
  return out;
}

// ----------------------------------------------------------------- linkage

function distanceUpdate(method) {
  switch (method) {
    case 'single':
      return (dxi, dyi) => (dxi < dyi ? dxi : dyi);
    case 'complete':
      return (dxi, dyi) => (dxi > dyi ? dxi : dyi);
    case 'average':
      return (dxi, dyi, _dxy, nx, ny) => (nx * dxi + ny * dyi) / (nx + ny);
    case 'weighted':
      return (dxi, dyi) => 0.5 * (dxi + dyi);
    case 'ward':
      return (dxi, dyi, dxy, nx, ny, ni) => {
        const t = 1.0 / (nx + ny + ni);
        return Math.sqrt(
          (ni + nx) * t * dxi * dxi + (ni + ny) * t * dyi * dyi - ni * t * dxy * dxy,
        );
      };
    default:
      throw new Error(`Unknown linkage method '${method}'.`);
  }
}

/** Relabel an unsorted dendrogram (SciPy `label`): child order by root id, sizes. */
function labelClusters(Z, n) {
  const parent = new Int32Array(2 * n - 1);
  const size = new Int32Array(2 * n - 1).fill(1);
  for (let i = 0; i < 2 * n - 1; i += 1) parent[i] = i;
  let nextLabel = n;
  const find = (x) => {
    let p = x;
    while (parent[x] !== x) x = parent[x];
    while (parent[p] !== x) {
      const next = parent[p];
      parent[p] = x;
      p = next;
    }
    return x;
  };
  for (let i = 0; i < n - 1; i += 1) {
    const x = Z[i][0];
    const y = Z[i][1];
    const xr = find(x);
    const yr = find(y);
    if (xr < yr) {
      Z[i][0] = xr;
      Z[i][1] = yr;
    } else {
      Z[i][0] = yr;
      Z[i][1] = xr;
    }
    const merged = size[xr] + size[yr];
    parent[xr] = nextLabel;
    parent[yr] = nextLabel;
    size[nextLabel] = merged;
    Z[i][3] = merged;
    nextLabel += 1;
  }
}

function stableArgsortHeights(Z) {
  const idx = Z.map((_, i) => i);
  idx.sort((a, b) => (Z[a][2] - Z[b][2]) || (a - b));
  return idx.map((i) => Z[i]);
}

function nnChain(condensed, n, method) {
  const newDist = distanceUpdate(method);
  const D = Float64Array.from(condensed);
  const size = new Int32Array(n).fill(1);
  const chain = new Int32Array(n);
  let chainLength = 0;
  const Z = [];

  for (let k = 0; k < n - 1; k += 1) {
    if (chainLength === 0) {
      chainLength = 1;
      for (let i = 0; i < n; i += 1) {
        if (size[i] > 0) {
          chain[0] = i;
          break;
        }
      }
    }
    let x = 0;
    let y = 0;
    let dist = 0;
    for (;;) {
      x = chain[chainLength - 1];
      let currentMin;
      if (chainLength > 1) {
        y = chain[chainLength - 2];
        currentMin = D[condensedIndex(n, x, y)];
      } else {
        currentMin = INF;
      }
      for (let i = 0; i < n; i += 1) {
        if (size[i] === 0 || x === i) continue;
        dist = D[condensedIndex(n, x, i)];
        if (dist < currentMin) {
          currentMin = dist;
          y = i;
        }
      }
      if (chainLength > 1 && y === chain[chainLength - 2]) {
        dist = currentMin;
        break;
      }
      chain[chainLength] = y;
      chainLength += 1;
    }
    chainLength -= 2;
    if (x > y) {
      const tmp = x;
      x = y;
      y = tmp;
    }
    const nx = size[x];
    const ny = size[y];
    Z.push([x, y, dist, nx + ny]);
    size[x] = 0;
    size[y] = nx + ny;
    for (let i = 0; i < n; i += 1) {
      const ni = size[i];
      if (ni === 0 || i === y) continue;
      D[condensedIndex(n, i, y)] = newDist(
        D[condensedIndex(n, i, x)],
        D[condensedIndex(n, i, y)],
        dist, nx, ny, ni,
      );
    }
  }
  const sorted = stableArgsortHeights(Z);
  for (const row of sorted) {
    if (row[3] !== undefined) row[3] = 0;
  }
  labelClusters(sorted, n);
  return sorted;
}

function mstSingleLinkage(condensed, n) {
  const Z = [];
  const merged = new Int32Array(n);
  const D = new Float64Array(n).fill(INF);
  let x = 0;
  for (let k = 0; k < n - 1; k += 1) {
    let y = 0;
    let currentMin = INF;
    merged[x] = 1;
    for (let i = 0; i < n; i += 1) {
      if (merged[i] === 1) continue;
      const dist = condensed[condensedIndex(n, x, i)];
      if (D[i] > dist) D[i] = dist;
      if (D[i] < currentMin) {
        y = i;
        currentMin = D[i];
      }
    }
    Z.push([x, y, currentMin, 1]);
    x = y;
  }
  const sorted = stableArgsortHeights(Z);
  for (const row of sorted) row[3] = 0;
  labelClusters(sorted, n);
  return sorted;
}

/** Raw linkage matrix (rows [left, right, height, size]) without OLO. */
export function linkage(condensed, n, method) {
  if (!LINKAGE_METHODS.includes(method)) throw new Error(`Unknown linkage method '${method}'.`);
  if (n < 2) throw new Error('At least 2 compounds are required for clustering.');
  if (method === 'single') return mstSingleLinkage(condensed, n);
  return nnChain(condensed, n, method);
}

export function leavesList(Z, n) {
  const out = [];
  const stack = [2 * n - 2];
  while (stack.length) {
    const node = stack.pop();
    if (node < n) {
      out.push(node);
    } else {
      const row = Z[node - n];
      stack.push(row[1]);
      stack.push(row[0]);
    }
  }
  return out;
}

// ------------------------------------------------------ optimal leaf order

function dualSwap(darr, iarr, i1, i2) {
  const dt = darr[i1];
  darr[i1] = darr[i2];
  darr[i2] = dt;
  const it = iarr[i1];
  iarr[i1] = iarr[i2];
  iarr[i2] = it;
}

/** SciPy `_simultaneous_sort`: quicksort on float32 values with an index array. */
function simultaneousSort(dist, idx, offset, size) {
  if (size <= 1) return;
  if (size === 2) {
    if (dist[offset] > dist[offset + 1]) dualSwap(dist, idx, offset, offset + 1);
    return;
  }
  if (size === 3) {
    if (dist[offset] > dist[offset + 1]) dualSwap(dist, idx, offset, offset + 1);
    if (dist[offset + 1] > dist[offset + 2]) {
      dualSwap(dist, idx, offset + 1, offset + 2);
      if (dist[offset] > dist[offset + 1]) dualSwap(dist, idx, offset, offset + 1);
    }
    return;
  }
  let pivotIdx = Math.floor(size / 2);
  if (dist[offset] > dist[offset + size - 1]) dualSwap(dist, idx, offset, offset + size - 1);
  if (dist[offset + size - 1] > dist[offset + pivotIdx]) dualSwap(dist, idx, offset + size - 1, offset + pivotIdx);
  if (dist[offset] > dist[offset + size - 1]) dualSwap(dist, idx, offset, offset + size - 1);
  const pivotVal = dist[offset + size - 1];
  let storeIdx = 0;
  for (let i = 0; i < size - 1; i += 1) {
    if (dist[offset + i] < pivotVal) {
      dualSwap(dist, idx, offset + i, offset + storeIdx);
      storeIdx += 1;
    }
  }
  dualSwap(dist, idx, offset + storeIdx, offset + size - 1);
  pivotIdx = storeIdx;
  if (pivotIdx > 1) simultaneousSort(dist, idx, offset, pivotIdx);
  if (pivotIdx + 2 < size) {
    simultaneousSort(dist, idx, offset + pivotIdx + 1, size - pivotIdx - 1);
  }
}

function sortMSlice(M, n, vals, idx, dim1Min, dim1Max, dim2Val) {
  const len = dim1Max - dim1Min;
  for (let i = 0; i < len; i += 1) {
    vals[i] = M[(dim1Min + i) * n + dim2Val];
    idx[i] = dim1Min + i;
  }
  simultaneousSort(vals, idx, 0, len);
}

function identifySwaps(sortedZ, sortedD, clusterRanges, nPoints) {
  const nRows = sortedZ.length / 3;
  const M = new Float32Array(nPoints * nPoints);
  const swapStatus = new Int32Array(nPoints * nPoints * 2);
  const mustSwap = new Int32Array(nRows);
  const mVals = new Float32Array(nPoints);
  const mIdx = new Int32Array(nPoints);
  const kVals = new Float32Array(nPoints);
  const kIdx = new Int32Array(nPoints);
  const uClusters = [0, 0];
  const mClusters = [0, 0];
  const wClusters = [0, 0];
  const kClusters = [0, 0];

  for (let i = 0; i < nRows; i += 1) {
    const vL = sortedZ[i * 3];
    const vR = sortedZ[i * 3 + 1];
    const vLMin = clusterRanges[vL * 2];
    const vLMax = clusterRanges[vL * 2 + 1];
    const vRMin = clusterRanges[vR * 2];
    const vRMax = clusterRanges[vR * 2 + 1];

    let totalU;
    if (vL < nPoints) {
      totalU = 1;
      uClusters[0] = vL;
      mClusters[0] = vL;
    } else {
      totalU = 2;
      const row = (vL - nPoints) * 3;
      uClusters[0] = sortedZ[row];
      mClusters[0] = sortedZ[row + 1];
      uClusters[1] = sortedZ[row + 1];
      mClusters[1] = sortedZ[row];
    }
    let totalW;
    if (vR < nPoints) {
      totalW = 1;
      wClusters[0] = vR;
      kClusters[0] = vR;
    } else {
      totalW = 2;
      const row = (vR - nPoints) * 3;
      wClusters[0] = sortedZ[row + 1];
      wClusters[1] = sortedZ[row];
      kClusters[0] = sortedZ[row];
      kClusters[1] = sortedZ[row + 1];
    }

    for (let swapL = 0; swapL < totalU; swapL += 1) {
      for (let swapR = 0; swapR < totalW; swapR += 1) {
        const uMin = clusterRanges[uClusters[swapL] * 2];
        const uMax = clusterRanges[uClusters[swapL] * 2 + 1];
        const mMin = clusterRanges[mClusters[swapL] * 2];
        const mMax = clusterRanges[mClusters[swapL] * 2 + 1];
        const wMin = clusterRanges[wClusters[swapR] * 2];
        const wMax = clusterRanges[wClusters[swapR] * 2 + 1];
        const kMin = clusterRanges[kClusters[swapR] * 2];
        const kMax = clusterRanges[kClusters[swapR] * 2 + 1];
        const mLen = mMax - mMin;
        const kLen = kMax - kMin;

        let minKmDist = f32(1073741824);
        for (let m = mMin; m < mMax; m += 1) {
          for (let k = kMin; k < kMax; k += 1) {
            const d = sortedD[m * nPoints + k];
            if (d < minKmDist) minKmDist = f32(d);
          }
        }

        for (let u = uMin; u < uMax; u += 1) {
          sortMSlice(M, nPoints, mVals, mIdx, mMin, mMax, u);
          for (let w = wMin; w < wMax; w += 1) {
            sortMSlice(M, nPoints, kVals, kIdx, kMin, kMax, w);
            let curMinM = f32(1073741824);
            const wK0 = M[w * nPoints + kIdx[0]];
            for (let mi = 0; mi < mLen; mi += 1) {
              const m = mIdx[mi];
              const base = f32(M[u * nPoints + m] + wK0);
              if (f32(base + minKmDist) >= curMinM) break;
              for (let ki = 0; ki < kLen; ki += 1) {
                const k = kIdx[ki];
                const baseK = f32(M[u * nPoints + m] + M[w * nPoints + k]);
                if (f32(baseK + minKmDist) >= curMinM) break;
                const currentM = f32(baseK + sortedD[m * nPoints + k]);
                if (currentM < curMinM) curMinM = currentM;
              }
            }
            M[u * nPoints + w] = curMinM;
            M[w * nPoints + u] = curMinM;
            swapStatus[(u * nPoints + w) * 2] = swapL;
            swapStatus[(w * nPoints + u) * 2] = swapL;
            swapStatus[(u * nPoints + w) * 2 + 1] = swapR;
            swapStatus[(w * nPoints + u) * 2 + 1] = swapR;
          }
        }
      }
    }

    let curMinM = f32(1073741824);
    let bestU = 0;
    let bestW = 0;
    for (let u = vLMin; u < vLMax; u += 1) {
      for (let w = vRMin; w < vRMax; w += 1) {
        const val = M[u * nPoints + w];
        if (val < curMinM) {
          curMinM = val;
          bestU = u;
          bestW = w;
        }
      }
    }
    if (vL >= nPoints) {
      mustSwap[vL - nPoints] = swapStatus[(bestU * nPoints + bestW) * 2];
    }
    if (vR >= nPoints) {
      mustSwap[vR - nPoints] = swapStatus[(bestU * nPoints + bestW) * 2 + 1];
    }
  }
  return mustSwap;
}

/** SciPy `optimal_leaf_ordering(Z, condensed)`. */
export function optimalLeafOrdering(Z, condensed, n) {
  const rows = Z.length;
  const leaves = leavesList(Z, n);
  const origToSorted = new Int32Array(n);
  for (let i = 0; i < n; i += 1) origToSorted[leaves[i]] = i;

  const sortedZ = new Int32Array(rows * 3);
  for (let i = 0; i < rows; i += 1) {
    let vl = Z[i][0];
    let vr = Z[i][1];
    if (vl < n) vl = origToSorted[vl];
    if (vr < n) vr = origToSorted[vr];
    sortedZ[i * 3] = vl;
    sortedZ[i * 3 + 1] = vr;
    sortedZ[i * 3 + 2] = Z[i][3];
  }

  const full = squareform(condensed, n);
  const sortedD = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    const li = leaves[i];
    for (let j = 0; j < n; j += 1) sortedD[i * n + j] = full[li * n + leaves[j]];
  }

  const nClusters = 2 * n - 1;
  const ranges = new Int32Array(nClusters * 2);
  for (let i = 0; i < n; i += 1) {
    ranges[i * 2] = i;
    ranges[i * 2 + 1] = i + 1;
  }
  for (let i = 0; i < rows; i += 1) {
    const v = i + n;
    const vl = sortedZ[i * 3];
    const vr = sortedZ[i * 3 + 1];
    ranges[v * 2] = ranges[vl * 2];
    ranges[v * 2 + 1] = ranges[vr * 2 + 1];
  }

  const mustSwap = identifySwaps(sortedZ, sortedD, ranges, n);

  // is_descendant[i, j] = 1 when merge j is inside merge i (incl. itself).
  const isDesc = new Uint8Array(rows * rows);
  for (let i = 0; i < rows; i += 1) {
    isDesc[i * rows + i] = 1;
    const vl = sortedZ[i * 3];
    const vr = sortedZ[i * 3 + 1];
    if (vl >= n) {
      const d = vl - n;
      isDesc[i * rows + d] = 1;
      for (let j = 0; j < rows; j += 1) isDesc[i * rows + j] += isDesc[d * rows + j];
    }
    if (vr >= n) {
      const d = vr - n;
      isDesc[i * rows + d] = 1;
      for (let j = 0; j < rows; j += 1) isDesc[i * rows + j] += isDesc[d * rows + j];
    }
  }
  const finalSwap = new Int32Array(rows);
  for (let j = 0; j < rows; j += 1) {
    let sum = 0;
    for (let i = 0; i < rows; i += 1) {
      if (isDesc[i * rows + j] && mustSwap[i]) sum += mustSwap[i];
    }
    finalSwap[j] = sum % 2;
  }
  const out = [];
  for (let i = 0; i < rows; i += 1) {
    const [inL, inR, h, size] = Z[i];
    out.push(finalSwap[i] ? [inR, inL, h, size] : [inL, inR, h, size]);
  }
  return out;
}

// ------------------------------------------------------------------ cutting

/** SciPy fcluster(Z, t, criterion="distance") labels. */
export function fclusterDistance(Z, n, cutoff) {
  const maxDists = new Float64Array(n);
  for (let i = 0; i < n - 1; i += 1) {
    const [lc, rc, dist] = Z[i];
    let md = dist;
    if (lc >= n) {
      const v = maxDists[lc - n];
      if (v > md) md = v;
    }
    if (rc >= n) {
      const v = maxDists[rc - n];
      if (v > md) md = v;
    }
    maxDists[i] = md;
  }

  const T = new Int32Array(n);
  const total = 2 * n - 1;
  const visited = new Uint8Array(Math.floor(total / 8) + 1);
  const isVisited = (i) => (visited[i >> 3] & (1 << (i & 7))) !== 0;
  const setVisited = (i) => { visited[i >> 3] |= 1 << (i & 7); };
  const stack = new Int32Array(n);
  let k = 0;
  stack[0] = 2 * n - 2;
  let nCluster = 0;
  let clusterLeader = -1;
  while (k >= 0) {
    const root = stack[k] - n;
    const iLc = Z[root][0];
    const iRc = Z[root][1];
    if (clusterLeader === -1 && maxDists[root] <= cutoff) {
      clusterLeader = root;
      nCluster += 1;
    }
    if (iLc >= n && !isVisited(iLc)) {
      setVisited(iLc);
      k += 1;
      stack[k] = iLc;
      continue;
    }
    if (iRc >= n && !isVisited(iRc)) {
      setVisited(iRc);
      k += 1;
      stack[k] = iRc;
      continue;
    }
    if (iLc < n) {
      if (clusterLeader === -1) nCluster += 1;
      T[iLc] = nCluster;
    }
    if (iRc < n) {
      if (clusterLeader === -1) nCluster += 1;
      T[iRc] = nCluster;
    }
    if (clusterLeader === root) clusterLeader = -1;
    k -= 1;
  }
  return Array.from(T);
}

/** SciPy cophenet(Z, condensed)[0] (cophenetic correlation coefficient). */
export function copheneticCorrelation(Z, condensed, n) {
  const d = new Float64Array(condensed.length);
  const members = new Int32Array(n);
  const leftStart = new Int32Array(n);
  const total = 2 * n - 1;
  const visited = new Uint8Array(Math.floor(total / 8) + 1);
  const isVisited = (i) => (visited[i >> 3] & (1 << (i & 7))) !== 0;
  const setVisited = (i) => { visited[i >> 3] |= 1 << (i & 7); };
  const stack = new Int32Array(n);
  let k = 0;
  stack[0] = 2 * n - 2;
  leftStart[0] = 0;
  while (k >= 0) {
    const root = stack[k] - n;
    const iLc = Z[root][0];
    const iRc = Z[root][1];
    let nLc;
    if (iLc >= n) {
      nLc = Z[iLc - n][3];
      if (!isVisited(iLc)) {
        setVisited(iLc);
        k += 1;
        stack[k] = iLc;
        leftStart[k] = leftStart[k - 1];
        continue;
      }
    } else {
      nLc = 1;
      members[leftStart[k]] = iLc;
    }
    let nRc;
    if (iRc >= n) {
      nRc = Z[iRc - n][3];
      if (!isVisited(iRc)) {
        setVisited(iRc);
        k += 1;
        stack[k] = iRc;
        leftStart[k] = leftStart[k - 1] + nLc;
        continue;
      }
    } else {
      nRc = 1;
      members[leftStart[k] + nLc] = iRc;
    }
    const dist = Z[root][2];
    const rightStart = leftStart[k] + nLc;
    for (let i = leftStart[k]; i < rightStart; i += 1) {
      for (let j = rightStart; j < rightStart + nRc; j += 1) {
        d[condensedIndex(n, members[i], members[j])] = dist;
      }
    }
    k -= 1;
  }

  const m = condensed.length;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i += 1) {
    sumX += condensed[i];
    sumY += d[i];
  }
  const mx = sumX / m;
  const my = sumY / m;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < m; i += 1) {
    const dx = condensed[i] - mx;
    const dy = d[i] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0 || syy <= 0) return 0;
  return sxy / Math.sqrt(sxx * syy);
}

/** Full notebook pipeline: linkage + optimal leaf ordering. */
export function computeOrderedLinkage(condensed, n, method) {
  const raw = linkage(condensed, n, method);
  return optimalLeafOrdering(raw, condensed, n);
}
