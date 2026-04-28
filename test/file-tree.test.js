const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { scanFileTree } = require('../src/scanner/file-tree.js');

function makeTempProject() {
  const dir = path.join(os.tmpdir(), 'code_graph-test-' + Date.now());
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'node_modules/foo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("hi")');
  fs.writeFileSync(path.join(dir, 'src/app.ts'), 'export const app = 1');
  fs.writeFileSync(path.join(dir, 'src/utils.ts'), 'export function foo() {}');
  fs.writeFileSync(path.join(dir, 'node_modules/foo/index.js'), 'module.exports = {}');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/');
  return dir;
}

describe('file-tree', () => {
  test('scans files and returns tree', async () => {
    const dir = makeTempProject();
    const files = await scanFileTree(dir);
    const paths = files.map(f => f.relativePath);
    assert.ok(paths.includes('index.js'));
    assert.ok(paths.includes('src/app.ts'));
    assert.ok(paths.includes('src/utils.ts'));
  });

  test('respects gitignore — excludes node_modules', async () => {
    const dir = makeTempProject();
    const files = await scanFileTree(dir);
    const paths = files.map(f => f.relativePath);
    assert.ok(!paths.some(p => p.includes('node_modules')));
  });

  test('returns file metadata', async () => {
    const dir = makeTempProject();
    const files = await scanFileTree(dir);
    const indexFile = files.find(f => f.relativePath === 'index.js');
    assert.ok(indexFile);
    assert.ok(indexFile.extension === '.js');
    assert.ok(typeof indexFile.size === 'number');
    assert.ok(typeof indexFile.directory === 'string');
  });

  test('emits events via callback', async () => {
    const dir = makeTempProject();
    const events = [];
    await scanFileTree(dir, (event) => events.push(event));
    assert.ok(events.length >= 3);
    assert.strictEqual(events[0].type, 'file-discovered');
  });
});
