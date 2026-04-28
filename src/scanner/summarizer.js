const OLLAMA_URL = 'http://localhost:11434';

async function checkOllama() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.models || [];
  } catch {
    return null;
  }
}

async function selectModel(preferredModel) {
  const models = await checkOllama();
  if (!models) throw new Error('Ollama not running');

  if (preferredModel) {
    const found = models.find(m => m.name.startsWith(preferredModel));
    if (found) return found.name;
  }

  const preferred = ['qwen2.5-coder', 'codellama', 'deepseek-coder', 'llama3.2', 'llama3', 'mistral'];
  for (const pref of preferred) {
    const found = models.find(m => m.name.includes(pref));
    if (found) return found.name;
  }

  if (models.length > 0) return models[0].name;
  throw new Error('No Ollama models found. Run: ollama pull llama3.2');
}

async function summarizeFiles(files, cacheDir, preferredModel, onSummary) {
  const fs = require('node:fs');
  const path = require('node:path');

  const modelName = await selectModel(preferredModel);
  console.log(`  Summarizing with ${modelName}...`);

  const summaryFile = path.join(cacheDir, 'summaries.json');
  let cached = {};
  try { cached = JSON.parse(fs.readFileSync(summaryFile, 'utf8')); } catch {}

  // Separate cached vs uncached files
  const uncached = [];
  for (const file of files) {
    if (cached[file.relativePath]?.hash === file.hash) {
      onSummary(file.relativePath, cached[file.relativePath].summary);
    } else {
      uncached.push(file);
    }
  }

  const total = uncached.length;
  if (total === 0) {
    console.log(`  Summaries complete: ${files.length}/${files.length} (all cached)`);
    return;
  }

  console.log(`  ${files.length - total} cached, ${total} to summarize...`);

  const CONCURRENCY = 5;
  let completed = 0;

  async function summarizeOne(file) {
    const content = file.content.slice(0, 3000);
    try {
      const res = await fetch(`${OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          prompt: `Summarize what this file does in 1-2 sentences for a non-technical person. Be specific about what it handles.\n\nFile: ${file.relativePath}\n\n${content}`,
          stream: false,
        }),
      });

      const data = await res.json();
      const summary = data.response?.trim() || 'No summary available';
      cached[file.relativePath] = { summary, hash: file.hash };
      onSummary(file.relativePath, summary);
    } catch {
      // Skip failed summarizations
    }

    completed++;
    if (completed % 25 === 0 || completed === total) {
      console.log(`  Summaries: ${completed}/${total}`);
      fs.writeFileSync(summaryFile, JSON.stringify(cached, null, 2));
    }
  }

  // Process in concurrent batches
  let i = 0;
  while (i < uncached.length) {
    const batch = uncached.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(file => summarizeOne(file)));
    i += CONCURRENCY;
  }

  fs.writeFileSync(summaryFile, JSON.stringify(cached, null, 2));
  console.log(`  Summaries complete: ${files.length}/${files.length}`);
}

module.exports = { checkOllama, selectModel, summarizeFiles };
