/**
 * Pure dendrogram tree logic (no DOM).  Imported by the browser app and by the
 * Node test in tests/tree_logic.test.mjs.
 *
 * Conventions (same as SciPy linkage matrix Z):
 *   - leaves: ids 0 .. n-1  (row i in the original Gower CSV)
 *   - merge i (0-based row of Z): id = n + i
 *   - root: id = 2n - 2
 *   - parent / child links and heights come from the linkage matrix
 *
 * Segment keys identify individual SVG segments:
 *   bar of merge node v connecting children           -> `${v}|bar`
 *   horizontal arm of merge node v towards child c   -> `${v}|arm|${c}`
 */

export function barKey(nodeId) {
  return `${nodeId}|bar`;
}

export function armKey(nodeId, childId) {
  return `${nodeId}|arm|${childId}`;
}

export function segmentKeys(tree, nodeId) {
  if (tree.isLeaf[nodeId]) return [];
  const a = tree.left[nodeId];
  const b = tree.right[nodeId];
  return [barKey(nodeId), armKey(nodeId, a), armKey(nodeId, b)];
}

/** Horizontal axis maximum, matching the source dendrogram scaling. */
export function computeXMax(maxHeight, cutoff = 0, sliderMax = 0.5) {
  const x = Math.max(Number(maxHeight) || 0, Number(cutoff) || 0, Number(sliderMax) || 0) * 1.04;
  if (x <= 1) return Math.ceil(x * 20 - 1e-9) / 20;
  return Math.round(x * 10000) / 10000;
}

export function axisStep(xMax) {
  return xMax <= 1.01 ? 0.1 : Math.round((xMax / 10) * 100) / 100;
}

/**
 * Build a traversal-friendly tree from the backend linkage payload.
 */
export function buildTree(linkage) {
  const n = linkage.n;
  const total = 2 * n - 1;
  const parent = new Int32Array(total).fill(-1);
  const left = new Int32Array(total).fill(-1);
  const right = new Int32Array(total).fill(-1);
  const height = new Float64Array(total);
  const size = new Int32Array(total).fill(1);
  const isLeaf = new Uint8Array(total);
  for (let i = 0; i < n; i += 1) isLeaf[i] = 1;

  for (const m of linkage.merges) {
    const id = m.id;
    left[id] = m.left;
    right[id] = m.right;
    height[id] = m.height;
    size[id] = m.size;
    parent[m.left] = id;
    parent[m.right] = id;
  }

  const leafOrder = linkage.leaf_order.slice();
  const rowOfLeaf = new Int32Array(n);
  leafOrder.forEach((leaf, row) => { rowOfLeaf[leaf] = row; });

  // Dendrogram vertical placement: leaves at integer row centres; a merge node
  // sits halfway between its two children (same as the matplotlib drawing).
  const row = new Float64Array(total);
  for (let i = 0; i < n; i += 1) row[i] = rowOfLeaf[i];
  for (const m of linkage.merges) {
    row[m.id] = (row[m.left] + row[m.right]) / 2;
  }

  const descCache = new Array(total);
  function leavesUnder(id) {
    if (isLeaf[id]) return [id];
    if (descCache[id]) return descCache[id];
    const out = leavesUnder(left[id]).concat(leavesUnder(right[id]));
    descCache[id] = out;
    return out;
  }

  const mergeCache = new Array(total);
  function mergesUnder(id) {
    if (isLeaf[id]) return [];
    if (mergeCache[id]) return mergeCache[id];
    const out = [id];
    const a = left[id];
    const b = right[id];
    if (!isLeaf[a]) out.push(...mergesUnder(a));
    if (!isLeaf[b]) out.push(...mergesUnder(b));
    mergeCache[id] = out;
    return out;
  }

  return {
    n,
    total,
    root: total - 1,
    parent,
    left,
    right,
    height,
    size,
    isLeaf,
    leafOrder,
    rowOfLeaf,
    row,
    merges: linkage.merges,
    leavesUnder,
    mergesUnder,
  };
}

/**
 * Uniform-cluster cache for the active cutoff.
 *
 * `uniform[id]` is the cluster id when every leaf below node `id` belongs to
 * the same flat cluster at the active cutoff; 0 means the node lies above the
 * cutoff (its leaves span two or more clusters).  Cluster ids from
 * scipy.fcluster start at 1, so 0 is a safe sentinel.
 */
