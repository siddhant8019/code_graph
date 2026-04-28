/**
 * CodeGraph Frontend — Entry point.
 * Creates the graph, connects WebSocket, wires up UI.
 */

import './style.css';
import { createGraph, GraphAPI, FileNode, ViewMode, ClusterLabel } from './graph';
import * as THREE from 'three';

// ── DOM refs ──
const canvas = document.getElementById('graph-canvas') as HTMLCanvasElement;
const projectName = document.getElementById('project-name')!;
const statFiles = document.getElementById('stat-files')!;
const statConnections = document.getElementById('stat-connections')!;

const sidebar = document.getElementById('sidebar')!;
const sidebarClose = document.getElementById('sidebar-close')!;
const sidebarFilename = document.getElementById('sidebar-filename')!;
const sidebarPath = document.getElementById('sidebar-path')!;
const sidebarMetaRow = document.getElementById('sidebar-meta-row')!;
const sidebarCode = document.getElementById('sidebar-code')!;
const sidebarCodePreview = document.getElementById('sidebar-code-preview')!;
const sidebarSummaryText = document.getElementById('sidebar-summary-text')!;
const sidebarDepsList = document.getElementById('sidebar-deps-list')!;
const sidebarDependentsList = document.getElementById('sidebar-dependents-list')!;

const searchOverlay = document.getElementById('search-overlay')!;
const searchInput = document.getElementById('search-input') as HTMLInputElement;
const searchResults = document.getElementById('search-results')!;

const buildOverlay = document.getElementById('build-overlay')!;
const buildCounter = document.getElementById('build-counter')!;

const btnTour = document.getElementById('btn-tour')!;
const btnScreenshot = document.getElementById('btn-screenshot')!;
const btnReset = document.getElementById('btn-reset')!;

const hoverTooltip = document.getElementById('hover-tooltip')!;
const tourOverlay = document.getElementById('tour-overlay')!;
const clusterLabelsContainer = document.getElementById('cluster-labels')!;
const startHereAnnotation = document.getElementById('start-here-annotation')!;

const viewModeButtons = document.querySelectorAll<HTMLButtonElement>('.view-btn');

// ── Create graph ──
const graph: GraphAPI = createGraph(canvas);

// ── Tour overlay ──
graph.onTourStep = (info) => {
  if (info.step < 0) {
    tourOverlay.classList.remove('visible');
    return;
  }
  tourOverlay.innerHTML = `<div class="tour-text">${escapeHtml(info.text)}</div><div class="tour-sub">${escapeHtml(info.subText)}</div>`;
  tourOverlay.classList.add('visible');
};

// ── Hover tooltip ──
graph.onNodeHover = (path: string | null) => {
  if (!path) {
    hoverTooltip.classList.remove('visible');
    return;
  }
  const name = path.split('/').pop() || path;
  hoverTooltip.textContent = name;
  hoverTooltip.classList.add('visible');
};

// Track mouse position for tooltip
document.addEventListener('mousemove', (e) => {
  if (hoverTooltip.classList.contains('visible')) {
    hoverTooltip.style.left = (e.clientX + 14) + 'px';
    hoverTooltip.style.top = (e.clientY - 8) + 'px';
  }
});

// ── Tracking ──
let fileCount = 0;
let connectionCount = 0;
const fileNodes = new Map<string, FileNode>();
const edgesFrom = new Map<string, string[]>();
const edgesTo = new Map<string, string[]>();

function updateStats() {
  statFiles.textContent = `${fileCount} files`;
  statConnections.textContent = `${connectionCount} connections`;
  buildCounter.textContent = `${fileCount} files discovered`;
}

