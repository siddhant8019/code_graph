const { test, describe } = require('node:test');
const assert = require('node:assert');

const { parseImports } = require('../src/scanner/dependency-parser.js');

describe('dependency-parser', () => {
  test('parses ES module imports', () => {
    const code = `
import { foo } from './utils';
import bar from '../lib/bar';
import * as baz from './baz.js';
`;
    const imports = parseImports(code, '.ts');
    assert.deepStrictEqual(imports, ['./utils', '../lib/bar', './baz.js']);
  });

  test('parses CommonJS require', () => {
    const code = `
const fs = require('node:fs');
const { foo } = require('./helpers');
const bar = require('../config');
`;
    const imports = parseImports(code, '.js');
    assert.ok(imports.includes('./helpers'));
    assert.ok(imports.includes('../config'));
    assert.ok(!imports.includes('node:fs'));
  });

  test('parses Python imports', () => {
    const code = `
import os
from .models import User
from ..utils import helpers
from app.services import auth
`;
    const imports = parseImports(code, '.py');
    assert.ok(imports.includes('.models'));
    assert.ok(imports.includes('..utils'));
    assert.ok(imports.includes('app.services'));
    assert.ok(!imports.includes('os'));
  });

  test('returns empty array for unknown extensions', () => {
    const imports = parseImports('hello world', '.md');
    assert.deepStrictEqual(imports, []);
  });

  test('resolveImports maps import strings to file paths', () => {
    const { resolveImports } = require('../src/scanner/dependency-parser.js');
    const files = [
      { relativePath: 'src/utils.ts' },
      { relativePath: 'src/app.ts' },
      { relativePath: 'lib/bar.ts' },
    ];
    const resolved = resolveImports('./utils', 'src/app.ts', files);
    assert.ok(resolved.includes('src/utils.ts'));
  });
});