export function buildClusterIndex(tree, leafCluster) {
  const uniform = new Int32Array(tree.total);
  const clusters = new Map();

  for (let leaf = 0; leaf < tree.n; leaf += 1) {
    const cid = Number(leafCluster[leaf]) | 0;
    uniform[leaf] = cid;
    let entry = clusters.get(cid);
    if (!entry) {
      entry = { leaves: new Set(), nodes: new Set() };
      clusters.set(cid, entry);
    }
    entry.leaves.add(leaf);
  }

  for (const m of tree.merges) {
    const id = m.id;
    const ua = uniform[tree.left[id]];
    const ub = uniform[tree.right[id]];
    const u = ua !== 0 && ua === ub ? ua : 0;
    uniform[id] = u;
    if (u !== 0) {
      const entry = clusters.get(u);
      if (entry) entry.nodes.add(id);
    }
  }

  return { uniform, clusters };
}

/**
 * Hover on a compound (leaf).
 *   - primary: every merge segment inside the leaf's cluster at the active cutoff
 *   - context: ancestor chain from the cluster root up to the global root
 *              (above-cutoff links, shown as "full hierarchy")
 *   - activeLeaves: all compounds in the same cluster
 */
export function hoverLeaf(tree, leafId, clusterIndexData) {
  const { uniform, clusters } = clusterIndexData;
  const clusterId = uniform[leafId];
  const cluster = clusters.get(clusterId);
  const primarySegments = new Set();
  const contextSegments = new Set();
  const activeLeaves = new Set(cluster ? cluster.leaves : [leafId]);

  let clusterRoot = leafId;
  if (cluster && cluster.nodes.size > 0) {
    for (const node of cluster.nodes) {
      for (const key of segmentKeys(tree, node)) primarySegments.add(key);
    }
    for (const node of cluster.nodes) {
      const p = tree.parent[node];
      if (p === -1 || !cluster.nodes.has(p)) {
        clusterRoot = node;
        break;
      }
    }
  }

  // Ancestor path to the global root: only the spine, never sibling subtrees.
  let cur = clusterRoot;
  while (tree.parent[cur] !== -1) {
    const p = tree.parent[cur];
    contextSegments.add(barKey(p));
    contextSegments.add(armKey(p, cur));
    cur = p;
  }

  return {
    kind: 'leaf',
    targetId: leafId,
    clusterId,
    clusterRoot: cluster && cluster.nodes.size > 0 ? clusterRoot : null,
    primarySegments,
    contextSegments,
    activeLeaves,
  };
}

/**
 * Hover on a branch segment (merge node).
 *   - activeLeaves: every descendant leaf of the merge node
 *   - in-cutoff links (descendant merge nodes that sit at/below the cutoff)
 *     are `primary`, coloured by their cluster
 *   - above-cutoff links inside the subtree are `context` (amber, dashed)
 * If the hovered merge is above the cutoff, its subtree spans several clusters;
 * the hovered merge itself is then a context link, never shown as one cluster.
 */
export function hoverMerge(tree, nodeId, clusterIndexData) {
  const { uniform } = clusterIndexData;
  const leaves = tree.leavesUnder(nodeId);
  const activeLeaves = new Set(leaves);
  const primarySegments = new Set();
  const contextSegments = new Set();
  const clusterCounts = new Map();

  for (const leaf of leaves) {
    const cid = uniform[leaf];
    let entry = clusterCounts.get(cid);
    if (!entry) {
      entry = { clusterId: cid, count: 0, leafIndices: [] };
      clusterCounts.set(cid, entry);
    }
    entry.count += 1;
    entry.leafIndices.push(leaf);
  }

  const nodes = tree.mergesUnder(nodeId);
  for (const v of nodes) {
    const isPrimary = uniform[v] > 0;
    for (const key of segmentKeys(tree, v)) {
      if (isPrimary) primarySegments.add(key);
      else contextSegments.add(key);
    }
  }

  const clustersIn = Array.from(clusterCounts.values()).sort(
    (a, b) => a.clusterId - b.clusterId
  );

  return {
    kind: 'merge',
    targetId: nodeId,
    height: tree.height[nodeId],
    descendantsCount: leaves.length,
    uniformCluster: uniform[nodeId] > 0 ? uniform[nodeId] : null,
    clustersIn,
    primarySegments,
    contextSegments,
    activeLeaves,
  };
}

/**
 * Display rows occupied by a flat cluster.  Leaves of a subtree are contiguous
 * in the optimal leaf order, so min/max rows describe the whole cluster band.
 */
export function clusterRowRange(tree, leafCluster, clusterId) {
  let minRow = Infinity;
  let maxRow = -Infinity;
  for (let leaf = 0; leaf < tree.n; leaf += 1) {
    if (leafCluster[leaf] === clusterId) {
      const r = tree.rowOfLeaf[leaf];
      if (r < minRow) minRow = r;
      if (r > maxRow) maxRow = r;
    }
  }
  if (minRow === Infinity) return null;
  return { minRow, maxRow, count: maxRow - minRow + 1 };
}
