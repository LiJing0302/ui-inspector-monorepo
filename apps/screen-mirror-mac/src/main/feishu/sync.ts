import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FeishuRequirementLink, Issue, RequirementMeta } from '../../types/verify';
import { issueImagePath } from '../store/paths';
import { getRequirement, listRequirements, mutateRequirement, listFeishuDeletions, updateFeishuDeletion, type FeishuDeletion } from '../store/workspace';
import { FeishuApiError, FeishuClient } from './client';
import { loadFeishuCredentials } from './credentials';
import { ensureFeishuFields } from './fields';

let running = false;
let wakeRequested = false;
let timer: NodeJS.Timeout | undefined;

function notify(requirementId: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('verify:feishu-sync-changed', requirementId);
  }
}

function canRun(issue: Issue, link: FeishuRequirementLink, now: number): boolean {
  const sync = issue.feishuSync;
  return Boolean(sync && sync.linkId === link.id && sync.status !== 'synced' && (!sync.retryAt || Date.parse(sync.retryAt) <= now));
}

function makeFields(issue: Issue, link: FeishuRequirementLink, fileTokens: string[]): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    [link.fields.issueId]: issue.id,
    [link.fields.description]: issue.description,
    [link.fields.severity]: issue.severity,
    [link.fields.createdAt]: Date.parse(issue.createdAt),
    [link.fields.images]: fileTokens.length ? fileTokens.map(file_token => ({ file_token })) : null,
  };
  if (link.fields.appName) fields[link.fields.appName] = issue.appName ?? '';
  if (link.fields.platform) fields[link.fields.platform] = issue.platform === 'ios' ? 'iOS' : issue.platform === 'android' ? 'Android' : '';
  if (link.fields.appCarrier) fields[link.fields.appCarrier] = issue.appCarrier === 'app' ? 'App' : issue.appCarrier === 'miniprogram' ? '小程序' : issue.appCarrier === 'h5' ? 'H5' : '';
  if (link.fields.status) fields[link.fields.status] = issue.status === 'open' ? '待处理' : issue.status === 'resolved' ? '已解决' : '已忽略';
  return fields;
}

