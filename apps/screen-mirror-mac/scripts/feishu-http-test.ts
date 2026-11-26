/** Exercise the real HTTP transport and multipart encoding against a loopback Feishu simulator. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FeishuClient } from '../src/main/feishu/client';

let authCount = 0;
let uploadCount = 0;
let createCount = 0;
let dropResponse = true;
const writes = new Map<string, { body: string; recordId: string }>();
const errors: unknown[] = [];
const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 71, 12]);
const server = createServer(async (request, response) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const url = new URL(request.url ?? '/', 'http://localhost');
    const send = (value: unknown) => { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
    if (url.pathname.endsWith('/tenant_access_token/internal')) {
      assert.equal(request.method, 'POST');
      assert.deepEqual(JSON.parse(body.toString()), { app_id: 'app-id', app_secret: 'app-secret' });
      authCount++;
      send({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
      return;
    }
    assert.equal(request.headers.authorization, 'Bearer tenant-token');
    if (url.pathname.endsWith('/medias/upload_all')) {
      assert.equal(request.method, 'POST');
      const contentType = request.headers['content-type'] ?? '';
      const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
      assert.ok(boundary, 'multipart boundary must be set by fetch');
      const wire = body.toString('latin1');
      for (const [name, value] of [['parent_type', 'bitable_image'], ['parent_node', 'base123'], ['size', String(image.length)]]) {
        assert.ok(wire.includes(`name="${name}"\r\n\r\n${value}\r\n`), `${name} must be transmitted`);
      }
      assert.ok(wire.includes('name="file"; filename="capture.png"'));
      assert.ok(body.includes(image), 'binary image bytes must survive multipart encoding');
      assert.ok(wire.endsWith(`--${boundary}--`));
      send({ code: 0, data: { file_token: `file-${++uploadCount}` } });
      return;
    }
    if (url.pathname.endsWith('/records/search')) {
      assert.deepEqual(JSON.parse(body.toString()).filter.conditions[0], { field_name: '问题ID', operator: 'is', value: ['local-issue'] });
      send({ code: 0, data: { items: [] } });
      return;
    }
    if (url.pathname.endsWith('/records') && request.method === 'POST') {
      const token = url.searchParams.get('client_token');
      assert.match(token ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      const payload = body.toString();
      const previous = writes.get(token!);
      if (previous) {
        assert.equal(payload, previous.body);
        send({ code: 0, data: { record: { record_id: previous.recordId } } });
      } else {
        assert.deepEqual(JSON.parse(payload).fields['截图'], [{ file_token: 'file-1' }, { file_token: 'file-2' }]);
        const recordId = `record-${++createCount}`;
        writes.set(token!, { body: payload, recordId });
        if (dropResponse) { dropResponse = false; request.socket.destroy(); }
        else send({ code: 0, data: { record: { record_id: recordId } } });
      }
      return;
    }
    throw new Error(`Unexpected mock request: ${request.method} ${url.pathname}`);
  } catch (error) {
    errors.push(error);
    if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ code: 1, msg: 'mock assertion failed' }));
  }
});

async function main(): Promise<void> {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = (server.address() as AddressInfo).port;
  try {
    const client = new FeishuClient({ appId: 'app-id', appSecret: 'app-secret' }, `http://127.0.0.1:${port}`);
    const target = { appToken: 'base123', tableId: 'table1' };
    assert.deepEqual(await client.findRecords(target, '问题ID', 'local-issue'), []);
    const first = await client.uploadImage(target.appToken, 'capture.png', image);
    const second = await client.uploadImage(target.appToken, 'capture.png', image);
    const fields = { '问题ID': 'local-issue', '截图': [{ file_token: first }, { file_token: second }] };
    const token = randomUUID();
    await assert.rejects(() => client.createRecord(target, fields, token), /连接飞书失败/);
    assert.equal(await client.createRecord(target, fields, token), 'record-1');
    assert.equal(createCount, 1);
    assert.equal(authCount, 1);
    assert.deepEqual(errors, []);
    console.log('Feishu HTTP transport tests passed');
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
