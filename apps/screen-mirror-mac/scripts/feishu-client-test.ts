import assert from 'node:assert/strict';
import { FeishuApiError, FeishuClient, parseFeishuLink } from '../src/main/feishu/client';
import { ensureFeishuFields } from '../src/main/feishu/fields';

const calls: Array<{ url: string; init: RequestInit }> = [];
const json = (data: unknown): Response => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
const fetcher: typeof fetch = async (input, init = {}) => {
  const url = String(input);
  calls.push({ url, init });
  if (url.endsWith('/auth/v3/tenant_access_token/internal')) return json({ code: 0, tenant_access_token: 'tenant-token', expire: 7200 });
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer tenant-token');
  if (url.endsWith('/bitable/v1/apps/base123/tables') && init.method === 'POST') {
    const table = JSON.parse(String(init.body)).table;
    assert.equal(table.name, '需求 A - 验收问题');
    assert.deepEqual(table.fields, [
      { field_name: '问题 ID', type: 1 }, { field_name: '问题描述', type: 1 },
      { field_name: '问题图片', type: 17 }, { field_name: '问题等级', type: 1 },
      { field_name: '问题状态', type: 1 }, { field_name: '应用名称', type: 1 },
      { field_name: '系统平台', type: 1 }, { field_name: '应用形态', type: 1 },
      { field_name: '创建时间', type: 5 },
    ]);
    return json({ code: 0, data: { table_id: 'table-new' } });
  }
  if (url.includes('/wiki/v2/spaces/get_node')) return json({ code: 0, data: { node: { obj_type: 'bitable', obj_token: 'base123' } } });
  if (url.includes('/tables?')) return json({ code: 0, data: url.includes('page_token=next') ? { items: [{ table_id: 'table2', name: '表二' }] } : { items: [{ table_id: 'table1', name: '表一' }], has_more: true, page_token: 'next' } });
  if (url.includes('/fields?')) return json({ code: 0, data: { items: [{ field_id: 'f1', field_name: '问题 ID', type: 1, is_primary: true }] } });
  if (url.includes('/records/search?')) {
    assert.equal(JSON.parse(String(init.body)).filter.conditions[0].value[0], 'issue-1');
    return json({ code: 0, data: { items: [{ record_id: 'rec1', fields: { '问题 ID': 'issue-1' } }] } });
  }
  if (url.endsWith('/records') && init.method === 'POST') return json({ code: 0, data: { record: { record_id: 'rec1' } } });
  if (url.endsWith('/records/rec1') && init.method === 'PUT') return json({ code: 0, data: {} });
  if (url.endsWith('/medias/upload_all')) {
    const form = init.body as FormData;
    assert.equal(form.get('parent_type'), 'bitable_image');
    assert.equal(form.get('parent_node'), 'base123');
    assert.equal(form.get('size'), '3');
    assert.equal((form.get('file') as Blob).size, 3);
    return json({ code: 0, data: { file_token: 'file1' } });
  }
  throw new Error(`Unexpected request ${url}`);
};

async function main(): Promise<void> {
  assert.deepEqual(parseFeishuLink('https://tenant.feishu.cn/base/base123?table=table1'), { type: 'base', token: 'base123', tableId: 'table1' });
  assert.throws(() => parseFeishuLink('https://feishu.cn.attacker.example/base/base123'));
  assert.throws(() => parseFeishuLink('http://tenant.feishu.cn/base/base123'));
  assert.throws(() => parseFeishuLink('https://tenant.larksuite.com/base/base123')); // Lark credentials use a different API host.
  const client = new FeishuClient({ appId: 'id', appSecret: 'secret' }, 'https://mock.invalid', fetcher);
  assert.deepEqual(await client.createTable('base123', ' 需求 A - 验收问题 '), { id: 'table-new', name: '需求 A - 验收问题' });
  await assert.rejects(() => client.createTable('base123', ' '), /数据表名称/);
  await assert.rejects(() => client.createTable('../invalid', '需求'), /标识/);
  assert.deepEqual(await client.resolveLink('https://tenant.feishu.cn/wiki/wiki123?table=table1'), { appToken: 'base123', tableId: 'table1' });
  assert.deepEqual(await client.listTables('base123'), [{ id: 'table1', name: '表一' }, { id: 'table2', name: '表二' }]);
  // New table's primary field is reused; reinitialization must not create duplicates.
  const createdFields = [
    { id: 'primary', name: '问题 ID', type: 1, isPrimary: true },
  ];
  const fakeClient = {
    listFields: async () => createdFields.map(field => ({ ...field })),
    createField: async (_target: unknown, name: string, type: number) => {
      assert.ok(!createdFields.some(field => field.name === name));
      createdFields.push({ id: `field${createdFields.length}`, name, type, isPrimary: false });
    },
  } as unknown as FeishuClient;
  const createdTarget = { appToken: 'base123', tableId: 'table-new' };
  await ensureFeishuFields(fakeClient, createdTarget);
  await ensureFeishuFields(fakeClient, createdTarget);
  assert.equal(createdFields.length, 9);
  assert.deepEqual(createdFields.map(field => field.name), ['问题 ID', '问题描述', '问题图片', '问题等级', '问题状态', '应用名称', '系统平台', '应用形态', '创建时间']);
  assert.equal(createdFields[0].name, '问题 ID');
  assert.equal(createdFields[0].isPrimary, true);
  createdFields.find(field => field.name === '应用形态')!.name = '应用载体';
  await ensureFeishuFields(fakeClient, createdTarget);
  assert.equal(createdFields.length, 9, 'legacy application-form field is reused');
  assert.ok(!createdFields.some(field => field.name === '应用形态'));
  const target = { appToken: 'base123', tableId: 'table1' };
  assert.deepEqual(await client.listFields(target), [{ id: 'f1', name: '问题 ID', type: 1, isPrimary: true }]);
  assert.equal((await client.findRecords(target, '问题 ID', 'issue-1'))[0]?.id, 'rec1');
  assert.equal(await client.uploadImage('base123', 'capture.png', new Uint8Array([1, 2, 3])), 'file1');
  assert.equal(await client.createRecord(target, { '问题 ID': 'issue-1' }), 'rec1');
  await client.updateRecord(target, 'rec1', { '问题 ID': 'issue-1' });
  assert.equal(calls.filter(call => call.url.includes('tenant_access_token')).length, 1);
  const broken = (data: unknown): FeishuClient => new FeishuClient({ appId: 'id', appSecret: 'secret' }, 'https://mock.invalid', async input =>
    String(input).includes('tenant_access_token') ? json({ code: 0, tenant_access_token: 't' }) : json(data));
  await assert.rejects(() => broken({ code: 0 }).createTable('base123', '需求'), /避免重复创建/);
  await assert.rejects(() => broken({ code: 0 }).findRecords(target, '问题 ID', 'issue-1'), /查询响应无效/);
  await assert.rejects(() => broken({ code: 0, data: { items: [{}] } }).findRecords(target, '问题 ID', 'issue-1'), /缺少记录 ID/);
  const failing = new FeishuClient({ appId: 'id', appSecret: 'bad' }, 'https://mock.invalid', async () => json({ code: 999, msg: 'bad credentials' }));
  await assert.rejects(() => failing.listTables('base'), FeishuApiError);
  console.log('Feishu API client tests passed');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
