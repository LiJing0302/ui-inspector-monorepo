import assert from 'node:assert/strict';
import test from 'node:test';
import { state } from './fixtures/acceptance-rn';
import { createAcceptanceClient } from '../src/client/AcceptanceClient';
import { AcceptanceError } from '../src/client/errors';
import { SDK_VERSION } from '../src/version';
import { nativeAddressStorage } from '../src/client/addressStorage';

(globalThis as any).__DEV__ = true;
const snapshot = { platform: 'android', source: 'react-native-ui-acceptance', nodes: [{ nodeId: 'n0', width: 1 }], collection: { profile: 'acceptance-full' } };
state.snapshot = snapshot;
function response(value: unknown, status = 200) { return { ok: status >= 200 && status < 300, status, json: async () => value } as Response; }
const originalFetch = globalThis.fetch;

test('USB discovery, preflight, capture, hooks, fixed App identity and success stages', async () => {
  state.platform = 'android'; state.snapshot = snapshot;
  const calls: string[] = []; const stages: string[] = [];
  globalThis.fetch = (async (url: any, init: any = {}) => {
    calls.push(String(url));
    if (String(url).includes('usb-config')) return response({ ok: true, port: 23458, token: 'abc' });
    if (String(url).includes('/ping')) return response({ ok: true, armed: true, capabilities: { protocols: ['ui-acceptance-sdk-v2'] } });
    const sent = JSON.parse(init.body);
    assert.equal(sent.snapshot.appName, '海尔商城'); assert.equal(sent.snapshot.appCarrier, 'app'); assert.equal(sent.sdkVersion, SDK_VERSION);
    return response({ accepted: true, captureId: 'ok' });
  }) as any;
  const client = createAcceptanceClient({ appName: ' 海尔商城 ' });
  const stop = client.subscribe(stage => stages.push(stage));
  let restored = false;
  const result = await client.upload({ beforeCapture: () => { calls.push('hide'); }, afterCapture: () => { restored = true; calls.push('restore'); } });
  assert.equal(result.captureId, 'ok'); assert.equal(restored, true);
  assert.deepEqual(stages, ['connecting', 'capturing', 'uploading', 'idle']);
  assert.ok(calls[1].includes('/ping')); assert.equal(calls[2], 'hide'); assert.equal(calls.at(-1), 'restore');
  stop();
});

test('auto falls back to LAN before capture, accepts legacy ping without capabilities, never retries a failed POST', async () => {
  state.platform = 'android'; let posts = 0;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    if (String(url).includes('usb-config')) throw new Error('Network request failed');
    if (String(url).includes('/ping')) return response({ ok: true, armed: true });
    posts++; assert.equal(init.method, 'POST'); throw new Error('Network request failed');
  }) as any;
  const client = createAcceptanceClient({ appName: '智家', address: '192.168.1.5' });
  let restored = false;
  await assert.rejects(client.upload({ beforeCapture: () => {}, afterCapture: () => { restored = true; } }), (error: any) => error instanceof AcceptanceError && error.code === 'UPLOAD_FAILED');
  assert.equal(posts, 1); assert.equal(restored, true); assert.equal(client.getStage(), 'idle');
});

test('missing wireless address is distinguishable from receiver errors', async () => {
  state.platform = 'android';
  globalThis.fetch = (async () => { throw new Error('USB unavailable'); }) as any;
  const client = createAcceptanceClient({ appName: '测试' });
  await assert.rejects(client.upload(), (error: any) => error.code === 'ADDRESS_REQUIRED');
  state.platform = 'ios';
  await assert.rejects(client.upload(), (error: any) => error.code === 'ADDRESS_REQUIRED');
  const usbOnly = createAcceptanceClient({ appName: '测试', mode: 'usb' });
  state.platform = 'android';
  await assert.rejects(usbOnly.upload(), (error: any) => error.code === 'RECEIVER_UNREACHABLE');
});

test('USB receiver not ready does not request a wireless address', async () => {
  state.platform = 'android';
  globalThis.fetch = (async (url: any) => String(url).includes('usb-config')
    ? response({ ok: true, port: 23458, token: 'abc' })
    : response({ ok: true, armed: false })) as any;
  await assert.rejects(createAcceptanceClient({ appName: '测试' }).upload(), (error: any) => error.code === 'RECEIVER_NOT_READY');
});

test('iOS uses LAN, not-ready and incompatible responses stop before capture', async () => {
  state.platform = 'ios'; let requests = 0;
  globalThis.fetch = (async () => { requests++; return response({ ok: true, armed: false }); }) as any;
  const client = createAcceptanceClient({ appName: '智家', address: '192.168.1.5' });
  await assert.rejects(client.upload(), (error: any) => error.code === 'RECEIVER_NOT_READY');
  assert.equal(requests, 1);
  globalThis.fetch = (async () => response({ ok: true, armed: true, capabilities: { protocols: ['future-v9'] } })) as any;
  await assert.rejects(client.upload(), (error: any) => error.code === 'INCOMPATIBLE_RECEIVER');
  assert.equal(client.getStage(), 'idle');
});

test('validation, concurrent calls, UI failure cleanup and release guard', async () => {
  state.platform = 'ios';
  assert.throws(() => createAcceptanceClient({ appName: ' ' }), (error: any) => error.code === 'INVALID_CONFIG');
  const client = createAcceptanceClient({ appName: '测试', address: '192.168.1.5' });
  assert.throws(() => client.setAddress('bad address'), (error: any) => error.code === 'INVALID_CONFIG');
  globalThis.fetch = (async () => response({ ok: true, armed: true })) as any;
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let restored = false;
  const first = client.upload({ beforeCapture: async () => { await gate; throw new Error('hide failed'); }, afterCapture: () => { restored = true; } });
  await assert.rejects(client.upload(), (error: any) => error.code === 'BUSY');
  release(); await assert.rejects(first, (error: any) => error.code === 'UI_HOOK_FAILED');
  assert.equal(restored, true); assert.equal(client.getStage(), 'idle');
  (globalThis as any).__DEV__ = false;
  const disabled = createAcceptanceClient({ appName: '测试' });
  assert.equal(disabled.enabled, false);
  await assert.rejects(disabled.upload(), (error: any) => error.code === 'DISABLED_IN_RELEASE');
  for (const platform of ['android', 'ios']) {
    state.platform = platform;
    const enabled = createAcceptanceClient({ appName: '测试', address: '192.168.1.5', mode: 'lan', allowInRelease: true });
    assert.equal(enabled.enabled, true);
    globalThis.fetch = (async (url: any) => String(url).includes('/ping')
      ? response({ ok: true, armed: true }) : response({ accepted: true, captureId: 'release-ok' })) as any;
    assert.equal((await enabled.upload()).captureId, 'release-ok');
  }
  (globalThis as any).__DEV__ = true;
});

test('address storage persists ordinary addresses and never persists tokens', async () => {
  await nativeAddressStorage.set('192.168.1.5');
  assert.equal(await nativeAddressStorage.get(), '192.168.1.5');
  await nativeAddressStorage.set('smacceptance://192.168.1.5:23458?token=abcdef');
  assert.equal(await nativeAddressStorage.get(), '');
  await nativeAddressStorage.set('');
  assert.equal(await nativeAddressStorage.get(), '');
});

test.after(() => { globalThis.fetch = originalFetch; });
