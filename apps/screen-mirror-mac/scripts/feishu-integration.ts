/** Real IPC, environment credentials and workspace with a deterministic mock Feishu API. */
import { app, ipcMain, nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadFeishuEnvironment } from '../src/main/feishu/credentials';
import { registerVerifyIpc } from '../src/main/verifyIpc';
import { getRequirement, initWorkspace, mutateRequirement } from '../src/main/store/workspace';

const sandbox = await mkdtemp(path.join(os.tmpdir(), 'feishu-integration-'));
app.setPath('userData', path.join(sandbox, 'userData'));
const handlers = new Map<string, (...args: any[]) => any>();
ipcMain.handle = ((name: string, handler: any) => { handlers.set(name, handler); }) as any;
const invoke = (name: string, ...args: any[]) => handlers.get(name)!({}, ...args);
const fields = [
  { field_id: 'primary', field_name: '表格标题', type: 1, is_primary: true },
  { field_id: 'f1', field_name: '问题ID', type: 1 },
  { field_id: 'f2', field_name: '问题描述', type: 1 },
  { field_id: 'f3', field_name: '等级', type: 1 },
  { field_id: 'f4', field_name: '创建时间', type: 5 },
  { field_id: 'f5', field_name: '截图', type: 17 },
  { field_id: 'f6', field_name: '状态', type: 1 },
];
const records = new Map<string, { record_id: string; fields: Record<string, unknown> }>();
let tables = [{ table_id: 'tbl1', name: '验收问题' }];
let failTableList = false;
let uploads = 0;
let creates = 0;
let loseCreateResponse = false;
let duplicateSearch = false;
let hiddenSearches = 0;
let rejectNextCreate = false;
let failNextDelete = false;
let rejectedToken: string | undefined;
const createsByToken = new Map<string, { body: string; record: { record_id: string; fields: Record<string, unknown> } }>();
let blockUpdate: (() => void) | undefined;
let updateStarted: (() => void) | undefined;
let createStarted: (() => void) | undefined;
let unblockCreate: (() => void) | undefined;
const reply = (data: unknown) => new Response(JSON.stringify({ code: 0, data }), { headers: { 'content-type': 'application/json' } });
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.pathname.endsWith('/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'token', expire: 7200 }));
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer token');
  if (url.pathname.endsWith('/tables')) {
    if (failTableList) return new Response(JSON.stringify({ code: 999, msg: 'permission denied' }), { status: 403 });
    return reply({ items: tables });
  }
  if (url.pathname.endsWith('/fields')) {
    if (init.method === 'POST') {
      const input = JSON.parse(String(init.body));
      assert.ok(!fields.some(field => field.field_name === input.field_name));
      const field = { field_id: `auto${fields.length}`, field_name: input.field_name, type: input.type, is_primary: false };
      fields.push(field);
      return reply({ field });
    }
    return reply({ items: fields });
  }
  if (url.pathname.endsWith('/records/search')) {
    const id = JSON.parse(String(init.body)).filter.conditions[0].value[0];
    const record = records.get(id);
    if (record && hiddenSearches > 0) { hiddenSearches--; return reply({ items: [] }); }
    return reply({ items: record ? (duplicateSearch ? [record, { ...record, record_id: 'duplicate' }] : [record]) : [] });
  }
  if (url.pathname.endsWith('/medias/upload_all')) {
    const form = init.body as FormData;
    assert.equal(form.get('parent_type'), 'bitable_image');
    assert.equal(form.get('parent_node'), 'base1');
    return reply({ file_token: `file${++uploads}` });
  }
  if (url.pathname.endsWith('/records') && init.method === 'POST') {
    const body = String(init.body);
    const recordFields = JSON.parse(body).fields;
    const token = url.searchParams.get('client_token');
    assert.match(token ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    if (rejectNextCreate) { rejectNextCreate = false; rejectedToken = token!; return new Response(JSON.stringify({ code: 1254015, msg: 'Field types do not match.' })); }
    const previous = createsByToken.get(token!);
    if (previous) {
      assert.equal(body, previous.body, 'idempotent retry must reuse the original payload');
      return reply({ record: previous.record });
    }
    const record = { record_id: `rec${++creates}`, fields: recordFields };
    records.set(recordFields['问题ID'], record);
    createsByToken.set(token!, { body, record });
    if (createStarted) { createStarted(); createStarted = undefined; await new Promise<void>(resolve => { unblockCreate = resolve; }); }
    if (loseCreateResponse) { loseCreateResponse = false; throw new Error('connection lost after create'); }
    return reply({ record });
  }
  if (/\/records\/rec\d+$/.test(url.pathname) && init.method === 'DELETE') {
    if (failNextDelete) { failNextDelete = false; throw new Error('simulated network failure'); }
    const entry = [...records.entries()].find(([, record]) => url.pathname.endsWith(record.record_id));
    if (!entry) return new Response(JSON.stringify({ code: 1254043, msg: 'RecordIdNotFound' }));
    records.delete(entry[0]);
    return reply({ deleted: true, record_id: entry[1].record_id });
  }
  if (/\/records\/rec\d+$/.test(url.pathname) && init.method === 'PUT') {
    if (updateStarted) { updateStarted(); updateStarted = undefined; await new Promise<void>(resolve => { blockUpdate = resolve; }); }
    const record = [...records.values()].find(item => url.pathname.endsWith(item.record_id));
    assert.ok(record);
    record.fields = JSON.parse(String(init.body)).fields;
    return reply({ record });
  }
  throw new Error(`unexpected ${url}`);
};
async function waitFor(check: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 8000;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  throw new Error('Timed out waiting for sync');
}

app.whenReady().then(async () => {
  try {
    await initWorkspace();
    registerVerifyIpc({} as any);
    delete process.env.FEISHU_APP_ID;
    delete process.env.FEISHU_APP_SECRET;
    assert.deepEqual(await invoke('verify:feishu-credential-status'), { configured: false });
    process.env.FEISHU_APP_ID = 'cli_test';
    process.env.FEISHU_APP_SECRET = '   ';
    assert.deepEqual(await invoke('verify:feishu-credential-status'), { configured: false });
    const envFile = path.join(sandbox, '.env');
    await writeFile(envFile, 'FEISHU_APP_ID=file-id\nFEISHU_APP_SECRET="secret-for-test"\nUNRELATED_TEST_KEY=ignored\n');
    delete process.env.FEISHU_APP_SECRET;
    delete process.env.UNRELATED_TEST_KEY;
    loadFeishuEnvironment(envFile);
    assert.equal(process.env.FEISHU_APP_ID, 'cli_test', 'existing environment takes precedence');
    assert.equal(process.env.FEISHU_APP_SECRET, 'secret-for-test');
    assert.equal(process.env.UNRELATED_TEST_KEY, undefined);
    assert.deepEqual(await invoke('verify:feishu-credential-status'), { configured: true });
    await assert.rejects(readFile(path.join(sandbox, 'userData', 'workspace', 'feishu-credentials.json')));
    const url = 'https://test.feishu.cn/base/base1?table=tbl1';
    const info = await invoke('verify:feishu-resolve-link', url);
    assert.equal(info.tables[0].id, 'tbl1');
    const originalFields = fields.splice(0, fields.length, { field_id: 'primary', field_name: '名称', type: 1, is_primary: true });
    const target = { appToken: 'base1', tableId: 'tbl1' };
    const ensured = await invoke('verify:feishu-ensure-fields', target);
    assert.deepEqual(ensured.slice(1).map((field: { name: string; type: number }) => [field.name, field.type]), [
      ['问题 ID', 1], ['问题描述', 1], ['问题图片', 17], ['问题等级', 1], ['问题状态', 1], ['应用名称', 1], ['系统平台', 1], ['应用形态', 1], ['创建时间', 5],
    ]);
    await invoke('verify:feishu-ensure-fields', target);
    assert.equal(fields.length, 10, 'reconnecting does not duplicate fields');
    fields.splice(0, fields.length, { field_id: 'primary', field_name: '问题 ID', type: 5, is_primary: true });
    await assert.rejects(invoke('verify:feishu-ensure-fields', target), /类型不匹配/);
    fields.splice(0, fields.length, ...originalFields);
    const mapping = { issueId: '问题ID', description: '问题描述', severity: '等级', createdAt: '创建时间', images: '截图', status: '状态' };
    const link = { url, appToken: 'base1', tableId: 'tbl1', tableName: '验收问题', fields: mapping };
    await assert.rejects(invoke('verify:req-create', { name: 'bad', feishu: { ...link, fields: { ...mapping, images: '不存在' } } }), /问题图片/);
    const requirement = await invoke('verify:req-create', { name: '飞书集成', feishu: link });
    await mutateRequirement(requirement.id, req => {
      req.appSnapshots.push({ id: 'snapshot', appName: '海尔商城', appCarrier: 'miniprogram', platform: 'android' } as any);
      req.pairs.push({ id: 'page', appSnapshotId: 'snapshot' } as any);
    });
    const pixel = nativeImage.createFromBitmap(Buffer.from([255, 255, 255, 255]), { width: 1, height: 1 }).toPNG();
    const image = { dataUrl: `data:image/png;base64,${pixel.toString('base64')}`, width: 1, height: 1 };
    loseCreateResponse = true;
    const issue = await invoke('verify:issue-save', { requirementId: requirement.id, pairId: 'page', source: 'general', position: null, nodeId: null, severity: 'P1', description: '测试问题', images: [image, image] });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'failed');
    assert.equal(creates, 1);
    assert.deepEqual([records.get(issue.id)!.fields['应用名称'], records.get(issue.id)!.fields['系统平台'], records.get(issue.id)!.fields['应用形态']], ['海尔商城', 'Android', '小程序']);
    assert.equal(uploads, 2);
    const draft = (await getRequirement(requirement.id))!.issues[0].feishuSync!.createRequest;
    assert.ok(draft, 'create request must be durable before making the request');
    hiddenSearches = 1; // Simulate delayed visibility after the lost create response.
    const { images: _images, ...editIssue } = issue;
    await invoke('verify:issue-save', { ...editIssue, description: '响应丢失后的修改' });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'synced');
    assert.equal(creates, 1, 'retry is idempotent even when search cannot see the record');
    assert.equal(records.get(issue.id)!.fields['问题描述'], '响应丢失后的修改');
    assert.equal((records.get(issue.id)!.fields['截图'] as unknown[]).length, 2);
    assert.equal(uploads, 4, 'retry reuses original upload tokens before uploading the newer revision');
    // A new edit during a slow request must not be marked synced by the old request.
    const started = new Promise<void>(resolve => { updateStarted = resolve; });
    await invoke('verify:issue-save', { ...editIssue, description: '第一次修改' });
    await started;
    await invoke('verify:issue-save', { ...editIssue, description: '第二次修改' });
    blockUpdate!();
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'synced');
    assert.equal(records.get(issue.id)!.fields['问题描述'], '第二次修改');
    // A duplicate remote problem ID must stop rather than overwrite an arbitrary record.
    await mutateRequirement(requirement.id, req => { delete req.issues[0].feishuSync!.recordId; req.issues[0].feishuSync!.status = 'pending'; });
    duplicateSearch = true;
    await invoke('verify:feishu-retry', requirement.id, issue.id);
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'failed');
    assert.match((await getRequirement(requirement.id))!.issues[0].feishuSync!.error!, /多条相同问题 ID/);
    duplicateSearch = false;
    await invoke('verify:feishu-retry', requirement.id, issue.id);
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'synced');
    await mutateRequirement(requirement.id, req => { req.issues[0].feishuSync!.status = 'syncing'; });
    const child = await promisify(execFile)(process.execPath, [path.join(process.cwd(), '.smoke/feishu-restart-worker.mjs'), path.join(sandbox, 'userData'), requirement.id], { timeout: 15000 });
    assert.match(child.stdout, /Restart sync recovered/);
    const disk = JSON.parse(await readFile(path.join(sandbox, 'userData', 'workspace', 'index.json'), 'utf8'));
    assert.equal(disk.requirements[0].issues[0].feishuSync.status, 'synced');
    assert.equal(creates, 1, 'recovery uses the stored record ID');
    rejectNextCreate = true;
    const badIssue = await invoke('verify:issue-save', { requirementId: requirement.id, pairId: 'page', source: 'general', position: null, nodeId: null, severity: 'P2', description: '需修复的记录' });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues.find(item => item.id === badIssue.id)?.feishuSync?.status === 'failed');
    assert.equal((await getRequirement(requirement.id))!.issues.find(item => item.id === badIssue.id)!.feishuSync!.createRequest, undefined, 'known validation failure clears the draft');
    await invoke('verify:issue-save', { ...badIssue, description: '修复后的记录' });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues.find(item => item.id === badIssue.id)?.feishuSync?.status === 'synced');
    assert.ok(rejectedToken && !createsByToken.has(rejectedToken), 'new attempt uses a fresh idempotency key');
    assert.equal(records.get(badIssue.id)!.fields['问题描述'], '修复后的记录');
    // Simulate termination after a create response is lost; a fresh process must replay the
    // exact persisted token and body without uploading new attachments.
    loseCreateResponse = true;
    const interrupted = await invoke('verify:issue-save', { requirementId: requirement.id, pairId: 'page', source: 'general', position: null, nodeId: null, severity: 'P2', description: '重启恢复创建', images: [image] });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues.find(item => item.id === interrupted.id)?.feishuSync?.status === 'failed');
    const restart = await promisify(execFile)(process.execPath, [path.join(process.cwd(), '.smoke/feishu-restart-worker.mjs'), path.join(sandbox, 'userData'), requirement.id, interrupted.id], { timeout: 15000 });
    assert.match(restart.stdout, /Restart sync recovered/);
    const afterRestart = JSON.parse(await readFile(path.join(sandbox, 'userData', 'workspace', 'index.json'), 'utf8'));
    assert.equal(afterRestart.requirements[0].issues.find((item: { id: string }) => item.id === interrupted.id).feishuSync.recordId, 'rec-restarted');
    // Deleting a synced issue queues and removes its corresponding remote record.
    await invoke('verify:issue-delete', issue.id);
    await waitFor(async () => !records.has(issue.id));
    await waitFor(async () => (await invoke('verify:feishu-deletion-status', requirement.id)).pending === 0);
    assert.ok(!(await getRequirement(requirement.id))!.issues.some(item => item.id === issue.id));

    // A failed remote deletion survives locally and retries without restoring the issue.
    failNextDelete = true;
    await invoke('verify:issue-delete', badIssue.id);
    await waitFor(async () => Boolean((await invoke('verify:feishu-deletion-status', requirement.id)).error));
    assert.ok(records.has(badIssue.id));
    const savedQueue = JSON.parse(await readFile(path.join(sandbox, 'userData', 'workspace', 'index.json'), 'utf8')).feishuDeletions;
    assert.ok(savedQueue.some((item: { issueId: string }) => item.issueId === badIssue.id), 'failed delete is persisted for restart');
    const { updateFeishuDeletion } = await import('../src/main/store/workspace');
    const linkId = (await getRequirement(requirement.id))!.feishu!.id;
    await updateFeishuDeletion(badIssue.id, linkId, item => { delete item.retryAt; return false; });
    const { wakeFeishuSync } = await import('../src/main/feishu/sync');
    wakeFeishuSync();
    await waitFor(async () => !records.has(badIssue.id));
    await waitFor(async () => (await invoke('verify:feishu-deletion-status', requirement.id)).pending === 0);

    // Deletion while a create is in flight must remove the record after the response arrives.
    const creating = new Promise<void>(resolve => { createStarted = resolve; });
    const racing = await invoke('verify:issue-save', { requirementId: requirement.id, pairId: 'page', source: 'general', position: null, nodeId: null, severity: 'P2', description: '创建中删除' });
    await creating;
    await invoke('verify:issue-delete', racing.id);
    unblockCreate!();
    await waitFor(async () => !records.has(racing.id));
    await waitFor(async () => (await invoke('verify:feishu-deletion-status', requirement.id)).pending === 0);

    // Pair deletion deletes every associated remote issue, including one whose create response was lost.
    loseCreateResponse = true;
    const pendingIssue = await invoke('verify:issue-save', { requirementId: requirement.id, pairId: 'page', source: 'general', position: null, nodeId: null, severity: 'P2', description: '删除时创建响应丢失' });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues.find(item => item.id === pendingIssue.id)?.feishuSync?.status === 'failed');
    hiddenSearches = 1;
    await invoke('verify:pair-delete', 'page');
    await waitFor(async () => !records.has(pendingIssue.id) && !records.has(badIssue.id));
    await waitFor(async () => (await invoke('verify:feishu-deletion-status', requirement.id)).pending === 0);
    assert.equal((await getRequirement(requirement.id))!.issues.length, 0);
    // Missing-table detection distinguishes a successful empty listing from an API error.
    await mutateRequirement(requirement.id, req => { req.pairs.push({ id: 'replacement-page', appSnapshotId: 'snapshot' } as any); });
    const replacementIssue = await invoke('verify:issue-save', { requirementId: requirement.id, pairId: 'replacement-page', source: 'general', position: null, nodeId: null, severity: 'P2', description: '重建数据表后同步' });
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'synced');
    const oldLinkId = (await getRequirement(requirement.id))!.feishu!.id;
    assert.deepEqual(await invoke('verify:feishu-check-table', requirement.id), { linkId: oldLinkId, exists: true });
    failTableList = true;
    await assert.rejects(invoke('verify:feishu-check-table', requirement.id), /permission denied/);
    failTableList = false;
    tables = [];
    assert.deepEqual(await invoke('verify:feishu-check-table', requirement.id), { linkId: oldLinkId, exists: false });
    tables = [{ table_id: 'tbl2', name: '新表' }];
    records.delete(replacementIssue.id);
    const newLink = { ...link, url: 'https://test.feishu.cn/base/base1?table=tbl2', tableId: 'tbl2', tableName: '新表' };
    await assert.rejects(invoke('verify:feishu-replace-missing-table', requirement.id, 'stale-link', newLink), /关联已更改/);
    await invoke('verify:feishu-replace-missing-table', requirement.id, oldLinkId, newLink);
    await waitFor(async () => (await getRequirement(requirement.id))!.issues[0].feishuSync?.status === 'synced');
    const recreated = (await getRequirement(requirement.id))!;
    assert.equal(recreated.feishu!.tableId, 'tbl2');
    assert.notEqual(recreated.feishu!.id, oldLinkId);
    assert.equal(recreated.issues[0].feishuSync!.linkId, recreated.feishu!.id);
    assert.ok(records.has(replacementIssue.id), 'existing issue is synchronized to replacement table');
    console.log('Feishu integration tests passed');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { globalThis.fetch = originalFetch; await rm(sandbox, { recursive: true, force: true }); app.exit(typeof process.exitCode === 'number' ? process.exitCode : 0); }
});
