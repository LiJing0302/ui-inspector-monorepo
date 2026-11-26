/** Launched by the integration test as a fresh Electron process using the same workspace. */
import { app } from 'electron';
import assert from 'node:assert/strict';
import { getRequirement, initWorkspace } from '../src/main/store/workspace';
import { startFeishuSync } from '../src/main/feishu/sync';
const userData = process.argv[2];
const requirementId = process.argv[3];
const draftIssueId = process.argv[4];
let draft: { token: string; fields: Record<string, unknown> } | undefined;
if (!userData || !requirementId) throw new Error('Missing restart test arguments');
app.setPath('userData', userData);
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  if (url.includes('/tenant_access_token/internal')) return json({ code: 0, tenant_access_token: 'token', expire: 7200 });
  if (draftIssueId && url.includes('/records/search')) return json({ code: 0, data: { items: [] } });
  if (draftIssueId && /\/records\?/.test(url) && init.method === 'POST') {
    assert.equal(new URL(url).searchParams.get('client_token'), draft?.token);
    assert.deepEqual(JSON.parse(String(init.body)).fields, draft?.fields);
    return json({ code: 0, data: { record: { record_id: 'rec-restarted' } } });
  }
  if (draftIssueId && url.includes('/medias/upload_all')) throw new Error('A persisted create must not re-upload images');
  if (url.includes('/medias/upload_all')) return json({ code: 0, data: { file_token: 'restart-file' } });
  if (url.includes('/records/rec1') && init.method === 'PUT') return json({ code: 0, data: {} });
  throw new Error(`Unexpected restart request: ${url}`);
};
app.whenReady().then(async () => {
  try {
    await initWorkspace();
    if (draftIssueId) {
      draft = (await getRequirement(requirementId))?.issues.find(item => item.id === draftIssueId)?.feishuSync?.createRequest;
      assert.ok(draft, 'restart should load the pending create request from disk');
    }
    startFeishuSync();
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      const issues = (await getRequirement(requirementId))?.issues;
      const issue = draftIssueId ? issues?.find(item => item.id === draftIssueId) : issues?.[0];
      if (issue?.feishuSync?.status === 'synced') { console.log('Restart sync recovered'); app.exit(0); return; }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Restart sync did not recover');
  } catch (error) { console.error(error); app.exit(1); }
});
