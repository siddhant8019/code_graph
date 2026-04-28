const OLLAMA_URL = 'http://localhost:11434';

function setupChat(app, context) {
  const { selectModel } = require('../scanner/summarizer.js');

  app.post('/api/chat', async (req, res) => {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'message required' });

    const graph = context.graphData();
    const summaries = context.summaries();

    if (!graph) return res.status(202).json({ error: 'Graph not ready yet' });

    try {
      const modelName = await selectModel(context.model);

      const relevantFiles = findRelevantFiles(message, graph.nodes, summaries);

      const fileContext = relevantFiles
        .slice(0, 10)
        .map(f => {
          const summary = summaries[f.id] || '';
          return `File: ${f.id}\nSummary: ${summary}\nImportance: ${f.dependents} files depend on this`;
        })
        .join('\n\n');

      const overview = `This project has ${graph.nodes.length} files in ${graph.clusters.length} modules: ${graph.clusters.map(c => c.name).join(', ')}.`;

      const prompt = `You are CodeGraph, an AI that helps people understand their codebase. The user is non-technical — explain in plain English. When referencing files, always use their full path so the UI can highlight them.

Project overview: ${overview}

Relevant files:
${fileContext}

User question: ${message}`;

      const ollamaRes = await fetch(`${OLLAMA_URL}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          prompt,
          stream: false,
        }),
      });

      const data = await ollamaRes.json();
      const answer = data.response?.trim() || 'Sorry, I could not generate a response.';

      const mentionedFiles = graph.nodes
        .filter(n => answer.includes(n.id))
        .map(n => n.id);

      res.json({ answer, highlightFiles: mentionedFiles });
    } catch (err) {
      res.status(500).json({
        error: 'Chat unavailable. Is Ollama running?',
        detail: err.message,
      });
    }
  });
}

function findRelevantFiles(question, nodes, summaries) {
  const words = question.toLowerCase().split(/\s+/).filter(w => w.length > 2);

  const scored = nodes.map(node => {
    let score = 0;
    const id = node.id.toLowerCase();
    const summary = (summaries[node.id] || '').toLowerCase();

    for (const word of words) {
      if (id.includes(word)) score += 3;
      if (summary.includes(word)) score += 2;
    }

    score += node.importance * 0.5;

    return { ...node, score };
  });

  return scored.filter(n => n.score > 0).sort((a, b) => b.score - a.score);
}

module.exports = { setupChat };
