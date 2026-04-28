const { forceSimulation, forceLink, forceManyBody, forceX, forceY, forceZ } = require('d3-force-3d');

const TYPE_COLORS = {
  '.js': '#4ca8e8', '.jsx': '#4ca8e8', '.ts': '#4ca8e8', '.tsx': '#4ca8e8',
  '.mjs': '#4ca8e8', '.cjs': '#4ca8e8',
  '.py': '#4ce8a8',
  '.go': '#00ADD8', '.rs': '#DEA584',
  '.json': '#e8a84c', '.yaml': '#e8a84c', '.yml': '#e8a84c', '.toml': '#e8a84c',
  '.css': '#a84ce8', '.scss': '#a84ce8', '.less': '#a84ce8',
  '.md': '#e8e8e8', '.txt': '#e8e8e8',
  '.html': '#e86c4c', '.vue': '#42b883', '.svelte': '#ff3e00',
};

const ENTRY_FILES = new Set([
  'index', 'main', 'app', 'server', 'mod', 'lib', '__init__',
]);

const GOLDEN_ANGLE = 2.399963229728653; // ~137.508 degrees in radians

/**
 * Build a directory tree from file paths.
 * Returns { root, dirMap } where dirMap maps directory path -> tree node.
 */
function buildDirectoryTree(files) {
  const dirMap = {};

  // Ensure root exists
  dirMap['.'] = { name: '.', path: '.', children: [], files: [], depth: 0, totalFiles: 0 };

  for (const f of files) {
    const dir = f.directory || '.';
    const parts = dir === '.' ? [] : dir.split('/');

    // Ensure every ancestor directory exists
    for (let i = 0; i <= parts.length; i++) {
      const path = i === 0 ? '.' : parts.slice(0, i).join('/');
      if (!dirMap[path]) {
        dirMap[path] = {
          name: parts[i - 1] || '.',
          path,
          children: [],
          files: [],
          depth: i,
          totalFiles: 0,
        };
        // Add as child of parent
        const parentPath = i <= 1 ? '.' : parts.slice(0, i - 1).join('/');
        if (dirMap[parentPath]) {
          dirMap[parentPath].children.push(dirMap[path]);
        }
      }
    }

    // Add file to its directory
    const dirNode = dirMap[dir] || dirMap['.'];
    dirNode.files.push(f.relativePath);
  }

  // Compute totalFiles (own files + all descendant files) bottom-up
  function computeTotalFiles(node) {
    node.totalFiles = node.files.length;
    for (const child of node.children) {
      computeTotalFiles(child);
      node.totalFiles += child.totalFiles;
    }
  }
  computeTotalFiles(dirMap['.']);

  return { root: dirMap['.'], dirMap };
}

/**
 * Assign 3D positions to each directory node using hierarchical radial layout.
 * Each directory gets a position; files will scatter around their directory center.
 */
function assignDirectoryPositions(root) {
  const positions = {}; // dirPath -> { x, y, z }

  // Root at center
  positions[root.path] = { x: 0, y: 0, z: 0 };

  function layoutChildren(parent, parentPos, radius, startAngle, angleSpan, elevationBase) {
    const children = parent.children.filter(c => c.totalFiles > 0);
    if (children.length === 0) return;

    const totalFiles = children.reduce((sum, c) => sum + c.totalFiles, 0);

    let currentAngle = startAngle;

    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      // Each child gets a sector proportional to its file count
      const proportion = child.totalFiles / totalFiles;
      const childAngle = currentAngle + (proportion * angleSpan) / 2;

      // Add golden-angle-based offset for aesthetic spiral distribution
      const spiralOffset = i * GOLDEN_ANGLE * 0.1;

      // Slight elevation variation based on index for 3D spread
      const elevation = elevationBase + (i % 3 - 1) * (radius * 0.15);

      const x = parentPos.x + radius * Math.cos(childAngle + spiralOffset);
      const y = parentPos.y + elevation;
      const z = parentPos.z + radius * Math.sin(childAngle + spiralOffset);

      positions[child.path] = { x, y, z };

      // Recurse into subdirectories with smaller radius and narrower angle span
      const subRadius = radius * 0.5;
      const subAngleSpan = proportion * angleSpan;
      layoutChildren(child, positions[child.path], subRadius, childAngle - subAngleSpan / 2, subAngleSpan, 0);

      currentAngle += proportion * angleSpan;
    }
  }

  // Top-level directories arranged in a full circle at radius 25
  layoutChildren(root, positions[root.path], 25, 0, Math.PI * 2, 0);

  return positions;
}

