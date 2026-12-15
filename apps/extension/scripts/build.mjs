import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// shortcut: esbuild-wasm avoids native binary EACCES on NTFS/fuseblk mounts; swap to native esbuild/vite on ext4 if needed
import * as esbuild from 'esbuild-wasm';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');

await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });

await esbuild.build({
  entryPoints: {
    sidepanel: path.join(rootDir, 'src/sidepanel/main.tsx'),
    background: path.join(rootDir, 'src/background/service-worker.ts'),
    content: path.join(rootDir, 'src/content/index.ts'),
  },
  outdir: distDir,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome120',
  sourcemap: true,
});

await Promise.all([
  copyFile(path.join(rootDir, 'manifest.json'), path.join(distDir, 'manifest.json')),
  copyFile(path.join(rootDir, 'src/sidepanel/index.html'), path.join(distDir, 'sidepanel.html')),
  copyFile(path.join(rootDir, 'src/sidepanel/styles.css'), path.join(distDir, 'sidepanel.css')),
]);

console.log(`Built extension into ${distDir}`);
