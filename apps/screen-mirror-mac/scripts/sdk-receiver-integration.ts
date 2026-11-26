/** Actual SDK HTTP client against the Electron receiver, with a simulated RN native capture. */
import { app, nativeImage } from 'electron';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AcceptanceReceiver } from '../src/main/capture/acceptanceReceiver';
import { createAcceptanceClient } from '../../../packages/react-native-ui-acceptance/src/client/AcceptanceClient';
import { state } from '../../../packages/react-native-ui-acceptance/scripts/fixtures/acceptance-rn';
import { SDK_VERSION } from '../../../packages/react-native-ui-acceptance/src/version';
const sandbox = await mkdtemp(path.join(os.tmpdir(), 'sdk-receiver-'));
app.setPath('userData', sandbox);
(globalThis as any).__DEV__ = true;
app.whenReady().then(async () => {
  const receiver = new AcceptanceReceiver();
  try {
    await receiver.start(0);
    receiver.setStandbyTarget('requirement');
    const png = nativeImage.createFromBitmap(Buffer.from([0, 0, 0, 255]), { width: 1, height: 1 }).toPNG();
    state.screenshot = { mimeType: 'image/png', width: 1, height: 1, base64: png.toString('base64') };
    for (const platform of ['android', 'ios']) {
      state.platform = platform;
      state.snapshot = { platform, source: 'react-native-ui-acceptance', timestamp: Date.now(), nodeCount: 1,
        windowWidth: 1, windowHeight: 1, densityDpi: 480,
        collection: { profile: 'acceptance-full', actualNodeCount: 1, requestedMaxDepth: 128, requestedMaxNodes: 1000 },
        nodes: [{ nodeId: 'root', treePath: '0', parentId: null, x: 0, y: 0, width: 1, height: 1, depth: 0, className: 'View' }] };
      let received: any;
      receiver.onReceived = value => { received = value; };
      const info = receiver.info();
      const client = createAcceptanceClient({ appName: '海尔商城', mode: 'lan', address: `smacceptance://127.0.0.1:${info.port}?token=${info.token}` });
      const result = await client.upload();
      assert.equal(result.accepted, true);
      assert.equal(received.requirementId, 'requirement');
      assert.equal(received.envelope.snapshot.appName, '海尔商城');
      assert.equal(received.envelope.snapshot.appCarrier, 'app');
      assert.equal(received.envelope.snapshot.platform, platform);
      assert.equal(received.envelope.sdkVersion, SDK_VERSION);
    }
    console.log('SDK client → actual Mac HTTP receiver passed on simulated Android and iOS');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await receiver.stop(); await rm(sandbox, { recursive: true, force: true }); app.exit(Number(process.exitCode ?? 0)); }
});