async function syncOne(requirement: RequirementMeta, issue: Issue): Promise<void> {
  if (!requirement.feishu || !issue.feishuSync) return;
  let link: FeishuRequirementLink = requirement.feishu;
  const revision = issue.feishuSync.revision;
  let recordId = issue.feishuSync.recordId;
  let rejectedDraftToken: string | undefined;
  await mutateRequirement(requirement.id, current => {
    const sync = current.issues.find(item => item.id === issue.id)?.feishuSync;
    if (current.feishu?.id === link.id && sync?.linkId === link.id && sync.revision === revision) {
      sync.status = 'syncing'; delete sync.error; delete sync.retryAt;
    }
  });
  notify(requirement.id);
  try {
    const credentials = await loadFeishuCredentials();
    if (!credentials) throw new Error('请在 .env 配置文件中设置 FEISHU_APP_ID 和 FEISHU_APP_SECRET 后重启应用');
    const client = new FeishuClient(credentials);
    const target = { appToken: link.appToken, tableId: link.tableId };
    const issuePair = requirement.pairs.find(item => item.id === issue.pairId);
    const issueSnapshot = requirement.appSnapshots.find(item => item.id === issuePair?.appSnapshotId);
    const issueIdentity = { ...issue, appName: issue.appName ?? issueSnapshot?.appName, platform: issue.platform ?? issueSnapshot?.platform, appCarrier: issue.appCarrier ?? issueSnapshot?.appCarrier };
    if (!issueIdentity.appName?.trim() || !issueIdentity.appCarrier || !issueIdentity.platform) throw new Error('请先补全该问题对应截图的应用名称、应用形态和系统信息');
    if (!link.fields.appName || !link.fields.platform || !link.fields.appCarrier) {
      const fields = await ensureFeishuFields(client, target);
      const mapping = { appName: fields.find(field => field.name === '应用名称')?.name, platform: fields.find(field => field.name === '系统平台')?.name, appCarrier: fields.find(field => field.type === 1 && field.name === '应用形态')?.name ?? fields.find(field => field.type === 1 && field.name === '应用载体')?.name };
      const occupied = new Set(Object.values(link.fields).filter(Boolean));
      for (const key of ['appName', 'platform', 'appCarrier'] as const) {
        if (!link.fields[key] && mapping[key] && occupied.has(mapping[key]!)) throw new Error(`飞书字段“${mapping[key]}”已被其他信息使用，请修改字段映射`);
      }
      const updated = await mutateRequirement(requirement.id, current => {
        if (current.feishu?.id !== link.id) return undefined;
        current.feishu.fields.appName ??= mapping.appName;
        current.feishu.fields.platform ??= mapping.platform;
        current.feishu.fields.appCarrier ??= mapping.appCarrier;
        return structuredClone(current.feishu);
      });
      if (!updated) return;
      link = updated;
    }
    if (!recordId) {
      const matches = await client.findRecords(target, link.fields.issueId, issue.id);
      if (matches.length > 1) throw new Error('飞书中存在多条相同问题 ID 的记录，请先处理重复记录');
      recordId = matches[0]?.id;
    }
    let appliedRevision = revision;
    let usedDraft = false;
    // When a create response was lost, reuse both the UUID and the exact body. Re-uploading
    // images would change file tokens and cause Feishu to reject an idempotent retry.
    let draft = issue.feishuSync.createRequest;
    if (recordId || !draft) {
      const files = issue.images?.length ? issue.images : issue.image ? [issue.image] : [];
      const fileTokens: string[] = [];
      for (const image of files) {
        if (path.basename(image.fileName) !== image.fileName) throw new Error('问题图片文件名无效');
        const bytes = await readFile(issueImagePath(requirement.id, issue.id, image.fileName));
        fileTokens.push(await client.uploadImage(link.appToken, image.fileName, bytes));
      }
      const fields = makeFields(issueIdentity, link, fileTokens);
      if (recordId) await client.updateRecord(target, recordId, fields);
      else {
        const candidate = { token: randomUUID(), revision, fields };
        draft = await mutateRequirement(requirement.id, current => {
          const sync = current.issues.find(item => item.id === issue.id)?.feishuSync;
          if (current.feishu?.id !== link.id || sync?.linkId !== link.id) return undefined;
          sync.createRequest ??= candidate;
          return structuredClone(sync.createRequest);
        });
        if (!draft) return;
      }
    }
    if (!recordId && draft) {
      usedDraft = true;
      appliedRevision = draft.revision;
      try { recordId = await client.createRecord(target, draft.fields, draft.token); }
      catch (error) {
        // Explicit field/request validation errors mean that no record was written. A changed
        // mapping or issue may therefore be retried with a fresh request and token. Timeouts,
        // transport failures, internal errors, and token conflicts stay ambiguous and keep it.
        if (error instanceof FeishuApiError && error.code !== undefined &&
          ([1254000, 1254001, 1254007, 1254009, 1254010, 1254015, 1254044, 1254045, 1254072, 1254074, 1254106, 1254130].includes(error.code) ||
            (error.code >= 1254060 && error.code <= 1254069))) rejectedDraftToken = draft.token;
        throw error;
      }
    }
    await mutateRequirement(requirement.id, current => {
      const sync = current.issues.find(item => item.id === issue.id)?.feishuSync;
      if (current.feishu?.id !== link.id || sync?.linkId !== link.id) return;
      sync.recordId = recordId;
      sync.attempts = 0;
      delete sync.error; delete sync.retryAt; delete sync.createRequest;
      const missingIdentityFields = usedDraft && draft && [link.fields.appName, link.fields.platform, link.fields.appCarrier].some(field => field && !(field in draft!.fields));
      sync.status = sync.revision === appliedRevision && !missingIdentityFields ? 'synced' : 'pending';
      if (sync.status === 'pending') wakeRequested = true;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await mutateRequirement(requirement.id, current => {
      const sync = current.issues.find(item => item.id === issue.id)?.feishuSync;
      if (current.feishu?.id !== link.id || sync?.linkId !== link.id) return;
      if (recordId) sync.recordId = recordId;
      if (rejectedDraftToken && sync.createRequest?.token === rejectedDraftToken) delete sync.createRequest;
      if (sync.revision !== revision) { sync.status = 'pending'; return; }
      sync.status = 'failed';
      sync.error = message;
      sync.attempts = (sync.attempts ?? 0) + 1;
      sync.retryAt = new Date(Date.now() + Math.min(300_000, 5000 * 2 ** Math.min(sync.attempts - 1, 6))).toISOString();
    }).catch(() => {});
  }
  notify(requirement.id);
}

async function syncDeletion(item: FeishuDeletion): Promise<void> {
  try {
    const credentials = await loadFeishuCredentials();
    if (!credentials) throw new Error('请在 .env 配置文件中设置 FEISHU_APP_ID 和 FEISHU_APP_SECRET 后重启应用');
    const client = new FeishuClient(credentials);
    const target = { appToken: item.link.appToken, tableId: item.link.tableId };
    let recordId = item.recordId;
    if (!recordId) {
      const matches = await client.findRecords(target, item.link.fields.issueId, item.issueId);
      if (matches.length > 1) throw new Error('飞书中存在多条相同问题 ID 的记录，请先处理重复记录');
      recordId = matches[0]?.id;
      // A create may have succeeded even if its response was lost or search is delayed.
      if (!recordId && item.createRequest) {
        try { recordId = await client.createRecord(target, item.createRequest.fields, item.createRequest.token); }
        catch (error) {
          // These validation errors establish that the original create did not write a record.
          if (!(error instanceof FeishuApiError && error.code !== undefined &&
            ([1254000, 1254001, 1254007, 1254009, 1254010, 1254015, 1254044, 1254045, 1254072, 1254074, 1254106, 1254130].includes(error.code) ||
              (error.code >= 1254060 && error.code <= 1254069)))) throw error;
        }
      }
      if (recordId) {
        const savedId = recordId;
        await updateFeishuDeletion(item.issueId, item.link.id, current => { current.recordId = savedId; return false; });
      }
    }
    if (recordId) {
      try { await client.deleteRecord(target, recordId); }
      catch (error) {
        // Treat an explicitly missing record as already deleted (including a lost delete response).
        if (!(error instanceof FeishuApiError && /record.?id.?not.?found|record.*not found/i.test(error.message))) throw error;
      }
    }
    await updateFeishuDeletion(item.issueId, item.link.id, () => true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await updateFeishuDeletion(item.issueId, item.link.id, current => {
      current.attempts = (current.attempts ?? 0) + 1;
      current.error = message;
      current.retryAt = new Date(Date.now() + Math.min(300_000, 5000 * 2 ** Math.min(current.attempts - 1, 6))).toISOString();
      return false;
    });
  }
  notify(item.requirementId);
}

async function drain(): Promise<void> {
  if (running) { wakeRequested = true; return; }
  running = true;
  try {
    do {
      wakeRequested = false;
      const requirements = await listRequirements();
      for (const item of requirements) {
        // The workspace returns shared objects; clone before any async network operation.
        const requirement = structuredClone(item);
        if (!requirement.feishu) continue;
        for (const issue of requirement.issues) {
          if (canRun(issue, requirement.feishu, Date.now())) {
            const current = await getRequirement(requirement.id);
            const latest = current?.issues.find(candidate => candidate.id === issue.id);
            if (current?.feishu?.id === requirement.feishu.id && latest && canRun(latest, current.feishu, Date.now())) {
              await syncOne(structuredClone(current), structuredClone(latest));
            }
          }
        }
      }
      for (const item of await listFeishuDeletions()) {
        if (!item.retryAt || Date.parse(item.retryAt) <= Date.now()) await syncDeletion(item);
      }
    } while (wakeRequested);
  } catch (error) { console.error('[feishu] sync queue:', error); }
  finally { running = false; }
}

export function startFeishuSync(): void {
  if (timer) return;
  timer = setInterval(() => void drain(), 5000);
  timer.unref();
  void drain();
}

export function wakeFeishuSync(): void { void drain(); }

export async function retryFeishuIssue(requirementId: string, issueId: string): Promise<void> {
  await mutateRequirement(requirementId, requirement => {
    const sync = requirement.issues.find(issue => issue.id === issueId)?.feishuSync;
    if (!sync || sync.linkId !== requirement.feishu?.id) throw new Error('此问题没有关联飞书表格');
    sync.status = 'pending'; sync.attempts = 0; delete sync.retryAt; delete sync.error;
  });
  notify(requirementId);
  wakeFeishuSync();
}
