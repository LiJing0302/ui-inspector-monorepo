import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import JSZip from 'jszip';
import WebSocket from 'ws';
import { DesignBridge } from '../src/main/bridge/designBridge';
import type { BridgeEvent } from '../src/types/bridge';
import { initWorkspace, createRequirement, getRequirement } from '../src/main/store/workspace';
import { designImageAssetPath } from '../src/main/store/paths';
import { importFigmaPackageFromBytes } from '../src/main/importer/figmaImport';

async function main(): Promise<void> {
const sandbox = await mkdtemp(path.join(tmpdir(), 'figma-assets-test-'));
app.setPath('userData', sandbox);
await app.whenReady();
try {
  await initWorkspace();
  const requirement = await createRequirement({ name: '素材导入测试' });
  const fixtureDir = process.env.FIGMA_SMOKE_OUT;
  if (!fixtureDir) throw new Error('请先设置 FIGMA_SMOKE_OUT 为插件冒烟产物目录');
  const zipName = (await readdir(fixtureDir)).find(name => name.endsWith('.zip'));
  if (!zipName) throw new Error('插件冒烟 zip 不存在');
  const bytes = await readFile(path.join(fixtureDir, zipName));
  const imported = await importFigmaPackageFromBytes(requirement.id, bytes, zipName, 'skip');
  assert.equal(imported.fatal, undefined);
  assert.equal(imported.frames[0]?.status, 'imported');
  const asset = (await getRequirement(requirement.id))!.designAssets[0]!;
  assert.equal(asset.imageAssets?.aabb1234, 'aabb1234.png');
  assert.deepEqual([...await readFile(designImageAssetPath(requirement.id, asset.id, 'aabb1234.png'))], [0x89, 0x50, 0x4e, 0x47, 1, 2]);

  const broken = await JSZip.loadAsync(bytes);
  broken.remove('assets/aabb1234.png');
  const rejected = await importFigmaPackageFromBytes(requirement.id, await broken.generateAsync({ type: 'uint8array' }), 'missing.zip', 'replace');
  assert.match(rejected.fatal ?? '', /素材文件缺失/);
  assert.equal((await getRequirement(requirement.id))!.designAssets[0]!.imageAssets?.aabb1234, 'aabb1234.png');
  assert.equal((await readFile(designImageAssetPath(requirement.id, asset.id, 'aabb1234.png'))).length, 6);

  const legacy = await JSZip.loadAsync(bytes);
  const manifest = JSON.parse(await legacy.file('manifest.json')!.async('string'));
  delete manifest.assets;
  legacy.file('manifest.json', JSON.stringify(manifest));
  legacy.remove('assets/aabb1234.png');
  const legacyReq = await createRequirement({ name: '旧包兼容测试' });
  const legacyResult = await importFigmaPackageFromBytes(legacyReq.id, await legacy.generateAsync({ type: 'uint8array' }), 'old.zip', 'skip');
  assert.equal(legacyResult.frames[0]?.status, 'imported');
  // 通过真实 WebSocket 直传，核对通知中的素材 ID 能定位到入库结果。
  const bridgeRequirement = await createRequirement({ name: '开发页直传测试' });
  const bridge = new DesignBridge();
  const events: BridgeEvent[] = [];
  bridge.onEvent = event => events.push(event);
  const started = await bridge.start(0);
  const socket = new WebSocket(`ws://127.0.0.1:${started.port}`);
  const inbox: any[] = [];
  const waiters: Array<(message: any) => void> = [];
  socket.on('message', data => { const msg = JSON.parse(data.toString()); const waiter = waiters.shift(); if (waiter) waiter(msg); else inbox.push(msg); });
  const next = (): Promise<any> => inbox.length ? Promise.resolve(inbox.shift()) : new Promise(resolve => waiters.push(resolve));
  await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  socket.send(JSON.stringify({ type: 'hello', protocol: 2 }));
  assert.equal((await next()).type, 'welcome');
  for (const [conflict, expected] of [['skip', 'imported'], ['replace', 'replaced'], ['skip', 'skipped']]) {
    socket.send(JSON.stringify({ type: 'upload-begin', requirementId: bridgeRequirement.id, fileName: 'design.zip', byteLength: bytes.length, conflict }));
    assert.equal((await next()).type, 'upload-ready');
    socket.send(bytes);
    const result = await next();
    assert.equal(result.type, 'upload-result');
    assert.equal(result.frames[0].status, expected);
    const last = bridge.status().lastImport!;
    const stored = (await getRequirement(bridgeRequirement.id))!.designAssets[0]!;
    assert.deepEqual(last.assetIds, [stored.id]);
    assert.equal(last.requirementId, bridgeRequirement.id);
  }
  assert.equal(events.filter(event => event.type === 'imported').length, 3);
  socket.close();
  await bridge.stop();
  console.log('PASS: 素材入库、旧包兼容及插件直传新增/覆盖/跳过的目标定位');
} finally {
  app.quit();
}

}
void main().catch(error => { console.error(error); app.exit(1); });