/**
 * Seed-based pseudo-random number generator for deterministic layouts.
 */
function seededRandom(seed) {
  let s = seed;
  return function () {
    s = (s * 16807 + 0) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function computeLayout(files, edges) {
  const dependentCount = {};
  for (const edge of edges) {
    dependentCount[edge.to] = (dependentCount[edge.to] || 0) + 1;
  }

  const nodes = files.map(f => {
    const baseName = f.relativePath.split('/').pop().replace(/\.[^.]+$/, '');
    const isEntry = ENTRY_FILES.has(baseName);
    return {
      id: f.relativePath,
      directory: f.directory,
      extension: f.extension,
      lines: f.lines,
      size: f.size,
      color: TYPE_COLORS[f.extension] || '#888888',
      isEntry,
      dependents: dependentCount[f.relativePath] || 0,
      importance: (dependentCount[f.relativePath] || 0) + (isEntry ? 3 : 0),
      x: 0, y: 0, z: 0,
    };
  });

  // Step 1: Build directory tree
  const { root, dirMap } = buildDirectoryTree(files);

  // Step 2: Assign directory positions
  const dirPositions = assignDirectoryPositions(root);

  // Step 3: Position files around their directory centers
  const rand = seededRandom(42);
  const nodeIndex = {};

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    nodeIndex[node.id] = i;

    const dir = node.directory || '.';
    const center = dirPositions[dir] || { x: 0, y: 0, z: 0 };
    const dirNode = dirMap[dir] || dirMap['.'];
    const fileCount = dirNode.files.length;

    // Scatter radius: bigger directories get wider scatter, but sublinear
    const scatterRadius = Math.sqrt(fileCount) * 1.5;

    // Random point in a sphere using spherical coordinates
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const r = scatterRadius * Math.cbrt(rand()); // cube root for uniform volume distribution

    node.x = center.x + r * Math.sin(phi) * Math.cos(theta);
    node.y = center.y + r * Math.sin(phi) * Math.sin(theta);
    node.z = center.z + r * Math.cos(phi);
  }

  // Step 4: Force refinement if there are import edges
  const links = edges
    .filter(e => nodeIndex[e.from] !== undefined && nodeIndex[e.to] !== undefined)
    .map(e => ({ source: nodeIndex[e.from], target: nodeIndex[e.to] }));

  if (links.length > 0) {
    // Store anchor positions (directory-based positions)
    const anchors = nodes.map(n => ({ x: n.x, y: n.y, z: n.z }));

    const sim = forceSimulation(nodes, 3)
      .force('link', forceLink(links).distance(8).strength(0.15))
      .force('charge', forceManyBody().strength(-2))
      // Anchor forces: pull each node back toward its directory position
      .force('anchorX', forceX().x((_, i) => anchors[i].x).strength(0.8))
      .force('anchorY', forceY().y((_, i) => anchors[i].y).strength(0.8))
      .force('anchorZ', forceZ().z((_, i) => anchors[i].z).strength(0.8));

    // Short pass — just enough to let imports pull connected files closer
    for (let i = 0; i < 50; i++) sim.tick();
    sim.stop();
  }

  // Step 5: Normalize positions to fit within target radius
  let maxDist = 0;
  for (const node of nodes) {
    const dist = Math.sqrt(node.x * node.x + node.y * node.y + node.z * node.z);
    if (dist > maxDist) maxDist = dist;
  }
  const TARGET_RADIUS = 50;
  const scale = maxDist > 0 ? TARGET_RADIUS / maxDist : 1;
  for (const node of nodes) {
    node.x *= scale;
    node.y *= scale;
    node.z *= scale;
  }

  // Step 6: Compute clusters with proper centers
  const clusterMap = {};
  for (const node of nodes) {
    const dir = node.directory;
    if (!clusterMap[dir]) {
      clusterMap[dir] = { name: dir, files: [], fileCount: 0 };
    }
    clusterMap[dir].files.push(node.id);
    clusterMap[dir].fileCount++;
  }
  const clusters = Object.values(clusterMap);

  for (const cluster of clusters) {
    let cx = 0, cy = 0, cz = 0;
    for (const fileId of cluster.files) {
      const node = nodes.find(n => n.id === fileId);
      cx += node.x; cy += node.y; cz += node.z;
    }
    const n = cluster.files.length;
    cluster.x = cx / n;
    cluster.y = cy / n;
    cluster.z = cz / n;
  }

  return {
    nodes,
    edges: edges.map(e => ({ from: e.from, to: e.to })),
    clusters,
  };
}

module.exports = { computeLayout, TYPE_COLORS };
