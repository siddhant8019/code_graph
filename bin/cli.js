#!/usr/bin/env node

const { Command } = require('commander');
const path = require('node:path');
const fs = require('node:fs');

const program = new Command();

program
  .name('code_graph')
  .description('3D interactive knowledge graph for any codebase')
  .version('1.0.0')
  .argument('[path]', 'Path to codebase', '.')
  .option('--port <number>', 'Server port', '3333')
  .option('--no-open', 'Do not auto-open browser')
  .option('--no-chat', 'Disable chat features')
  .option('--no-summarize', 'Skip Ollama summarization')
  .option('--model <name>', 'Ollama model to use')
  .option('--rescan', 'Force re-scan (clear cache)')
  .action(async (targetPath, options) => {
    const absPath = path.resolve(targetPath);

    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
      console.error(`  Error: "${absPath}" is not a directory`);
      process.exit(1);
    }

    console.log(`\n  code_graph v${program.version()}\n`);

    if (options.rescan) {
      const cacheDir = path.join(absPath, '.code_graph');
      if (fs.existsSync(cacheDir)) {
        fs.rmSync(cacheDir, { recursive: true });
        console.log('  Cleared cache.');
      }
    }

    const { startServer } = require('../src/server/index.js');
    await startServer({
      targetPath: absPath,
      port: parseInt(options.port),
      autoOpen: options.open !== false,
      enableChat: options.chat !== false,
      enableSummarize: options.summarize !== false,
      model: options.model || null,
    });
  });

program.parse();
