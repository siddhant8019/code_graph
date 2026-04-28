/**
 * CodeGraph — 3D Knowledge Graph Visualization
 *
 * Adapted from JARVIS orb.ts particle system.
 * Particles represent files, connections represent dependencies.
 * Same additive blending, dark background, blue palette, electron effects.
 * Particles positioned as a force-directed graph instead of a sphere.
 */

import * as THREE from 'three';
import { createCamera, CameraController } from './camera';

// ── Types ──

export type GraphState = 'building' | 'idle' | 'focused' | 'thinking' | 'responding';
export type ViewMode = 'folders' | 'types' | 'dependencies';

export interface FileNode {
  path: string;
  type: string;       // 'ts' | 'js' | 'py' | 'json' | 'css' | 'md' | etc
  size?: number;       // file size in bytes
  x?: number;
  y?: number;
  z?: number;
  cluster?: number;
  importance?: number;
  dependents?: number;
  isEntry?: boolean;
  lines?: number;
}

export interface TourStepInfo {
  step: number;
  totalSteps: number;
  text: string;
  subText: string;
}

export interface ClusterLabel {
  name: string;
  fileCount: number;
  cx: number; cy: number; cz: number;
}

export interface GraphAPI {
  addParticle(file: FileNode): void;
  addConnection(from: string, to: string): void;
  setFullGraph(data: { files: FileNode[]; edges: [string, string][] }): void;
  setState(state: GraphState): void;
  setViewMode(mode: ViewMode): void;
  focusNode(id: string): void;
  clearFocus(): void;
  resetCamera(): void;
  highlightNodes(ids: string[]): void;
  setSummary(path: string, summary: string): void;
  getSummary(path: string): string | null;
  startTour(): void;
  screenshot(): void;
  onNodeClick: ((id: string) => void) | null;
  onNodeHover: ((id: string | null) => void) | null;
  onTourStep: ((info: TourStepInfo) => void) | null;
  getNodePaths(): string[];
  getNodeData(path: string): FileNode | undefined;
  getEdgesFrom(path: string): string[];
  getEdgesTo(path: string): string[];
  getClusterLabels(): ClusterLabel[];
  getCamera(): THREE.PerspectiveCamera;
  computeImpactRadius(nodeId: string, maxDepth?: number): Map<number, number>;
  getImpactCount(): number;
  getMostImportantNode(): { path: string; dependents: number } | null;
  destroy(): void;
}

// ── File type → color mapping ──
const TYPE_COLORS: Record<string, number> = {
  ts:   0x4ca8e8,  // blue
  tsx:  0x4ca8e8,
  js:   0xe8c84c,  // gold
  jsx:  0xe8c84c,
  py:   0x4ce88a,  // green
  json: 0xa86ce8,  // purple
  css:  0xe84c8a,  // pink
  scss: 0xe84c8a,
  html: 0xe8844c,  // orange
  swift: 0xe8844c, // orange
  md:   0x6a8aa8,  // muted blue
  yml:  0x8a6ae8,  // violet
  yaml: 0x8a6ae8,
  default: 0x4ca8e8,
};

function getFileColor(type: string): number {
  const clean = type.startsWith('.') ? type.slice(1) : type;
  return TYPE_COLORS[clean] || TYPE_COLORS.default;
}

function getFileExt(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot >= 0 ? path.slice(dot + 1).toLowerCase() : 'default';
}

function isEntryFile(path: string): boolean {
  const name = path.split('/').pop()?.toLowerCase() || '';
  return /^(index|main|app|entry)\.(ts|tsx|js|jsx|py|swift)$/.test(name);
}

// ── File role detection ──
type FileRole = 'business' | 'test' | 'config' | 'docs' | 'generated';

function classifyFileRole(path: string): FileRole {
  const lowerPath = path.toLowerCase();
  const ext = getFileExt(path);

  // Generated/lock files
  if (/\.(lock|lockb)$/.test(lowerPath) || /package-lock|yarn\.lock|pnpm-lock/.test(lowerPath)) return 'generated';

  // Docs
  if (['md', 'txt', 'rst'].includes(ext)) return 'docs';

  // Config
  if (['json', 'yaml', 'yml', 'toml', 'env', 'ini', 'cfg'].includes(ext)) return 'config';
  if (/\.(config|rc)\.(ts|js|mjs|cjs)$/.test(lowerPath)) return 'config';
  if (/^\./.test(path.split('/').pop() || '')) return 'config'; // dotfiles

  // Tests
  if (/[/\\](tests?|__tests__|spec)[/\\]/i.test(lowerPath)) return 'test';
  if (/\.(test|spec)\.[^.]+$/.test(lowerPath)) return 'test';

  return 'business';
}

const ROLE_OPACITY: Record<FileRole, number> = {
  business: 1.0,
  test: 0.6,
  config: 0.4,
  docs: 0.3,
  generated: 0.15,
};

const ROLE_SIZE_MUL: Record<FileRole, number> = {
  business: 1.0,
  test: 0.8,
  config: 0.6,
  docs: 0.5,
  generated: 0.3,
};

// ── Main ──

