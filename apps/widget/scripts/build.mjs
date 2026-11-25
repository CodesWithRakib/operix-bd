import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');
const outFile = resolve(rootDir, 'dist/widget.iife.js');
const webPublicFile = resolve(rootDir, '../web/public/widget.js');

mkdirSync(dirname(outFile), { recursive: true });
mkdirSync(dirname(webPublicFile), { recursive: true });

await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/index.ts')],
  outfile: outFile,
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  loader: {
    '.css': 'text',
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const bundleBytes = readFileSync(outFile);
const gzipBytes = gzipSync(bundleBytes).byteLength;
const maxGzipBytes = 35 * 1024;

copyFileSync(outFile, webPublicFile);

console.log(
  `Built apps/widget/dist/widget.iife.js (${bundleBytes.byteLength} B raw, ${gzipBytes} B gzipped, limit ${maxGzipBytes} B)`,
);

if (gzipBytes > maxGzipBytes) {
  throw new Error(
    `Widget bundle exceeds 35 KB gzipped budget (${gzipBytes} > ${maxGzipBytes} bytes).`,
  );
}
