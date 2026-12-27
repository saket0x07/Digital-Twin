import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// shortcut: esbuild-wasm avoids native binary EACCES on NTFS/fuseblk mounts; swap to native esbuild/vite on ext4 if needed
import * as esbuild from 'esbuild-wasm';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(rootDir, 'dist');
const shouldPackage = process.argv.includes('--package');
const apiUrl = process.env.DT_API_URL || 'http://localhost:8000';
const webUrl = process.env.DT_WEB_URL || 'http://localhost:3000';
const isProd = process.env.DT_PROD === '1' || !webUrl.includes('localhost');

await rm(distDir, { recursive: true, force: true });
await mkdir(path.join(distDir, 'icons'), { recursive: true });

await esbuild.build({
  entryPoints: {
    sidepanel: path.join(rootDir, 'src/sidepanel/main.tsx'),
    background: path.join(rootDir, 'src/background/service-worker.ts'),
  },
  outdir: distDir,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome120',
  sourcemap: !isProd,
  define: {
    __DT_API_URL__: JSON.stringify(apiUrl),
    __DT_WEB_URL__: JSON.stringify(webUrl),
  },
});

await esbuild.build({
  entryPoints: {
    content: path.join(rootDir, 'src/content/index.ts'),
    'dashboard-bridge': path.join(rootDir, 'src/content/dashboard-bridge.ts'),
  },
  outdir: distDir,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  sourcemap: !isProd,
  define: {
    __DT_API_URL__: JSON.stringify(apiUrl),
    __DT_WEB_URL__: JSON.stringify(webUrl),
  },
});

const manifest = JSON.parse(await readFile(path.join(rootDir, 'manifest.json'), 'utf8'));
if (isProd) {
  manifest.host_permissions = manifest.host_permissions.filter((u) => !u.includes('localhost'));
  manifest.externally_connectable.matches = [
    ...manifest.externally_connectable.matches.filter((u) => !u.includes('localhost')),
    `${webUrl.replace(/\/$/, '')}/*`,
  ];
}
await writeFile(path.join(distDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

await Promise.all([
  copyFile(path.join(rootDir, 'src/sidepanel/index.html'), path.join(distDir, 'sidepanel.html')),
  copyFile(path.join(rootDir, 'src/sidepanel/styles.css'), path.join(distDir, 'sidepanel.css')),
  copyFile(path.join(rootDir, 'assets/icon-16.png'), path.join(distDir, 'icons/icon-16.png')),
  copyFile(path.join(rootDir, 'assets/icon-48.png'), path.join(distDir, 'icons/icon-48.png')),
  copyFile(path.join(rootDir, 'assets/icon-128.png'), path.join(distDir, 'icons/icon-128.png')),
]);

console.log(`Built extension into ${distDir} (api=${apiUrl}, web=${webUrl}, prod=${isProd})`);

if (shouldPackage) {
  const zipPath = path.join(rootDir, `digital-twin-v${manifest.version}.zip`);
  execFileSync('python3', [
    '-c',
    `import shutil, sys; shutil.make_archive(sys.argv[1].removesuffix('.zip'), 'zip', sys.argv[2])`,
    zipPath,
    distDir,
  ]);
  console.log(`Packaged extension archive at ${zipPath}`);
}
