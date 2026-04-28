# code_graph

> 3D interactive knowledge graph for any codebase.

Point it at any project. Watch your codebase build itself into a JARVIS-style 3D particle graph. Files are particles, imports are connections, directories are clusters. Explore visually.

## Install

```bash
git clone https://github.com/siddhant8019/code_graph.git
cd code_graph
npm install
```

This installs server dependencies and builds the frontend in one step.

## Usage

```bash
node bin/cli.js ~/your-project
```

Or, if you install it globally (`npm install -g .`):

```bash
code_graph ~/your-project
```

A browser window opens and your codebase assembles on screen as a 3D knowledge graph.

## What you'll see

- **Build animation** — watch particles spawn and connections form as your code is scanned
- **3D knowledge graph** — files are particles, imports are connections, directories are clusters
- **Click to explore** — click any file node to see details, dependencies, and code preview
- **Guided tour** — auto-fly through your codebase clusters
- **View modes** — switch between folder view, file type view, and dependency-only view
- **Search** — `Cmd+K` to find any file instantly
- **Screenshot** — one-click capture for sharing

## Options

```bash
code_graph ~/project                # Scan and open
code_graph ~/project --no-open      # Don't auto-open browser
code_graph ~/project --no-summarize # Skip AI summaries
code_graph ~/project --port 4000    # Custom port
code_graph ~/project --rescan       # Clear cache and re-scan
```

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| `Cmd+K` | Search files |
| `Escape` | Close sidebar / zoom out |

## Supported languages

Import/dependency parsing for: JavaScript, TypeScript, Python, Go, Rust. More coming.

The visual graph works for ANY language — it just won't show dependency connections for unsupported ones.

## How it works

1. Scans your codebase (respects `.gitignore`)
2. Parses imports to build a dependency graph
3. Computes hierarchical 3D layout reflecting actual project structure
4. Streams scan events to browser via WebSocket
5. Three.js renders the particle graph with JARVIS-style visuals

## Requirements

- Node.js 18+
- Modern browser with WebGL

## Development

```bash
npm run dev -- ~/some-project   # Run the CLI directly
npm run build                   # Rebuild the frontend
npm test                        # Run unit tests
```

## Acknowledgements

`code_graph` is a fork of [`codeorb`](https://github.com/ethanplusai/codeorb) by Ethan Rogers, with modifications and ongoing development. Released under the same MIT license.

## License

MIT — see [`LICENSE`](./LICENSE).
