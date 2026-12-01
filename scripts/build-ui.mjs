import esbuild from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const jsResult = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'ui', 'app.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  write: false,
});

const css = await readFile(path.join(rootDir, 'src', 'ui', 'styles.css'), 'utf8');
const template = await readFile(path.join(rootDir, 'src', 'ui', 'template.html'), 'utf8');
const jsCode = jsResult.outputFiles[0].text;

const html = template
  .replace('/*__INLINE_CSS__*/', () => css)
  .replace('/*__INLINE_JS__*/', () => jsCode);

const distDir = path.join(rootDir, 'dist');
await mkdir(distDir, { recursive: true });
await writeFile(path.join(distDir, 'app.html'), html, 'utf8');
console.log(`Built ${path.join(distDir, 'app.html')} (${html.length} bytes)`);
