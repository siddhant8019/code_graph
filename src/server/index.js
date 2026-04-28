const express = require('express');
const { WebSocketServer } = require('ws');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { scanFileTree } = require('../scanner/file-tree.js');
const { buildDependencyGraph } = require('../scanner/dependency-parser.js');
const { computeLayout } = require('../scanner/layout.js');

async function startServer(options) {
  const { targetPath, port, autoOpen, enableChat, enableSummarize, model } = options;
  const app = express();
  const server = http.createServer(app);
  // Mount WebSocket on /ws path to match frontend
  const wss = new WebSocketServer({ server, path: '/ws' });

  const cacheDir = path.join(targetPath, '.code_graph');
  fs.mkdirSync(cacheDir, { recursive: true });

  const projectName = path.basename(targetPath);

  // Serve frontend
  const frontendDir = path.join(__dirname, '..', 'frontend');
  const distDir = path.join(frontendDir, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
  } else {
    app.use(express.static(frontendDir));
  }

  app.use(express.json());

  let graphData = null;
  let summaries = {};
  let scanComplete = false;

  app.get('/api/graph', (req, res) => {
    if (!graphData) return res.status(202).json({ status: 'scanning' });
    res.json({ graph: graphData, summaries });
  });

  app.get('/api/file', (req, res) => {
    const filePath = req.query.path;
    if (!filePath) return res.status(400).json({ error: 'path required' });
    const fullPath = path.join(targetPath, filePath);
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'not found' });
    const content = fs.readFileSync(fullPath, 'utf8');
    res.json({ path: filePath, content, summary: summaries[filePath] || null });
  });

  if (enableChat) {
    try {
      const { setupChat } = require('./chat.js');
      setupChat(app, { targetPath, graphData: () => graphData, summaries: () => summaries, model });
    } catch {}
  }

  // Convert graph data to the format the frontend expects
  function makeClientGraph(graph) {
    const files = graph.nodes.map(n => ({
      path: n.id,
      type: n.extension,
      size: n.size,
      x: n.x,
      y: n.y,
      z: n.z,
      cluster: n.directory,
      importance: n.importance,
      dependents: n.dependents,
      isEntry: n.isEntry,
      color: n.color,
      lines: n.lines,
    }));
    const edges = graph.edges.map(e => [e.from, e.to]);
    return { files, edges, project: projectName };
  }

  wss.on('connection', (ws) => {
    if (scanComplete && graphData) {
      ws.send(JSON.stringify({
        type: 'scan-complete',
        data: makeClientGraph(graphData),
      }));
      return;
    }
  });

  function broadcast(data) {
    const msg = JSON.stringify(data);
    wss.clients.forEach(client => {
      if (client.readyState === 1) client.send(msg);
    });
  }

  console.log(`  Scanning ${targetPath}...`);

  const cachedGraph = path.join(cacheDir, 'graph.json');
  if (fs.existsSync(cachedGraph)) {
    graphData = JSON.parse(fs.readFileSync(cachedGraph, 'utf8'));
    scanComplete = true;
    console.log(`  Loaded cached graph (${graphData.nodes.length} files)`);
    setTimeout(() => {
      broadcast({ type: 'scan-complete', data: makeClientGraph(graphData) });
    }, 100);
  } else {
    setImmediate(async () => {
      try {
        const files = await scanFileTree(targetPath, (event) => {
          // Transform file-discovered event to frontend format
          broadcast({
            type: 'file-discovered',
            data: {
              path: event.file.relativePath,
              type: event.file.extension,
              size: event.file.size,
              cluster: event.file.directory,
            },
          });
        });
        console.log(`  Found ${files.length} files`);

        const edges = buildDependencyGraph(files, (event) => {
          broadcast({
            type: 'connection-found',
            data: { from: event.from, to: event.to },
          });
        });
        console.log(`  Found ${edges.length} dependencies`);

        graphData = computeLayout(files, edges);
        scanComplete = true;

        fs.writeFileSync(cachedGraph, JSON.stringify(graphData));
        broadcast({ type: 'scan-complete', data: makeClientGraph(graphData) });
        console.log(`  Graph ready: ${graphData.nodes.length} nodes, ${graphData.edges.length} edges, ${graphData.clusters.length} clusters`);

        if (enableSummarize) {
          try {
            const { summarizeFiles } = require('../scanner/summarizer.js');
            summarizeFiles(files, cacheDir, model, (filePath, summary) => {
              summaries[filePath] = summary;
              broadcast({ type: 'summary', data: { path: filePath, summary } });
            }).catch(() => {
              console.log('  Ollama not available — skipping summaries');
            });
          } catch {}
        }
      } catch (err) {
        console.error('  Scan error:', err.message);
        broadcast({ type: 'scan-error', error: err.message });
      }
    });
  }

  server.listen(port, () => {
    console.log(`  Server running at http://localhost:${port}\n`);
    if (autoOpen) {
      import('open').then(({ default: open }) => open(`http://localhost:${port}`)).catch(() => {});
    }
  });
}

module.exports = { startServer };