// ── WebSocket ──
function connectWebSocket() {
  const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${wsProtocol}//${location.host}/ws`;

  let ws: WebSocket;
  try {
    ws = new WebSocket(wsUrl);
  } catch {
    console.warn('WebSocket connection failed, running in standalone mode');
    return;
  }

  ws.onopen = () => {
    console.log('WebSocket connected');
  };

  ws.onmessage = (event) => {
    let msg: any;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    switch (msg.type) {
      case 'file-discovered': {
        const rawType: string = msg.data.type || getExt(msg.data.path);
        const file: FileNode = {
          path: msg.data.path,
          type: rawType.startsWith('.') ? rawType.slice(1) : rawType,
          size: msg.data.size,
          x: msg.data.x,
          y: msg.data.y,
          z: msg.data.z,
          cluster: msg.data.cluster,
          importance: msg.data.importance,
          dependents: msg.data.dependents,
          isEntry: msg.data.isEntry,
          lines: msg.data.lines,
        };
        graph.addParticle(file);
        fileNodes.set(file.path, file);
        fileCount++;
        updateStats();
        break;
      }

      case 'connection-found': {
        const from = msg.data.from;
        const to = msg.data.to;
        graph.addConnection(from, to);

        if (!edgesFrom.has(from)) edgesFrom.set(from, []);
        edgesFrom.get(from)!.push(to);
        if (!edgesTo.has(to)) edgesTo.set(to, []);
        edgesTo.get(to)!.push(from);

        connectionCount++;
        updateStats();
        break;
      }

      case 'scan-complete': {
        if (msg.data?.files && msg.data?.edges) {
          for (const f of msg.data.files) {
            const rawT: string = f.type || getExt(f.path);
            const file: FileNode = {
              path: f.path,
              type: rawT.startsWith('.') ? rawT.slice(1) : rawT,
              size: f.size,
              x: f.x,
              y: f.y,
              z: f.z,
              cluster: f.cluster,
              importance: f.importance,
              dependents: f.dependents,
              isEntry: f.isEntry,
              lines: f.lines,
            };
            if (!fileNodes.has(file.path)) {
              graph.addParticle(file);
              fileNodes.set(file.path, file);
              fileCount++;
            }
          }
          for (const [from, to] of msg.data.edges) {
            graph.addConnection(from, to);
            if (!edgesFrom.has(from)) edgesFrom.set(from, []);
            edgesFrom.get(from)!.push(to);
            if (!edgesTo.has(to)) edgesTo.set(to, []);
            edgesTo.get(to)!.push(from);
            connectionCount++;
          }
        }

        graph.setState('idle');
        updateStats();

        buildOverlay.classList.add('done');
        setTimeout(() => { buildOverlay.style.display = 'none'; }, 1000);

        const projStr = msg.data?.project || 'Project';
        if (msg.data?.project) {
          projectName.textContent = msg.data.project;
        }

        // Trigger start-here guidance after a short delay for positions to settle
        setTimeout(() => showStartHereGuidance(projStr), 1200);
        break;
      }

      case 'summary': {
        if (msg.data?.path && msg.data?.summary) {
          graph.setSummary(msg.data.path, msg.data.summary);
        }
        break;
      }
    }
  };

  ws.onclose = () => {
    console.log('WebSocket disconnected, reconnecting in 3s...');
    setTimeout(connectWebSocket, 3000);
  };
}

function getExt(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot >= 0 ? path.slice(dot + 1).toLowerCase() : 'unknown';
}

