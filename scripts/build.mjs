import esbuild from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

await mkdir(distDir, { recursive: true });

// 1. Bundle UI into single self-contained HTML
const uiResult = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'ui', 'app.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  write: false,
});

const css = await readFile(path.join(rootDir, 'src', 'ui', 'styles.css'), 'utf8');
const template = await readFile(path.join(rootDir, 'src', 'ui', 'template.html'), 'utf8');
const html = template
  .replace('/*__INLINE_CSS__*/', () => css)
  .replace('/*__INLINE_JS__*/', () => uiResult.outputFiles[0].text);

await writeFile(path.join(distDir, 'app.html'), html, 'utf8');
console.log(`Built dist/app.html (${html.length} bytes)`);

// 2. Bundle MCP server so end-users do not need npm install
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'server.mjs')],
  outfile: path.join(distDir, 'server.mjs'),
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
console.log('Built dist/server.mjs');
