const path = require('node:path');

function parseImports(code, extension) {
  switch (extension) {
    case '.js': case '.jsx': case '.ts': case '.tsx': case '.mjs': case '.cjs':
      return parseJsImports(code);
    case '.py':
      return parsePythonImports(code);
    case '.go':
      return parseGoImports(code);
    case '.rs':
      return parseRustImports(code);
    default:
      return [];
  }
}

function parseJsImports(code) {
  const imports = [];
  const esmRegex = /(?:import\s+(?:[\w{},*\s]+\s+from\s+)?['"])([^'"]+)['"]/g;
  let match;
  while ((match = esmRegex.exec(code)) !== null) {
    imports.push(match[1]);
  }
  const cjsRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((match = cjsRegex.exec(code)) !== null) {
    imports.push(match[1]);
  }
  return [...new Set(imports.filter(i => i.startsWith('.') || i.startsWith('/')))];
}

function parsePythonImports(code) {
  const imports = [];
  const fromRelRegex = /from\s+(\.[\w.]*)\s+import/g;
  let match;
  while ((match = fromRelRegex.exec(code)) !== null) {
    imports.push(match[1]);
  }
  const fromAbsRegex = /from\s+([a-zA-Z_][\w.]+)\s+import/g;
  while ((match = fromAbsRegex.exec(code)) !== null) {
    const mod = match[1];
    if (mod.includes('.')) imports.push(mod);
  }
  return [...new Set(imports)];
}

function parseGoImports(code) {
  const imports = [];
  const regex = /["']([^"']+)["']/g;
  const importBlock = code.match(/import\s*\([\s\S]*?\)/g) || [];
  const singleImport = code.match(/import\s+["'][^"']+["']/g) || [];
  for (const block of [...importBlock, ...singleImport]) {
    let match;
    while ((match = regex.exec(block)) !== null) {
      const imp = match[1];
      if (!imp.startsWith('fmt') && !imp.startsWith('os') && imp.includes('/')) {
        imports.push(imp);
      }
    }
  }
  return [...new Set(imports)];
}

function parseRustImports(code) {
  const imports = [];
  const regex = /use\s+(crate::[^\s;]+)/g;
  let match;
  while ((match = regex.exec(code)) !== null) {
    imports.push(match[1]);
  }
  return [...new Set(imports)];
}

function resolveImports(importStr, fromFile, allFiles) {
  const fromDir = path.dirname(fromFile);
  const resolved = [];
  let target = path.join(fromDir, importStr).replace(/\\/g, '/');
  if (target.startsWith('./')) target = target.slice(2);

  const filePaths = allFiles.map(f => f.relativePath);
  const extensions = ['', '.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '/index.ts', '/index.js', '/index.tsx'];
  for (const ext of extensions) {
    const candidate = target + ext;
    if (filePaths.includes(candidate)) {
      resolved.push(candidate);
      break;
    }
  }
  return resolved;
}

function buildDependencyGraph(files, onEvent = null) {
  const edges = [];
  for (const file of files) {
    const imports = parseImports(file.content, file.extension);
    for (const imp of imports) {
      const resolved = resolveImports(imp, file.relativePath, files);
      for (const target of resolved) {
        edges.push({ from: file.relativePath, to: target });
        if (onEvent) {
          onEvent({ type: 'connection-found', from: file.relativePath, to: target });
        }
      }
    }
  }
  return edges;
}

module.exports = { parseImports, resolveImports, buildDependencyGraph };
