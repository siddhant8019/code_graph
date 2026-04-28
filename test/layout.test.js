const { test, describe } = require('node:test');
const assert = require('node:assert');

const { computeLayout } = require('../src/scanner/layout.js');

describe('layout', () => {
  test('assigns 3D positions to nodes', () => {
    const files = [
      { relativePath: 'src/app.ts', directory: 'src', extension: '.ts', lines: 100, size: 500 },
      { relativePath: 'src/utils.ts', directory: 'src', extension: '.ts', lines: 50, size: 200 },
      { relativePath: 'lib/helper.js', directory: 'lib', extension: '.js', lines: 30, size: 100 },
    ];
    const edges = [{ from: 'src/app.ts', to: 'src/utils.ts' }];
    const graph = computeLayout(files, edges);

    assert.strictEqual(graph.nodes.length, 3);
    assert.ok(graph.nodes[0].x !== undefined);
    assert.ok(graph.nodes[0].y !== undefined);
    assert.ok(graph.nodes[0].z !== undefined);
  });

  test('computes clusters from directories', () => {
    const files = [
      { relativePath: 'src/a.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'src/b.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'lib/c.js', directory: 'lib', extension: '.js', lines: 10, size: 50 },
    ];
    const edges = [];
    const graph = computeLayout(files, edges);

    assert.strictEqual(graph.clusters.length, 2);
    assert.ok(graph.clusters.find(c => c.name === 'src'));
    assert.ok(graph.clusters.find(c => c.name === 'lib'));
  });

  test('calculates node importance from dependents', () => {
    const files = [
      { relativePath: 'utils.ts', directory: '.', extension: '.ts', lines: 100, size: 500 },
      { relativePath: 'a.ts', directory: '.', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'b.ts', directory: '.', extension: '.ts', lines: 10, size: 50 },
    ];
    const edges = [
      { from: 'a.ts', to: 'utils.ts' },
      { from: 'b.ts', to: 'utils.ts' },
    ];
    const graph = computeLayout(files, edges);
    const utilsNode = graph.nodes.find(n => n.id === 'utils.ts');
    assert.strictEqual(utilsNode.dependents, 2);
  });

  test('same-directory files cluster closer than cross-directory files', () => {
    const files = [
      { relativePath: 'src/a.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'src/b.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'lib/c.js', directory: 'lib', extension: '.js', lines: 10, size: 50 },
    ];
    const edges = [];
    const graph = computeLayout(files, edges);

    const srcA = graph.nodes.find(n => n.id === 'src/a.ts');
    const srcB = graph.nodes.find(n => n.id === 'src/b.ts');
    const libC = graph.nodes.find(n => n.id === 'lib/c.js');

    function dist(a, b) {
      return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
    }

    const sameDirDist = dist(srcA, srcB);
    const crossDirDist = dist(srcA, libC);

    // Files in the same directory should be closer together than files in different directories
    assert.ok(sameDirDist < crossDirDist,
      `same-dir distance (${sameDirDist.toFixed(2)}) should be less than cross-dir distance (${crossDirDist.toFixed(2)})`);
  });

  test('positions are normalized within target radius', () => {
    const files = [
      { relativePath: 'src/a.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'src/b.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'lib/c.js', directory: 'lib', extension: '.js', lines: 10, size: 50 },
      { relativePath: 'test/d.js', directory: 'test', extension: '.js', lines: 10, size: 50 },
    ];
    const edges = [];
    const graph = computeLayout(files, edges);

    for (const node of graph.nodes) {
      const dist = Math.sqrt(node.x ** 2 + node.y ** 2 + node.z ** 2);
      assert.ok(dist <= 50.01, `node ${node.id} at distance ${dist.toFixed(2)} exceeds target radius 50`);
    }
  });

  test('works with zero edges (non-JS codebases)', () => {
    const files = [
      { relativePath: 'Sources/App/main.swift', directory: 'Sources/App', extension: '.swift', lines: 50, size: 200 },
      { relativePath: 'Sources/App/Router.swift', directory: 'Sources/App', extension: '.swift', lines: 80, size: 400 },
      { relativePath: 'Sources/Models/User.swift', directory: 'Sources/Models', extension: '.swift', lines: 30, size: 100 },
      { relativePath: 'Sources/Models/Post.swift', directory: 'Sources/Models', extension: '.swift', lines: 25, size: 90 },
      { relativePath: 'Tests/AppTests.swift', directory: 'Tests', extension: '.swift', lines: 40, size: 150 },
    ];
    const edges = [];
    const graph = computeLayout(files, edges);

    assert.strictEqual(graph.nodes.length, 5);
    // All nodes should have valid positions (not NaN)
    for (const node of graph.nodes) {
      assert.ok(!isNaN(node.x), `node ${node.id} has NaN x`);
      assert.ok(!isNaN(node.y), `node ${node.id} has NaN y`);
      assert.ok(!isNaN(node.z), `node ${node.id} has NaN z`);
    }

    // Files in the same subdirectory should cluster
    const appMain = graph.nodes.find(n => n.id === 'Sources/App/main.swift');
    const appRouter = graph.nodes.find(n => n.id === 'Sources/App/Router.swift');
    const modelsUser = graph.nodes.find(n => n.id === 'Sources/Models/User.swift');

    function dist(a, b) {
      return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2);
    }

    assert.ok(dist(appMain, appRouter) < dist(appMain, modelsUser),
      'same-subdirectory files should cluster closer than cross-subdirectory files');
  });

  test('deterministic output for same input', () => {
    const files = [
      { relativePath: 'src/a.ts', directory: 'src', extension: '.ts', lines: 10, size: 50 },
      { relativePath: 'lib/b.js', directory: 'lib', extension: '.js', lines: 10, size: 50 },
    ];
    const edges = [];

    const graph1 = computeLayout(files, edges);
    const graph2 = computeLayout(files, edges);

    // Positions should be identical for the same input
    for (let i = 0; i < graph1.nodes.length; i++) {
      assert.strictEqual(graph1.nodes[i].x, graph2.nodes[i].x);
      assert.strictEqual(graph1.nodes[i].y, graph2.nodes[i].y);
      assert.strictEqual(graph1.nodes[i].z, graph2.nodes[i].z);
    }
  });

  test('handles root-level files', () => {
    const files = [
      { relativePath: 'package.json', directory: '.', extension: '.json', lines: 20, size: 100 },
      { relativePath: 'README.md', directory: '.', extension: '.md', lines: 50, size: 200 },
      { relativePath: 'src/app.ts', directory: 'src', extension: '.ts', lines: 100, size: 500 },
    ];
    const edges = [];
    const graph = computeLayout(files, edges);

    assert.strictEqual(graph.nodes.length, 3);
    for (const node of graph.nodes) {
      assert.ok(!isNaN(node.x));
      assert.ok(!isNaN(node.y));
      assert.ok(!isNaN(node.z));
    }
  });
});
