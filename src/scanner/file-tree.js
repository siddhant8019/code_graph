const fs = require('node:fs');
const path = require('node:path');
const ignore = require('ignore');
const crypto = require('node:crypto');

const ALWAYS_SKIP = new Set([
  '.git', 'node_modules', '.next', '.nuxt', '__pycache__',
  '.venv', 'venv', 'dist', 'build', '.code_graph', '.DS_Store',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml',
]);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.svg', '.webp',
  '.woff', '.woff2', '.ttf', '.eot', '.mp3', '.mp4', '.wav',
  '.zip', '.tar', '.gz', '.pdf', '.exe', '.dll', '.so', '.dylib',
]);

async function scanFileTree(rootPath, onEvent = null) {
  const files = [];
  const ig = ignore();

  const gitignorePath = path.join(rootPath, '.gitignore');
  if (fs.existsSync(gitignorePath)) {
    ig.add(fs.readFileSync(gitignorePath, 'utf8'));
  }

  function walk(dir, relativeDir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const name = entry.name;
      const relativePath = relativeDir ? `${relativeDir}/${name}` : name;

      if (ALWAYS_SKIP.has(name)) continue;
      if (ig.ignores(relativePath)) continue;

      const fullPath = path.join(dir, name);

      if (entry.isDirectory()) {
        walk(fullPath, relativePath);
      } else if (entry.isFile()) {
        const ext = path.extname(name).toLowerCase();
        if (BINARY_EXTENSIONS.has(ext)) continue;

        const stat = fs.statSync(fullPath);
        if (stat.size > 1_000_000) continue;

        const content = fs.readFileSync(fullPath, 'utf8');
        const hash = crypto.createHash('md5').update(content).digest('hex');

        const fileInfo = {
          relativePath,
          fullPath,
          directory: relativeDir || '.',
          extension: ext,
          size: stat.size,
          lines: content.split('\n').length,
          hash,
          content,
        };

        files.push(fileInfo);

        if (onEvent) {
          onEvent({
            type: 'file-discovered',
            file: {
              relativePath,
              directory: relativeDir || '.',
              extension: ext,
              size: stat.size,
              lines: content.split('\n').length,
            },
          });
        }
      }
    }
  }

  walk(rootPath, '');
  return files;
}

module.exports = { scanFileTree };
