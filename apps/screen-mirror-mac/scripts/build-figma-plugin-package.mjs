import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginRoot = path.resolve(appRoot, '../figma-plugin');
execFileSync(process.execPath, [path.join(pluginRoot, 'build.mjs')], { cwd: pluginRoot, stdio: 'inherit' });
const zip = new JSZip();
for (const name of ['manifest.json', 'dist/code.js', 'dist/ui.html']) {
  zip.file(name, await readFile(path.join(pluginRoot, name)));
}
const output = path.join(appRoot, 'src/renderer/public/figma-plugin.zip');
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`[figma-plugin] ${output}`);