// ── Node click → sidebar ──
graph.onNodeClick = (path: string) => {
  const file = fileNodes.get(path);
  if (!file) return;

  graph.focusNode(path);
  openSidebar(path);
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Basic syntax highlighting for code preview
function highlightSyntax(code: string, ext: string): string {
  let escaped = escapeHtml(code);

  // Comments (single-line)
  escaped = escaped.replace(/(\/\/.*?)$/gm, '<span class="syn-comment">$1</span>');
  // Comments (# style for Python/YAML)
  if (ext === 'py' || ext === 'yaml' || ext === 'yml') {
    escaped = escaped.replace(/(#.*?)$/gm, '<span class="syn-comment">$1</span>');
  }

  // Strings (double-quoted)
  escaped = escaped.replace(/(&quot;.*?&quot;|".*?")/g, '<span class="syn-string">$1</span>');
  // Strings (single-quoted, but not in comments)
  escaped = escaped.replace(/(&#39;.*?&#39;|'[^']*?')/g, '<span class="syn-string">$1</span>');
  // Template literals
  escaped = escaped.replace(/(`[^`]*?`)/g, '<span class="syn-string">$1</span>');

  // Numbers
  escaped = escaped.replace(/\b(\d+\.?\d*)\b/g, '<span class="syn-number">$1</span>');

  // Keywords (JS/TS)
  const keywords = /\b(import|export|from|const|let|var|function|class|interface|type|return|if|else|for|while|switch|case|break|continue|new|this|async|await|try|catch|throw|extends|implements|default|true|false|null|undefined|void|typeof|instanceof|in|of|def|self|None|True|False|struct|enum|protocol|guard|print)\b/g;
  escaped = escaped.replace(keywords, '<span class="syn-keyword">$1</span>');

  // Types (capitalized words)
  escaped = escaped.replace(/\b([A-Z][a-zA-Z0-9]+)\b/g, '<span class="syn-type">$1</span>');

  return escaped;
}

async function fetchCodePreview(path: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.content) return null;
    // First 30 lines
    const lines = data.content.split('\n').slice(0, 30);
    return lines.join('\n');
  } catch {
    return null;
  }
}

function openSidebar(path: string) {
  const file = fileNodes.get(path);
  if (!file) return;

  const name = path.split('/').pop() || path;
  sidebarFilename.textContent = name;
  sidebarPath.textContent = path;

  // Meta chips (line count, file size)
  sidebarMetaRow.innerHTML = '';
  if (file.lines) {
    const chip = document.createElement('span');
    chip.className = 'meta-chip';
    chip.textContent = `${file.lines} lines`;
    sidebarMetaRow.appendChild(chip);
  }
  if (file.size) {
    const chip = document.createElement('span');
    chip.className = 'meta-chip';
    chip.textContent = formatFileSize(file.size);
    sidebarMetaRow.appendChild(chip);
  }
  const depCount = (edgesFrom.get(path)?.length || 0) + (edgesTo.get(path)?.length || 0);
  if (depCount > 0) {
    const chip = document.createElement('span');
    chip.className = 'meta-chip';
    chip.textContent = `${depCount} connections`;
    sidebarMetaRow.appendChild(chip);
  }

  // Impact radius count
  const impactCount = graph.getImpactCount();
  if (impactCount > 1) {
    const impactChip = document.createElement('span');
    impactChip.className = 'meta-chip impact-chip';
    impactChip.textContent = `Impact: ${impactCount} files affected`;
    sidebarMetaRow.appendChild(impactChip);
  }

  // Code preview — fetch async
  sidebarCode.textContent = 'Loading...';
  sidebarCodePreview.style.display = 'block';
  const ext = (file.type || getExt(path)).replace(/^\./, '');
  fetchCodePreview(path).then((code) => {
    if (code) {
      sidebarCode.innerHTML = highlightSyntax(code, ext);
    } else {
      sidebarCode.textContent = 'Preview not available';
    }
  });

  // Summary
  const summary = graph.getSummary(path);
  sidebarSummaryText.textContent = summary || 'No summary available.';

  // Imports (dependencies)
  sidebarDepsList.innerHTML = '';
  const deps = edgesFrom.get(path) || [];
  for (const dep of deps) {
    const li = document.createElement('li');
    li.textContent = dep.split('/').pop() || dep;
    li.title = dep;
    li.addEventListener('click', () => {
      graph.focusNode(dep);
      openSidebar(dep);
    });
    sidebarDepsList.appendChild(li);
  }
  if (deps.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'None';
    li.style.color = '#2a3a4a';
    li.style.cursor = 'default';
    sidebarDepsList.appendChild(li);
  }

  // Used By (dependents)
  sidebarDependentsList.innerHTML = '';
  const dependents = edgesTo.get(path) || [];
  for (const dep of dependents) {
    const li = document.createElement('li');
    li.textContent = dep.split('/').pop() || dep;
    li.title = dep;
    li.addEventListener('click', () => {
      graph.focusNode(dep);
      openSidebar(dep);
    });
    sidebarDependentsList.appendChild(li);
  }
  if (dependents.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'None';
    li.style.color = '#2a3a4a';
    li.style.cursor = 'default';
    sidebarDependentsList.appendChild(li);
  }

  sidebar.classList.remove('hidden');
}

// ── Search (Cmd+K) ──
function openSearch() {
  searchOverlay.classList.remove('hidden');
  searchInput.value = '';
  searchResults.innerHTML = '';
  searchInput.focus();
}

function closeSearch() {
  searchOverlay.classList.add('hidden');
}

function updateSearchResults() {
  const query = searchInput.value.toLowerCase().trim();
  searchResults.innerHTML = '';
  if (!query) return;

  const paths = graph.getNodePaths();
  const matches = paths.filter(p => p.toLowerCase().includes(query)).slice(0, 20);

  for (const path of matches) {
    const li = document.createElement('li');
    li.textContent = path;
    li.addEventListener('click', () => {
      closeSearch();
      graph.focusNode(path);
      openSidebar(path);
    });
    searchResults.appendChild(li);
  }
}

// ── View mode toggles ──
viewModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode as ViewMode;
    viewModeButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    graph.setViewMode(mode);
  });
});

// ── Event listeners ──

// Controls
btnTour.addEventListener('click', () => graph.startTour());
btnScreenshot.addEventListener('click', () => graph.screenshot());
btnReset.addEventListener('click', () => graph.resetCamera());

// Sidebar
sidebarClose.addEventListener('click', () => {
  sidebar.classList.add('hidden');
  graph.clearFocus();
});

// Search
searchInput.addEventListener('input', updateSearchResults);
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSearch();
  if (e.key === 'Enter') {
    const first = searchResults.querySelector('li') as HTMLElement | null;
    if (first) first.click();
  }
});
searchOverlay.addEventListener('click', (e) => {
  if (e.target === searchOverlay) closeSearch();
});

// Global keyboard shortcuts
document.addEventListener('keydown', (e) => {
  // Cmd+K or Ctrl+K → search
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    if (searchOverlay.classList.contains('hidden')) {
      openSearch();
    } else {
      closeSearch();
    }
  }
  // Escape → close panels
  if (e.key === 'Escape') {
    if (!searchOverlay.classList.contains('hidden')) {
      closeSearch();
    } else if (!sidebar.classList.contains('hidden')) {
      sidebar.classList.add('hidden');
      graph.clearFocus();
    }
  }
});

// ── Floating cluster labels (updated via 3D-to-screen projection) ──
const labelDivs: HTMLDivElement[] = [];
let labelsInitialized = false;

function initClusterLabels(labels: ClusterLabel[]) {
  clusterLabelsContainer.innerHTML = '';
  labelDivs.length = 0;
  for (const label of labels) {
    const div = document.createElement('div');
    div.className = 'cluster-label';
    div.innerHTML = `${escapeHtml(label.name)} <span class="cl-count">(${label.fileCount})</span>`;
    clusterLabelsContainer.appendChild(div);
    labelDivs.push(div);
  }
  labelsInitialized = true;
}

function updateClusterLabelPositions() {
  const labels = graph.getClusterLabels();
  if (!labelsInitialized || labelDivs.length !== labels.length) {
    initClusterLabels(labels);
  }

  const camera = graph.getCamera();
  const w = window.innerWidth;
  const h = window.innerHeight;
  const camPos = camera.position;

  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    const div = labelDivs[i];

    const vec = new THREE.Vector3(label.cx, label.cy, label.cz);
    const dist = vec.distanceTo(camPos);

    // Project to screen
    vec.project(camera);

    // Check if behind camera
    if (vec.z > 1) {
      div.style.opacity = '0';
      continue;
    }

    const x = (vec.x * 0.5 + 0.5) * w;
    const y = (-vec.y * 0.5 + 0.5) * h;

    // Fade based on distance: bright when close, dim when far
    const maxDist = 200;
    const minDist = 20;
    const distFade = Math.max(0.1, 1 - Math.max(0, dist - minDist) / (maxDist - minDist));

    div.style.left = x + 'px';
    div.style.top = y + 'px';
    div.style.opacity = String(distFade);
  }
}

// Throttle label updates: every ~60ms via rAF
let labelFrameCount = 0;
function labelUpdateLoop() {
  requestAnimationFrame(labelUpdateLoop);
  labelFrameCount++;
  if (labelFrameCount % 4 === 0 && fileCount > 0) {
    updateClusterLabelPositions();
  }
}
labelUpdateLoop();

// ── Start-here guidance ──
function showStartHereGuidance(projectNameStr: string) {
  const mostImportant = graph.getMostImportantNode();
  if (!mostImportant) return;

  const fileName = mostImportant.path.split('/').pop() || mostImportant.path;

  // Fly to the most important file
  graph.focusNode(mostImportant.path);

  // Show start-here annotation
  startHereAnnotation.innerHTML = `<div class="sha-title">Start here — ${escapeHtml(fileName)}</div><div class="sha-sub">${mostImportant.dependents} files depend on it. This is the most connected file.</div>`;
  startHereAnnotation.classList.add('visible');

  // After 4 seconds, zoom back and show overview
  setTimeout(() => {
    graph.clearFocus();
    graph.resetCamera();

    // Count folders
    const folders = new Set<string>();
    for (const path of graph.getNodePaths()) {
      const parts = path.split('/');
      if (parts.length > 1) folders.add(parts.slice(0, -1).join('/'));
    }

    startHereAnnotation.innerHTML = `<div class="sha-title">${escapeHtml(projectNameStr)}</div><div class="sha-sub">${fileCount} files in ${folders.size} folders. Click any file to explore.</div>`;

    // Fade out after another 4 seconds
    setTimeout(() => {
      startHereAnnotation.classList.remove('visible');
    }, 4000);
  }, 4000);
}

// ── Initialize ──
connectWebSocket();

// If no WS data after 5s, hide build overlay (standalone mode)
setTimeout(() => {
  if (fileCount === 0) {
    buildOverlay.classList.add('done');
    setTimeout(() => { buildOverlay.style.display = 'none'; }, 1000);
  }
}, 5000);
