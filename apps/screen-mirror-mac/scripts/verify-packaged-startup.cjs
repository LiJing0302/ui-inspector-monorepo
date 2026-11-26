const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, mkdir, rm, writeFile, readFile } = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');

const project = path.resolve(__dirname, '..');
const bundle = process.env.UI_ACCEPTANCE_TEST_APP || path.join(project, 'dist', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'UI 验收助手.app');
const binary = path.join(bundle, 'Contents', 'MacOS', 'UI 验收助手');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function evaluate(wsUrl) {
  const ws = new WebSocket(wsUrl);
  try {
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('渲染进程检查超时')), 5000);
      ws.on('message', bytes => {
        const message = JSON.parse(String(bytes));
        if (message.id !== 1) return;
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result?.result?.value);
      });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
        expression: "(async () => ({ ready: Boolean(document.querySelector('#root')?.children.length && document.body.innerText.includes('需求列表') && Array.isArray(await window.api.verify.listRequirements()) && (await window.api.verify.getFeishuCredentialStatus()).configured), bridge: await window.api.bridge.status() }))()",
        awaitPromise: true, returnByValue: true,
      } }));
    });
  } finally { ws.close(); }
}
async function verifyBridge(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'null' });
  try {
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const exchange = (payload) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('插件直传消息未响应')), 5000);
      ws.once('message', data => { clearTimeout(timer); try { resolve(JSON.parse(String(data))); } catch (error) { reject(error); } });
      ws.once('error', reject);
      // Frames > 32 bytes exercise ws's unmask implementation in the packaged process.
      ws.send(JSON.stringify(payload));
    });
    const welcome = await exchange({ type: 'hello', protocol: 2, plugin: { name: 'packaged smoke test', version: '1.0.0' } });
    assert.equal(welcome.type, 'welcome');
    const result = await exchange({ type: 'list-requirements', padding: 'x'.repeat(80) });
    assert.equal(result.type, 'requirements');
    assert.ok(Array.isArray(result.items));
  } finally { ws.terminate(); }
}

(async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ui-acceptance-packaged-'));
  let child;
  try {
    await mkdir(path.join(tmp, 'workspace'));
    if (!process.env.UI_ACCEPTANCE_TEST_SAMPLE) await writeFile(path.join(tmp, 'workspace', 'index.json'), JSON.stringify({ requirements: [] }));
    const port = await freePort();
    const env = { ...process.env };
    delete env.FEISHU_APP_ID; delete env.FEISHU_APP_SECRET; delete env.SM_MIRROR;
    env.UI_ACCEPTANCE_TEST_BRIDGE_EPHEMERAL = '1';
    child = spawn(binary, [`--user-data-dir=${tmp}`, `--remote-debugging-port=${port}`, '--remote-allow-origins=*'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = '';
    child.stdout.on('data', data => { logs += data; });
    child.stderr.on('data', data => { logs += data; });
    let ok = false;
    let bridgePort;
    for (let i = 0; i < 50; i++) {
      if (child.exitCode !== null) throw new Error(`应用提前退出 (${child.exitCode})：${logs}`);
      try {
        const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        const page = pages.find(item => item.type === 'page' && item.url.includes('verify.html'));
        if (page) {
          const state = await evaluate(page.webSocketDebuggerUrl);
          if (state?.ready && state.bridge?.running) { ok = true; bridgePort = state.bridge.port; break; }
        }
      } catch { /* Window may not be ready yet. */ }
      await wait(300);
    }
    assert.ok(ok, `打包应用未能加载可操作界面：${logs}`);
    await verifyBridge(bridgePort);
    if (process.env.UI_ACCEPTANCE_TEST_SAMPLE) {
      const index = JSON.parse(await readFile(path.join(tmp, 'workspace', 'index.json'), 'utf8'));
      assert.equal(index.requirements.length, 1);
      assert.equal(index.requirements[0].name, '示例需求');
      assert.equal(index.requirements[0].designAssets.length, 2);
      assert.equal(index.requirements[0].appSnapshots.length, 2);
      assert.ok(index.requirements[0].feishu);
      assert.ok(index.requirements[0].issues.every(issue => issue.feishuSync));
    }
    assert.doesNotMatch(logs, /ERR_MODULE_NOT_FOUND|Uncaught Exception|A JavaScript error occurred/);
    console.log('打包应用需求列表、IPC、内置飞书配置和插件 WebSocket 消息检查通过');
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([new Promise(resolve => child.once('exit', resolve)), wait(3000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
    }
    await rm(tmp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
