/**
 * Unit tests for the pure branch-traversal logic (static/js/tree-logic.js).
 * Run with:  node tests/tree_logic.test.mjs
 *
 * Fixture tree (6 leaves, 5 merges):
 *
 *   6  = (0, 1)  h=0.10
 *   7  = (2, 3)  h=0.15
 *   8  = (6, 7)  h=0.25   <- whole cluster 1 below cutoff 0.30
 *   9  = (4, 5)  h=0.40   <- above cutoff: leaves 4 and 5 are separate clusters
 *   10 = (8, 9)  h=0.50   <- root, above cutoff
 *
 * At cutoff 0.30: leafCluster = [1, 1, 1, 1, 2, 3]
 *   cluster 1 = {0,1,2,3}; cluster 2 = {4} (singleton); cluster 3 = {5} (singleton)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  armKey,
  axisStep,
  barKey,
  buildClusterIndex,
  buildTree,
  clusterRowRange,
  computeXMax,
  hoverLeaf,
  hoverMerge,
  segmentKeys,
} from '../static/js/tree-logic.js';

const linkage = {
  n: 6,
  root: 10,
  method: 'average',
  max_height: 0.5,
  leaf_order: [0, 1, 2, 3, 4, 5],
  merges: [
    { id: 6, left: 0, right: 1, height: 0.10, size: 2 },
    { id: 7, left: 2, right: 3, height: 0.15, size: 2 },
    { id: 8, left: 6, right: 7, height: 0.25, size: 4 },
    { id: 9, left: 4, right: 5, height: 0.40, size: 2 },
    { id: 10, left: 8, right: 9, height: 0.50, size: 6 },
  ],
};
const leafCluster = [1, 1, 1, 1, 2, 3];
const tree = buildTree(linkage);
const index = buildClusterIndex(tree, leafCluster);

const keysOfNodes = (...nodes) => new Set(nodes.flatMap((n) => segmentKeys(tree, n)));
const sorted = (set) => Array.from(set).sort();

test('buildTree builds parent/child links, sizes, rows and leaf order', () => {
  assert.equal(tree.root, 10);
  assert.equal(tree.total, 11);
  assert.deepEqual(sorted(tree.leavesUnder(10)).map(Number), [0, 1, 2, 3, 4, 5]);
  assert.equal(tree.leavesUnder(8).length, 4);
  // Pre-order: each subtree lists its own merge id before its descendants.
  assert.deepEqual(tree.mergesUnder(10).map((n) => Number(n)), [10, 8, 6, 7, 9]);
  assert.deepEqual(tree.mergesUnder(10).slice().sort((a, b) => a - b), [6, 7, 8, 9, 10]);
  assert.deepEqual(tree.mergesUnder(8).map((n) => Number(n)), [8, 6, 7]);
  assert.equal(tree.parent[0], 6);
  assert.equal(tree.parent[8], 10);
  assert.equal(tree.parent[10], -1);
  assert.equal(tree.height[8], 0.25);
  assert.equal(tree.size[10], 6);
  // Row centres: node 6 sits between leaves 0 and 1, node 8 between nodes 6 and 7.
  assert.equal(tree.row[0], 0);
  assert.equal(tree.row[1], 1);
  assert.equal(tree.row[6], 0.5);
  assert.equal(tree.row[7], 2.5);
  assert.equal(tree.row[8], 1.5);
  assert.equal(tree.row[9], 4.5);
  assert.equal(tree.row[10], 3);
});

test('buildClusterIndex marks only nodes fully inside one cutoff cluster', () => {
  // Leaves
  assert.equal(index.uniform[0], 1);
  assert.equal(index.uniform[4], 2);
  assert.equal(index.uniform[5], 3);
  // Below-cutoff merges
  assert.equal(index.uniform[6], 1);
  assert.equal(index.uniform[7], 1);
  assert.equal(index.uniform[8], 1);
  // Above-cutoff merges
  assert.equal(index.uniform[9], 0);
  assert.equal(index.uniform[10], 0);

  assert.equal(index.clusters.get(1).leaves.size, 4);
  assert.deepEqual(sorted(index.clusters.get(1).nodes).map(Number), [6, 7, 8]);
  assert.deepEqual(sorted(index.clusters.get(2).leaves).map(Number), [4]);
  assert.deepEqual(sorted(index.clusters.get(3).leaves).map(Number), [5]);
  assert.equal(index.clusters.get(2).nodes.size, 0);
});

test('hoverLeaf traces the whole cluster and only the ancestor spine as context', () => {
  const roles = hoverLeaf(tree, 0, index);
  assert.equal(roles.clusterId, 1);
  assert.equal(roles.clusterRoot, 8);
  assert.deepEqual(sorted(roles.activeLeaves).map(Number), [0, 1, 2, 3]);

  // All segments of the in-cutoff merges 6, 7, 8 glow as primary.
  assert.deepEqual(sorted(roles.primarySegments), sorted(keysOfNodes(6, 7, 8)));
  assert.equal(roles.primarySegments.size, 9);

  // Ancestor path from node 8 to root 10: bar(10) + arm(10 -> 8).
  assert.deepEqual(sorted(roles.contextSegments), sorted(new Set([barKey(10), armKey(10, 8)])));
  // Sibling subtree 9 (leaves 4, 5) is NOT part of the hover context.
  for (const key of segmentKeys(tree, 9)) {
    assert.equal(roles.primarySegments.has(key), false);
    assert.equal(roles.contextSegments.has(key), false);
  }
  // Primary and context are disjoint.
  for (const key of roles.primarySegments) assert.equal(roles.contextSegments.has(key), false);
});

test('hoverLeaf on another member of the cluster gives the same cluster glow', () => {
  const a = hoverLeaf(tree, 2, index);
  const b = hoverLeaf(tree, 1, index);
  assert.deepEqual(sorted(a.activeLeaves), sorted(b.activeLeaves));
  assert.deepEqual(sorted(a.primarySegments), sorted(b.primarySegments));
  assert.deepEqual(sorted(a.contextSegments), sorted(b.contextSegments));
  assert.equal(a.clusterRoot, 8);
});

test('hoverLeaf on a singleton has no primary branch and only ancestor context', () => {
  const roles = hoverLeaf(tree, 4, index);
  assert.equal(roles.clusterId, 2);
  assert.equal(roles.clusterRoot, null);
  assert.equal(roles.primarySegments.size, 0);
  assert.deepEqual(sorted(roles.activeLeaves).map(Number), [4]);
  // Path 4 -> 9 -> 10: arms 9->4, 10->9 and bars 9, 10.
  assert.deepEqual(
    sorted(roles.contextSegments),
    sorted(new Set([barKey(9), armKey(9, 4), barKey(10), armKey(10, 9)])),
  );
  assert.equal(roles.contextSegments.size, 4);
  // Nothing from the other subtree (8, 6, 7) lights up.
  for (const key of keysOfNodes(8, 6, 7)) {
    assert.equal(roles.contextSegments.has(key), false);
  }
});

test('hoverMerge below the cutoff highlights one cluster subtree', () => {
  const small = hoverMerge(tree, 6, index);
  assert.equal(small.uniformCluster, 1);
  assert.equal(small.height, 0.10);
  assert.equal(small.descendantsCount, 2);
  assert.deepEqual(sorted(small.activeLeaves).map(Number), [0, 1]);
  assert.deepEqual(sorted(small.primarySegments), sorted(keysOfNodes(6)));
  assert.equal(small.contextSegments.size, 0);
  assert.deepEqual(
    small.clustersIn.map((c) => ({ id: c.clusterId, count: c.count, leaves: c.leafIndices })),
    [{ id: 1, count: 2, leaves: [0, 1] }],
  );

  const cluster = hoverMerge(tree, 8, index);
  assert.equal(cluster.uniformCluster, 1);
  assert.equal(cluster.descendantsCount, 4);
  assert.deepEqual(sorted(cluster.primarySegments), sorted(keysOfNodes(8, 6, 7)));
  assert.equal(cluster.primarySegments.size, 9);
  assert.equal(cluster.contextSegments.size, 0);
  assert.deepEqual(sorted(cluster.activeLeaves).map(Number), [0, 1, 2, 3]);
  assert.equal(cluster.clustersIn.length, 1);
  assert.equal(cluster.clustersIn[0].clusterId, 1);
});

test('hoverMerge above the cutoff never presents a merged subtree as one cluster', () => {
  // Node 9 merges leaves 4 and 5 at h=0.40, above cutoff 0.30.
  const mixed = hoverMerge(tree, 9, index);
  assert.equal(mixed.uniformCluster, null);
  assert.equal(mixed.height, 0.40);
  assert.equal(mixed.descendantsCount, 2);
  assert.deepEqual(sorted(mixed.activeLeaves).map(Number), [4, 5]);
  // The hovered merge itself is context (amber), not primary.
  assert.deepEqual(sorted(mixed.contextSegments), sorted(keysOfNodes(9)));
  assert.equal(mixed.primarySegments.size, 0);
  assert.deepEqual(
    mixed.clustersIn.map((c) => ({ id: c.clusterId, count: c.count, leaves: c.leafIndices })),
    [{ id: 2, count: 1, leaves: [4] }, { id: 3, count: 1, leaves: [5] }],
  );

  // Root (above cutoff): three separate clusters, sub-clusters stay primary,
  // above-cutoff links (9 and 10) are context only.
  const root = hoverMerge(tree, 10, index);
  assert.equal(root.uniformCluster, null);
  assert.equal(root.height, 0.50);
  assert.equal(root.descendantsCount, 6);
  assert.equal(root.clustersIn.length, 3);
  assert.deepEqual(
    root.clustersIn.map((c) => [c.clusterId, c.count]),
    [[1, 4], [2, 1], [3, 1]],
  );
  assert.deepEqual(sorted(root.primarySegments), sorted(keysOfNodes(6, 7, 8)));
  assert.deepEqual(sorted(root.contextSegments), sorted(new Set([...segmentKeys(tree, 9), ...segmentKeys(tree, 10)])));
  // The root bar must be context, never primary.
  assert.equal(root.primarySegments.has(barKey(10)), false);
  assert.equal(root.contextSegments.has(barKey(10)), true);
  // Every descendant segment is highlighted exactly once.
  assert.equal(root.primarySegments.size + root.contextSegments.size, 15);
});

test('all merge-hover results are internally consistent for every merge node', () => {
  for (const m of tree.merges) {
    const roles = hoverMerge(tree, m.id, index);
    const leaves = tree.leavesUnder(m.id);
    const expectedPrimary = new Set();
    const expectedContext = new Set();
    for (const v of tree.mergesUnder(m.id)) {
      for (const key of segmentKeys(tree, v)) {
        if (index.uniform[v] > 0) expectedPrimary.add(key);
        else expectedContext.add(key);
      }
    }
    assert.deepEqual(sorted(roles.primarySegments), sorted(expectedPrimary), `primary ${m.id}`);
    assert.deepEqual(sorted(roles.contextSegments), sorted(expectedContext), `context ${m.id}`);
    assert.deepEqual(sorted(roles.activeLeaves).map(Number), sorted(leaves).map(Number), `leaves ${m.id}`);
    assert.equal(roles.descendantsCount, leaves.length);
    for (const key of roles.primarySegments) assert.equal(roles.contextSegments.has(key), false);
    const countFromClusters = roles.clustersIn.reduce((sum, c) => sum + c.count, 0);
    assert.equal(countFromClusters, leaves.length, `cluster counts ${m.id}`);
    if (index.uniform[m.id] > 0) {
      assert.equal(roles.uniformCluster, index.uniform[m.id]);
      assert.equal(roles.clustersIn.length, 1);
    } else {
      assert.equal(roles.uniformCluster, null);
      assert.ok(roles.clustersIn.length >= 2);
    }
  }
});

test('clusterRowRange returns contiguous display rows for each flat cluster', () => {
  assert.deepEqual(clusterRowRange(tree, leafCluster, 1), { minRow: 0, maxRow: 3, count: 4 });
  assert.deepEqual(clusterRowRange(tree, leafCluster, 2), { minRow: 4, maxRow: 4, count: 1 });
  assert.deepEqual(clusterRowRange(tree, leafCluster, 3), { minRow: 5, maxRow: 5, count: 1 });
  assert.equal(clusterRowRange(tree, leafCluster, 99), null);
});

test('x-axis scaling matches the source notebook formula', () => {
  // max(0.369, 0.30, 0.50) * 1.04 = 0.52 -> ceil(10.4)/20 = 0.55
  assert.equal(computeXMax(0.369, 0.30, 0.50), 0.55);
  // max(0.589, 0.30, 0.50) * 1.04 = 0.6126 -> ceil(12.25)/20 = 0.65
  assert.equal(computeXMax(0.5893536, 0.30, 0.50), 0.65);
  // Ward max height pushes above 1.0: no 0.05 rounding, 4 decimals.
  assert.equal(computeXMax(0.9999, 0.30, 0.50), 1.0399);
  // Above-slider manual cutoff extends the axis.
  assert.equal(computeXMax(0.369, 0.55, 0.55), 0.6);
  assert.equal(axisStep(0.65), 0.1);
  assert.equal(axisStep(0.55), 0.1);
  assert.equal(axisStep(1.0399), 0.1);
  assert.equal(axisStep(2.5), 0.25);
});