export function createGraph(canvas: HTMLCanvasElement): GraphAPI {
  let destroyed = false;

  // ── Renderer ──
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x050508, 1);

  const scene = new THREE.Scene();

  // ── Camera ──
  const cam: CameraController = createCamera(canvas);
  const camera = cam.getCamera();

  // ── Node storage ──
  const MAX_NODES = 5000;
  const nodeMap = new Map<string, number>();  // path → index
  const nodeData: FileNode[] = [];
  const summaries = new Map<string, string>();
  let nodeCount = 0;

  // Edge lookup maps (populated in addConnection)
  const edgesFromMap = new Map<string, string[]>();
  const edgesToMap = new Map<string, string[]>();

  // Target positions (from layout — folder mode)
  const folderTargetPos = new Float32Array(MAX_NODES * 3);
  // Type-mode target positions (computed on demand)
  const typeTargetPos = new Float32Array(MAX_NODES * 3);
  // Active target positions (what we lerp toward)
  const targetPos = new Float32Array(MAX_NODES * 3);
  // Current positions (animated)
  const currentPos = new Float32Array(MAX_NODES * 3);
  // Velocity for floating drift
  const vel = new Float32Array(MAX_NODES * 3);
  // Phase offsets for per-particle variation
  const phase = new Float32Array(MAX_NODES);
  // Spawn time (for flash animation)
  const spawnTime = new Float32Array(MAX_NODES);
  // Highlight glow intensity per node
  const highlight = new Float32Array(MAX_NODES);
  // Base size per node (importance-based)
  const baseSize = new Float32Array(MAX_NODES);
  // Node opacity multiplier (for dependency mode)
  const nodeOpacity = new Float32Array(MAX_NODES).fill(1);
  const targetNodeOpacity = new Float32Array(MAX_NODES).fill(1);

  // Pre-computed base colors per node (r,g,b as 0-1 floats)
  const baseColors = new Float32Array(MAX_NODES * 3);
  const _tmpColor = new THREE.Color();
  const _tmpWhite = new THREE.Color(0xffffff);

  // ── Particles ──
  const particleGeo = new THREE.BufferGeometry();
  particleGeo.setAttribute('position', new THREE.BufferAttribute(currentPos, 3));

  const colorArr = new Float32Array(MAX_NODES * 3);
  particleGeo.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));

  const sizeArr = new Float32Array(MAX_NODES);
  particleGeo.setAttribute('size', new THREE.BufferAttribute(sizeArr, 1));

  particleGeo.setDrawRange(0, 0);

  const particleMat = new THREE.PointsMaterial({
    size: 1.2,
    transparent: true,
    opacity: 0.7,
    vertexColors: true,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const particles = new THREE.Points(particleGeo, particleMat);
  scene.add(particles);

  // ── Flash particles (spawn effect) ──
  const flashGeo = new THREE.BufferGeometry();
  const flashPos = new Float32Array(MAX_NODES * 3);
  const flashAlpha = new Float32Array(MAX_NODES);
  flashGeo.setAttribute('position', new THREE.BufferAttribute(flashPos, 3));
  flashGeo.setDrawRange(0, 0);

  const flashMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 4.0,
    transparent: true,
    opacity: 1.0,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const flashPoints = new THREE.Points(flashGeo, flashMat);
  scene.add(flashPoints);

  // ── Connection lines ──
  const MAX_EDGES = 20000;
  const edgeLinePos = new Float32Array(MAX_EDGES * 6);
  const edgeGeo = new THREE.BufferGeometry();
  edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgeLinePos, 3));
  edgeGeo.setDrawRange(0, 0);

  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x4ca8e8,
    transparent: true,
    opacity: 0.15,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const edgeLines = new THREE.LineSegments(edgeGeo, edgeMat);
  scene.add(edgeLines);

  // Edge data
  interface Edge { fromIdx: number; toIdx: number; }
  const edges: Edge[] = [];
  let edgeOpacity = 0.15;
  let targetEdgeOpacity = 0.15;

  // ── Electrons ── (travel along highlighted edges)
  const MAX_ELECTRONS = 80;
  const electronGeo = new THREE.BufferGeometry();
  const electronPos = new Float32Array(MAX_ELECTRONS * 3);
  electronGeo.setAttribute('position', new THREE.BufferAttribute(electronPos, 3));
  electronGeo.setDrawRange(0, 0);

  const electronMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 1.5,
    transparent: true,
    opacity: 1.0,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const electronPoints = new THREE.Points(electronGeo, electronMat);
  scene.add(electronPoints);

  interface Electron {
    sx: number; sy: number; sz: number;
    ex: number; ey: number; ez: number;
    t: number; speed: number;
  }
  const activeElectrons: Electron[] = [];
  let electronSpawnRate = 0;
  let targetElectronRate = 0;
  let lastElectronSpawn = 0;

  // ── State ──
  let state: GraphState = 'building';
  let viewMode: ViewMode = 'folders';
  let highlightedNodes = new Set<number>();
  let focusedNode: number | null = null;
  let hoveredNode: number | null = null;

  // Breathing/floating params (from JARVIS)
  let breathPhase = 0;

  // Build animation tracking
  let buildComplete = false;

  // Type positions computed flag
  let typePositionsComputed = false;

  // Click callback
  let onNodeClick: ((id: string) => void) | null = null;
  // Hover callback
  let onNodeHover: ((id: string | null) => void) | null = null;
  // Tour narration callback
  let onTourStep: ((info: TourStepInfo) => void) | null = null;

  // ── Raycaster for click/hover detection ──
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points = { threshold: 4 };
  const mouse = new THREE.Vector2();

  // ── Tour state ──
  let touring = false;
  let tourStepIndex = 0;
  let tourTimer = 0;
  let tourSteps: { target: THREE.Vector3; text: string; subText: string }[] = [];

  const clock = new THREE.Clock();

  // ─────────────────────────────────────────────
  // Compute node size from importance/dependents
  // ─────────────────────────────────────────────

  // Per-node role storage
  const roleOpacity = new Float32Array(MAX_NODES).fill(1);
  const roleSizeMul = new Float32Array(MAX_NODES).fill(1);

  function computeNodeSize(file: FileNode, idx: number): number {
    const lines = file.lines ?? 10;
    const deps = file.dependents ?? 0;
    const role = classifyFileRole(file.path);

    // Store role-based multipliers
    roleOpacity[idx] = ROLE_OPACITY[role];
    roleSizeMul[idx] = ROLE_SIZE_MUL[role];

    // Base size from lines of code
    let sz = Math.max(0.4, Math.min(3.5, Math.log2(lines / 10) * 0.6));

    // Importance boost from dependents (capped at +1.5)
    sz += Math.min(1.5, deps * 0.3);

    // Entry point boost
    const entry = file.isEntry || isEntryFile(file.path);
    if (entry) sz += 0.5;

    // Apply role size multiplier
    sz *= roleSizeMul[idx];

    return sz;
  }

  // ─────────────────────────────────────────────
  // Compute type-based positions
  // ─────────────────────────────────────────────

  function computeTypePositions() {
    // Group by extension
    const groups = new Map<string, number[]>();
    for (let i = 0; i < nodeCount; i++) {
      const ext = (nodeData[i].type || getFileExt(nodeData[i].path)).replace(/^\./, '');
      if (!groups.has(ext)) groups.set(ext, []);
      groups.get(ext)!.push(i);
    }

    const groupEntries = [...groups.entries()];
    const numGroups = groupEntries.length;
    const angleStep = (Math.PI * 2) / Math.max(numGroups, 1);

    for (let g = 0; g < numGroups; g++) {
      const [, indices] = groupEntries[g];
      // Place each group in a cluster around a circle
      const cx = Math.cos(angleStep * g) * 50;
      const cz = Math.sin(angleStep * g) * 50;

      for (let j = 0; j < indices.length; j++) {
        const idx = indices[j];
        // Distribute within cluster using a spiral
        const r = 3 + Math.sqrt(j) * 3;
        const a = j * 2.4; // golden angle-ish
        typeTargetPos[idx * 3] = cx + Math.cos(a) * r;
        typeTargetPos[idx * 3 + 1] = (Math.random() - 0.5) * 20;
        typeTargetPos[idx * 3 + 2] = cz + Math.sin(a) * r;
      }
    }
    typePositionsComputed = true;
  }

  // ─────────────────────────────────────────────
  // Apply view mode (switch target positions)
  // ─────────────────────────────────────────────

  function applyViewMode() {
    if (viewMode === 'types') {
      if (!typePositionsComputed) computeTypePositions();
      for (let i = 0; i < nodeCount * 3; i++) {
        targetPos[i] = typeTargetPos[i];
      }
      // Reset opacity for all nodes
      for (let i = 0; i < nodeCount; i++) {
        targetNodeOpacity[i] = 1;
      }
    } else if (viewMode === 'dependencies') {
      // Show folder positions but dim orphans
      for (let i = 0; i < nodeCount * 3; i++) {
        targetPos[i] = folderTargetPos[i];
      }
      for (let i = 0; i < nodeCount; i++) {
        const path = nodeData[i].path;
        const hasConnections = (edgesFromMap.get(path)?.length || 0) > 0 || (edgesToMap.get(path)?.length || 0) > 0;
        targetNodeOpacity[i] = hasConnections ? 1 : 0.05;
      }
    } else {
      // Folders mode (default)
      for (let i = 0; i < nodeCount * 3; i++) {
        targetPos[i] = folderTargetPos[i];
      }
      for (let i = 0; i < nodeCount; i++) {
        targetNodeOpacity[i] = 1;
      }
    }
  }

  // ─────────────────────────────────────────────
  // Public methods
  // ─────────────────────────────────────────────

  function addParticle(file: FileNode) {
    if (nodeMap.has(file.path) || nodeCount >= MAX_NODES) return;
    const idx = nodeCount++;
    nodeMap.set(file.path, idx);
    nodeData.push(file);

    const ext = file.type || getFileExt(file.path);
    const color = new THREE.Color(getFileColor(ext));

    baseColors[idx * 3] = color.r;
    baseColors[idx * 3 + 1] = color.g;
    baseColors[idx * 3 + 2] = color.b;

    // Target position from layout (or random)
    const tx = file.x ?? (Math.random() - 0.5) * 80;
    const ty = file.y ?? (Math.random() - 0.5) * 80;
    const tz = file.z ?? (Math.random() - 0.5) * 80;
    folderTargetPos[idx * 3] = tx;
    folderTargetPos[idx * 3 + 1] = ty;
    folderTargetPos[idx * 3 + 2] = tz;
    targetPos[idx * 3] = tx;
    targetPos[idx * 3 + 1] = ty;
    targetPos[idx * 3 + 2] = tz;

    // Start at center
    currentPos[idx * 3] = 0;
    currentPos[idx * 3 + 1] = 0;
    currentPos[idx * 3 + 2] = 0;

    // Color
    colorArr[idx * 3] = color.r;
    colorArr[idx * 3 + 1] = color.g;
    colorArr[idx * 3 + 2] = color.b;

    // Size based on lines of code + importance + role
    const sz = computeNodeSize(file, idx);
    baseSize[idx] = sz;
    sizeArr[idx] = sz;

    // Phase for per-particle variation
    phase[idx] = Math.random() * 1000;
    spawnTime[idx] = clock.getElapsedTime();
    nodeOpacity[idx] = 1;
    targetNodeOpacity[idx] = 1;

    // Update draw range
    particleGeo.setDrawRange(0, nodeCount);
    (particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (particleGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (particleGeo.getAttribute('size') as THREE.BufferAttribute).needsUpdate = true;

    // Invalidate type positions
    typePositionsComputed = false;
  }

  function addConnection(fromPath: string, toPath: string) {
    const fromIdx = nodeMap.get(fromPath);
    const toIdx = nodeMap.get(toPath);
    if (fromIdx === undefined || toIdx === undefined) return;
    if (edges.length >= MAX_EDGES) return;

    edges.push({ fromIdx, toIdx });

    // Update lookup maps
    if (!edgesFromMap.has(fromPath)) edgesFromMap.set(fromPath, []);
    edgesFromMap.get(fromPath)!.push(toPath);
    if (!edgesToMap.has(toPath)) edgesToMap.set(toPath, []);
    edgesToMap.get(toPath)!.push(fromPath);

    rebuildEdgeGeometry();
  }

  function rebuildEdgeGeometry() {
    const lp = edgeGeo.getAttribute('position') as THREE.BufferAttribute;
    const la = lp.array as Float32Array;

    for (let i = 0; i < edges.length && i < MAX_EDGES; i++) {
      const e = edges[i];
      const fi = e.fromIdx * 3;
      const ti = e.toIdx * 3;
      const li = i * 6;
      la[li]     = currentPos[fi];
      la[li + 1] = currentPos[fi + 1];
      la[li + 2] = currentPos[fi + 2];
      la[li + 3] = currentPos[ti];
      la[li + 4] = currentPos[ti + 1];
      la[li + 5] = currentPos[ti + 2];
    }

    edgeGeo.setDrawRange(0, Math.min(edges.length, MAX_EDGES) * 2);
    lp.needsUpdate = true;
  }

  function setFullGraph(data: { files: FileNode[]; edges: [string, string][] }) {
    for (const file of data.files) {
      addParticle(file);
    }
    for (const [from, to] of data.edges) {
      addConnection(from, to);
    }
    buildComplete = true;
    setState('idle');
  }

  function setState(s: GraphState) {
    state = s;
  }

  function setViewMode(mode: ViewMode) {
    viewMode = mode;
    applyViewMode();
  }

  // ─────────────────────────────────────────────
  // Impact radius BFS — trace full dependency chain
  // ─────────────────────────────────────────────
  let lastImpactMap = new Map<number, number>();

  function computeImpactRadius(nodeId: string, maxDepth = 3): Map<number, number> {
    const startIdx = nodeMap.get(nodeId);
    if (startIdx === undefined) return new Map();

    const depthMap = new Map<number, number>(); // nodeIndex -> depth
    depthMap.set(startIdx, 0);
    const queue: [string, number][] = [[nodeId, 0]];

    while (queue.length > 0) {
      const [currentId, depth] = queue.shift()!;
      if (depth >= maxDepth) continue;

      // Follow both directions: imports and importers
      const outgoing = edgesFromMap.get(currentId) || [];
      const incoming = edgesToMap.get(currentId) || [];
      const neighbors = [...outgoing, ...incoming];

      for (const neighborId of neighbors) {
        const neighborIdx = nodeMap.get(neighborId);
        if (neighborIdx === undefined) continue;
        if (depthMap.has(neighborIdx)) continue; // already visited at a closer depth
        depthMap.set(neighborIdx, depth + 1);
        queue.push([neighborId, depth + 1]);
      }
    }

    lastImpactMap = depthMap;
    return depthMap;
  }

  // ─────────────────────────────────────────────
  // Cluster label data
  // ─────────────────────────────────────────────
  let cachedClusterLabels: ClusterLabel[] = [];
  let clusterLabelsDirty = true;

  function getClusterLabels(): ClusterLabel[] {
    if (!clusterLabelsDirty && cachedClusterLabels.length > 0) return cachedClusterLabels;

    const dirGroups = new Map<string, { count: number; sx: number; sy: number; sz: number }>();

    for (let i = 0; i < nodeCount; i++) {
      const parts = nodeData[i].path.split('/');
      const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '.';
      if (!dirGroups.has(dir)) dirGroups.set(dir, { count: 0, sx: 0, sy: 0, sz: 0 });
      const g = dirGroups.get(dir)!;
      g.count++;
      g.sx += currentPos[i * 3];
      g.sy += currentPos[i * 3 + 1];
      g.sz += currentPos[i * 3 + 2];
    }

    cachedClusterLabels = [];
    for (const [dir, g] of dirGroups) {
      if (g.count < 3) continue; // Only show labels for clusters with 3+ files
      const name = dir === '.' ? '(root)' : dir.split('/').pop() || dir;
      cachedClusterLabels.push({
        name,
        fileCount: g.count,
        cx: g.sx / g.count,
        cy: g.sy / g.count,
        cz: g.sz / g.count,
      });
    }

    // Sort by file count descending, cap at 50
    cachedClusterLabels.sort((a, b) => b.fileCount - a.fileCount);
    if (cachedClusterLabels.length > 50) cachedClusterLabels.length = 50;

    clusterLabelsDirty = false;
    return cachedClusterLabels;
  }

  // ─────────────────────────────────────────────
  // Find most important node (highest dependents)
  // ─────────────────────────────────────────────
  function getMostImportantNode(): { path: string; dependents: number } | null {
    if (nodeCount === 0) return null;
    let maxIdx = 0;
    let maxImp = 0;
    for (let i = 0; i < nodeCount; i++) {
      const imp = nodeData[i].importance ?? 0;
      if (imp > maxImp) {
        maxImp = imp;
        maxIdx = i;
      }
    }
    return { path: nodeData[maxIdx].path, dependents: edgesToMap.get(nodeData[maxIdx].path)?.length || 0 };
  }

  function focusNode(id: string) {
    const idx = nodeMap.get(id);
    if (idx === undefined) return;
    focusedNode = idx;
    state = 'focused';

    // Compute full impact radius via BFS (3 hops)
    const impactMap = computeImpactRadius(id, 3);

    // Highlight all nodes in the impact radius
    highlightedNodes.clear();
    for (const [nodeIdx] of impactMap) {
      highlightedNodes.add(nodeIdx);
    }

    // Spawn electrons along connected edges
    targetElectronRate = 0.04;

    const pos = new THREE.Vector3(
      currentPos[idx * 3],
      currentPos[idx * 3 + 1],
      currentPos[idx * 3 + 2]
    );
    cam.flyTo(pos, 1.2);
  }

  function clearFocus() {
    focusedNode = null;
    highlightedNodes.clear();
    targetElectronRate = 0;
    if (state === 'focused') state = 'idle';
  }

  function resetCamera() {
    clearFocus();
    cam.reset();
  }

  function highlightNodes(ids: string[]) {
    highlightedNodes.clear();
    for (const id of ids) {
      const idx = nodeMap.get(id);
      if (idx !== undefined) highlightedNodes.add(idx);
    }
    targetElectronRate = highlightedNodes.size > 0 ? 0.02 : 0;
  }

  function setSummary(path: string, summary: string) {
    summaries.set(path, summary);
  }

  function getSummary(path: string): string | null {
    return summaries.get(path) ?? null;
  }

  // ─────────────────────────────────────────────
  // Smart tour with narrative structure
  // ─────────────────────────────────────────────

  function startTour() {
    if (nodeCount === 0) return;

    tourSteps = [];

    // Get project name from DOM
    const projEl = document.getElementById('project-name');
    const projName = projEl?.textContent || 'Project';

    // Count folders
    const folders = new Set<string>();
    for (let i = 0; i < nodeCount; i++) {
      const parts = nodeData[i].path.split('/');
      if (parts.length > 1) folders.add(parts.slice(0, -1).join('/'));
    }

    // Step 1: Overview (zoomed out)
    tourSteps.push({
      target: new THREE.Vector3(0, 0, 0),
      text: `${projName} -- ${nodeCount} files in ${folders.size} folders`,
      subText: `${edges.length} dependency connections`,
    });

    // Step 2: Most connected node
    let maxConnections = 0;
    let mostConnectedIdx = 0;
    for (let i = 0; i < nodeCount; i++) {
      const p = nodeData[i].path;
      const conns = (edgesFromMap.get(p)?.length || 0) + (edgesToMap.get(p)?.length || 0);
      if (conns > maxConnections) {
        maxConnections = conns;
        mostConnectedIdx = i;
      }
    }
    if (maxConnections > 0) {
      const mcPath = nodeData[mostConnectedIdx].path;
      const mcName = mcPath.split('/').pop() || mcPath;
      tourSteps.push({
        target: new THREE.Vector3(
          folderTargetPos[mostConnectedIdx * 3],
          folderTargetPos[mostConnectedIdx * 3 + 1],
          folderTargetPos[mostConnectedIdx * 3 + 2]
        ),
        text: `This is ${mcName} -- the most connected file`,
        subText: `${maxConnections} connections (${edgesToMap.get(mcPath)?.length || 0} files depend on it)`,
      });
    }

    // Steps 3-6: Top 3-5 largest folders
    const folderContents = new Map<string, { count: number; exts: Set<string>; center: THREE.Vector3 }>();
    for (let i = 0; i < nodeCount; i++) {
      const parts = nodeData[i].path.split('/');
      const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '(root)';
      if (!folderContents.has(folder)) {
        folderContents.set(folder, { count: 0, exts: new Set(), center: new THREE.Vector3() });
      }
      const fc = folderContents.get(folder)!;
      fc.count++;
      const ext = (nodeData[i].type || getFileExt(nodeData[i].path)).replace(/^\./, '');
      fc.exts.add(ext);
      fc.center.add(new THREE.Vector3(
        folderTargetPos[i * 3],
        folderTargetPos[i * 3 + 1],
        folderTargetPos[i * 3 + 2]
      ));
    }

    const topFolders = [...folderContents.entries()]
      .map(([name, data]) => {
        data.center.divideScalar(data.count);
        return { name, ...data };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    for (const folder of topFolders) {
      const extList = [...folder.exts].slice(0, 4).map(e => `.${e}`).join(', ');
      tourSteps.push({
        target: folder.center,
        text: `${folder.name}`,
        subText: `${folder.count} files (${extList})`,
      });
    }

    // Final step: zoom back out
    tourSteps.push({
      target: new THREE.Vector3(0, 0, 0),
      text: 'Tour complete',
      subText: 'Click any node to inspect it',
    });

    if (tourSteps.length === 0) return;

    touring = true;
    tourStepIndex = 0;
    tourTimer = 0;

    // First step: fly to target
    cam.flyTo(tourSteps[0].target, 1.5);
    if (onTourStep) {
      onTourStep({
        step: 0,
        totalSteps: tourSteps.length,
        text: tourSteps[0].text,
        subText: tourSteps[0].subText,
      });
    }
  }

  function screenshotFn() {
    renderer.render(scene, camera);
    const dataURL = renderer.domElement.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = 'code_graph-screenshot.png';
    link.href = dataURL;
    link.click();
  }

  function getNodePaths(): string[] {
    return nodeData.map(n => n.path);
  }

  // ─────────────────────────────────────────────
  // Click handling
  // ─────────────────────────────────────────────

  function onCanvasClick(e: MouseEvent) {
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;

    const camDist = camera.position.length();
    // Scale threshold by distance — generous to make clicking easy
    raycaster.params.Points!.threshold = Math.max(5, camDist * 0.08);

    raycaster.setFromCamera(mouse, camera);
    const intersects = raycaster.intersectObject(particles);

    if (intersects.length > 0) {
      // Pick the closest visible particle
      for (const hit of intersects) {
        const idx = hit.index;
        if (idx !== undefined && idx < nodeCount && nodeOpacity[idx] > 0.3) {
          const path = nodeData[idx].path;
          if (onNodeClick) onNodeClick(path);
          break;
        }
      }
    }
  }

  // ── Hover handling ──
  let lastHoveredIdx: number | null = null;
  let hoverThrottleTime = 0;

  function onCanvasPointerMove(e: PointerEvent) {
    // Also forward to camera
    cam.onPointerMove(e);

    // Throttle hover raycasting to every 50ms
    const now = performance.now();
    if (now - hoverThrottleTime < 50) return;
    hoverThrottleTime = now;

    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;

    const camDist = camera.position.length();
    raycaster.params.Points!.threshold = Math.max(5, camDist * 0.08);

    raycaster.setFromCamera(mouse, camera);
    const intersects = raycaster.intersectObject(particles);

    if (intersects.length > 0) {
      const idx = intersects[0].index;
      if (idx !== undefined && idx < nodeCount) {
        if (idx !== lastHoveredIdx) {
          lastHoveredIdx = idx;
          hoveredNode = idx;
          if (onNodeHover) onNodeHover(nodeData[idx].path);
        }
        return;
      }
    }
    // No hit
    if (lastHoveredIdx !== null) {
      lastHoveredIdx = null;
      hoveredNode = null;
      if (onNodeHover) onNodeHover(null);
    }
  }

  canvas.addEventListener('click', onCanvasClick);
  canvas.addEventListener('pointerdown', (e) => cam.onPointerDown(e));
  canvas.addEventListener('pointermove', onCanvasPointerMove);
  canvas.addEventListener('pointerup', (e) => cam.onPointerUp(e));
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); cam.onWheel(e); }, { passive: false });

  // ─────────────────────────────────────────────
  // Animation loop (adapted from JARVIS orb.ts)
  // ─────────────────────────────────────────────

  function animate() {
    if (destroyed) return;
    requestAnimationFrame(animate);

    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.getElapsedTime();
    breathPhase = t;

    // ── State-driven parameters ──
    let driftSpeed = 0.15;
    let particleOpacity = 0.7;

    switch (state) {
      case 'building':
        targetEdgeOpacity = 0.1;
        targetElectronRate = 0;
        driftSpeed = 0.05;
        break;
      case 'idle':
        targetEdgeOpacity = 0.15;
        targetElectronRate = 0;
        driftSpeed = 0.15;
        break;
      case 'focused':
        targetEdgeOpacity = 0.4;
        driftSpeed = 0.08;
        break;
      case 'thinking':
        targetEdgeOpacity = 0.25;
        targetElectronRate = 0.015;
        driftSpeed = 0.3;
        particleOpacity = 0.8;
        break;
      case 'responding':
        targetEdgeOpacity = 0.2;
        targetElectronRate = highlightedNodes.size > 0 ? 0.025 : 0;
        driftSpeed = 0.12;
        particleOpacity = 0.75;
        break;
    }

    // Smooth interpolation of globals
    edgeOpacity += (targetEdgeOpacity - edgeOpacity) * 2 * dt;
    electronSpawnRate += (targetElectronRate - electronSpawnRate) * 2 * dt;
    particleMat.opacity += (particleOpacity - particleMat.opacity) * 2 * dt;

    // ── Update camera ──
    cam.update(dt);

    // ── Update particles ──
    const posAttr = particleGeo.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = particleGeo.getAttribute('color') as THREE.BufferAttribute;
    const sizeAttr = particleGeo.getAttribute('size') as THREE.BufferAttribute;

    let flashCount = 0;

    for (let i = 0; i < nodeCount; i++) {
      const i3 = i * 3;
      const px = phase[i];

      // ── Move toward target position ──
      const age = t - spawnTime[i];
      const arrivalT = Math.min(1, age / 1.5);
      const eased = 1 - Math.pow(1 - arrivalT, 3);

      const baseX = targetPos[i3] * eased;
      const baseY = targetPos[i3 + 1] * eased;
      const baseZ = targetPos[i3 + 2] * eased;

      // ── Floating drift ──
      vel[i3] += Math.sin(t * 0.05 + px) * 0.0008 * driftSpeed;
      vel[i3 + 1] += Math.cos(t * 0.06 + px * 1.3) * 0.0008 * driftSpeed;
      vel[i3 + 2] += Math.sin(t * 0.055 + px * 0.7) * 0.0008 * driftSpeed;

      // Breathing
      const breathAmp = state === 'thinking' ? 0.3 : 0.1;
      const breath = Math.sin(breathPhase * 0.3 + px * 0.5) * breathAmp;

      // Spring toward target
      const dx = currentPos[i3] - baseX;
      const dy = currentPos[i3 + 1] - baseY;
      const dz = currentPos[i3 + 2] - baseZ;
      vel[i3] -= dx * 0.03;
      vel[i3 + 1] -= dy * 0.03;
      vel[i3 + 2] -= dz * 0.03;

      // Damping
      vel[i3] *= 0.96;
      vel[i3 + 1] *= 0.96;
      vel[i3 + 2] *= 0.96;

      // Apply
      currentPos[i3] = baseX + vel[i3] + breath * (targetPos[i3] / (Math.abs(targetPos[i3]) + 1));
      currentPos[i3 + 1] = baseY + vel[i3 + 1] + breath * (targetPos[i3 + 1] / (Math.abs(targetPos[i3 + 1]) + 1));
      currentPos[i3 + 2] = baseZ + vel[i3 + 2] + breath * (targetPos[i3 + 2] / (Math.abs(targetPos[i3 + 2]) + 1));

      // ── Node opacity (dependency mode + file role) ──
      const effectiveTargetOpacity = targetNodeOpacity[i] * roleOpacity[i];
      nodeOpacity[i] += (effectiveTargetOpacity - nodeOpacity[i]) * 3 * dt;

      // ── Highlight glow (depth-based from impact radius) ──
      const isHighlighted = highlightedNodes.has(i);
      const isFocused = focusedNode === i;
      const isHovered = hoveredNode === i;
      let targetGlow = 0.0;
      if (isFocused) {
        targetGlow = 1.0;
      } else if (isHighlighted && lastImpactMap.has(i)) {
        const depth = lastImpactMap.get(i)!;
        // Level 0=1.0, 1=0.8, 2=0.5, 3=0.3
        const depthGlow = [1.0, 0.8, 0.5, 0.3];
        targetGlow = depthGlow[Math.min(depth, 3)];
      } else if (isHovered) {
        targetGlow = 0.5;
      }
      highlight[i] += (targetGlow - highlight[i]) * 4 * dt;

      // Pulsing for highlighted nodes
      let glowPulse = 0;
      if (isHighlighted && state === 'responding') {
        glowPulse = Math.sin(t * 4 + px) * 0.3;
      }

      // ── Entry point pulsing glow ──
      const file = nodeData[i];
      const isEntry = file.isEntry || isEntryFile(file.path);
      let entryPulse = 0;
      if (isEntry) {
        entryPulse = 0.15 + Math.sin(t * 2.0 + px) * 0.15; // oscillates 0 to 0.3
      }

      // Update color (brighten highlighted/hovered/entry nodes)
      const lerpAmount = Math.min(1, highlight[i] * 0.5 + glowPulse * 0.2 + entryPulse);
      const opMul = nodeOpacity[i];

      if (lerpAmount > 0.001) {
        _tmpColor.setRGB(baseColors[i3], baseColors[i3 + 1], baseColors[i3 + 2]);
        _tmpColor.lerp(_tmpWhite, lerpAmount);
        colAttr.array[i3] = _tmpColor.r * opMul;
        colAttr.array[i3 + 1] = _tmpColor.g * opMul;
        colAttr.array[i3 + 2] = _tmpColor.b * opMul;
      } else {
        colAttr.array[i3] = baseColors[i3] * opMul;
        colAttr.array[i3 + 1] = baseColors[i3 + 1] * opMul;
        colAttr.array[i3 + 2] = baseColors[i3 + 2] * opMul;
      }

      // Update size (entry point pulsing + highlight)
      let sz = baseSize[i];
      sz += highlight[i] * 1.5 + glowPulse * 0.5;
      if (isEntry) {
        sz += Math.sin(t * 2.0 + px) * 0.3; // size oscillation
      }
      // In dependency mode, shrink orphans
      if (viewMode === 'dependencies' && targetNodeOpacity[i] < 0.5) {
        sz *= 0.3;
      }
      sizeAttr.array[i] = sz;

      // ── Spawn flash ──
      if (age < 0.6) {
        const flashT = age / 0.6;
        const flashIntensity = 1 - flashT;
        flashPos[flashCount * 3] = currentPos[i3];
        flashPos[flashCount * 3 + 1] = currentPos[i3 + 1];
        flashPos[flashCount * 3 + 2] = currentPos[i3 + 2];
        flashAlpha[flashCount] = flashIntensity;
        flashCount++;
      }
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;

    // Flash particles
    flashGeo.setDrawRange(0, flashCount);
    (flashGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    flashMat.opacity = flashCount > 0 ? 0.8 : 0;

    // ── Update edge line positions ──
    if (edges.length > 0) {
      const la = edgeGeo.getAttribute('position').array as Float32Array;
      for (let i = 0; i < edges.length && i < MAX_EDGES; i++) {
        const e = edges[i];
        const fi = e.fromIdx * 3;
        const ti = e.toIdx * 3;
        const li = i * 6;
        la[li]     = currentPos[fi];
        la[li + 1] = currentPos[fi + 1];
        la[li + 2] = currentPos[fi + 2];
        la[li + 3] = currentPos[ti];
        la[li + 4] = currentPos[ti + 1];
        la[li + 5] = currentPos[ti + 2];
      }
      (edgeGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      edgeMat.opacity = edgeOpacity;
    }

    // ── Electrons ──
    const eligibleEdges: Edge[] = [];
    if (electronSpawnRate > 0.003) {
      if (highlightedNodes.size > 0) {
        for (const e of edges) {
          if (highlightedNodes.has(e.fromIdx) || highlightedNodes.has(e.toIdx)) {
            eligibleEdges.push(e);
          }
        }
      } else {
        for (let i = 0; i < Math.min(edges.length, 200); i++) {
          eligibleEdges.push(edges[i]);
        }
      }
    }

    if (eligibleEdges.length > 0 && electronSpawnRate > 0.003) {
      if (activeElectrons.length < MAX_ELECTRONS && (t - lastElectronSpawn) > (1 / (electronSpawnRate * 60))) {
        const edge = eligibleEdges[Math.floor(Math.random() * eligibleEdges.length)];
        const fi = edge.fromIdx * 3;
        const ti = edge.toIdx * 3;
        activeElectrons.push({
          sx: currentPos[fi], sy: currentPos[fi + 1], sz: currentPos[fi + 2],
          ex: currentPos[ti], ey: currentPos[ti + 1], ez: currentPos[ti + 2],
          t: 0,
          speed: 0.003 + Math.random() * 0.004,
        });
        lastElectronSpawn = t;
      }
    }

    // Update electron positions
    const ep = electronGeo.getAttribute('position') as THREE.BufferAttribute;
    const ea = ep.array as Float32Array;
    let aliveCount = 0;

    for (let e = activeElectrons.length - 1; e >= 0; e--) {
      const el = activeElectrons[e];
      el.t += el.speed;
      if (el.t >= 1) {
        activeElectrons.splice(e, 1);
        continue;
      }
      const ei = aliveCount * 3;
      ea[ei] = el.sx + (el.ex - el.sx) * el.t;
      ea[ei + 1] = el.sy + (el.ey - el.sy) * el.t;
      ea[ei + 2] = el.sz + (el.ez - el.sz) * el.t;
      aliveCount++;
    }

    electronGeo.setDrawRange(0, aliveCount);
    ep.needsUpdate = true;

    // ── Tour ──
    if (touring && tourSteps.length > 0) {
      tourTimer += dt;
      if (tourTimer > 3.5) {
        tourTimer = 0;
        tourStepIndex++;
        if (tourStepIndex >= tourSteps.length) {
          touring = false;
          if (onTourStep) onTourStep({ step: -1, totalSteps: tourSteps.length, text: '', subText: '' });
          cam.reset();
        } else {
          const step = tourSteps[tourStepIndex];
          cam.flyTo(step.target, 1.5);
          if (onTourStep) {
            onTourStep({ step: tourStepIndex, totalSteps: tourSteps.length, text: step.text, subText: step.subText });
          }
        }
      }
    }

    // ── Edge color ──
    if (state === 'thinking') {
      edgeMat.color.lerp(_tmpColor.setHex(0x6ec4ff), 0.015);
    } else if (state === 'responding') {
      edgeMat.color.lerp(_tmpColor.setHex(0x5ab8f0), 0.015);
    } else {
      edgeMat.color.lerp(_tmpColor.setHex(0x4ca8e8), 0.015);
    }

    // ── Mark cluster labels dirty every ~4 frames for position updates ──
    animFrameCount++;
    if (animFrameCount % 4 === 0) {
      clusterLabelsDirty = true;
    }

    // ── Render ──
    renderer.render(scene, camera);
  }

  let animFrameCount = 0;

  // ── Resize ──
  function onResize() {
    cam.onResize();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', onResize);

  // Start animation
  animate();

  // ── Return API ──
  const api: GraphAPI = {
    addParticle,
    addConnection,
    setFullGraph,
    setState,
    setViewMode,
    focusNode,
    clearFocus,
    resetCamera,
    highlightNodes,
    setSummary,
    getSummary,
    startTour,
    screenshot: screenshotFn,
    onNodeClick: null,
    onNodeHover: null,
    onTourStep: null,
    getNodePaths,
    getNodeData(path: string) { return fileNodes_get(path); },
    getEdgesFrom(path: string) { return edgesFromMap.get(path) || []; },
    getEdgesTo(path: string) { return edgesToMap.get(path) || []; },
    getClusterLabels,
    getCamera() { return camera; },
    computeImpactRadius,
    getImpactCount() { return lastImpactMap.size; },
    getMostImportantNode,
    destroy() {
      destroyed = true;
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('click', onCanvasClick);
      renderer.dispose();
    },
  };

  function fileNodes_get(path: string): FileNode | undefined {
    const idx = nodeMap.get(path);
    if (idx === undefined) return undefined;
    return nodeData[idx];
  }

  Object.defineProperty(api, 'onNodeClick', {
    get: () => onNodeClick,
    set: (fn: ((id: string) => void) | null) => { onNodeClick = fn; },
  });
  Object.defineProperty(api, 'onNodeHover', {
    get: () => onNodeHover,
    set: (fn: ((id: string | null) => void) | null) => { onNodeHover = fn; },
  });
  Object.defineProperty(api, 'onTourStep', {
    get: () => onTourStep,
    set: (fn: ((info: TourStepInfo) => void) | null) => { onTourStep = fn; },
  });

  return api;
}
