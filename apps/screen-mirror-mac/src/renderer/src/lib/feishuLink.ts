import type { FeishuFieldInfo } from '@shared/ipc';
import type { FeishuFieldMapping } from '@shared/verify';

type FieldKey = keyof FeishuFieldMapping;
const FIELDS: Array<{ key: FieldKey; label: string; type: number; required: boolean; aliases: string[] }> = [
  { key: 'issueId', label: '问题 ID', type: 1, required: true, aliases: ['问题 ID', '问题ID', 'issue id'] },
  { key: 'description', label: '问题描述', type: 1, required: true, aliases: ['问题描述', '描述', '问题'] },
  { key: 'severity', label: '问题等级', type: 1, required: true, aliases: ['问题等级', '等级', '优先级'] },
  { key: 'createdAt', label: '创建时间', type: 5, required: true, aliases: ['创建时间', '日期'] },
  { key: 'images', label: '问题图片', type: 17, required: true, aliases: ['问题图片', '截图', '图片', '附件'] },
  { key: 'appName', label: '应用名称', type: 1, required: true, aliases: ['应用名称'] },
  { key: 'platform', label: '系统平台', type: 1, required: true, aliases: ['系统平台'] },
  { key: 'appCarrier', label: '应用形态', type: 1, required: true, aliases: ['应用形态', '应用载体'] },
  { key: 'status', label: '问题状态', type: 1, required: false, aliases: ['问题状态', '状态'] },
];

export function mapFeishuIssueFields(fields: FeishuFieldInfo[]): FeishuFieldMapping {
  const mapping: Partial<FeishuFieldMapping> = {};
  for (const spec of FIELDS) {
    const field = fields.find(item => item.type === spec.type && spec.aliases.some(alias => alias.toLowerCase() === item.name.toLowerCase()));
    if (!field && spec.required) throw new Error(`飞书数据表缺少${spec.label}字段，请重试初始化`);
    if (field) mapping[spec.key] = field.name;
  }
  const values = Object.values(mapping);
  if (new Set(values).size !== values.length) throw new Error('飞书数据表字段重复，请检查后重试');
  return mapping as FeishuFieldMapping;
}

export function feishuTableUrl(url: string, tableId: string): string {
  const parsed = new URL(url.trim());
  parsed.searchParams.set('table', tableId);
  parsed.searchParams.delete('view');
  return parsed.toString();
}

export interface PendingFeishuTable { url: string; appToken: string; table: { id: string; name: string } }
interface FeishuPreparationApi {
  resolveFeishuLink: (url: string) => Promise<{ appToken: string }>;
  createFeishuTable: (input: { appToken: string; name: string }) => Promise<{ id: string; name: string }>;
  ensureFeishuFields: (input: { appToken: string; tableId: string }) => Promise<FeishuFieldInfo[]>;
}
const readableError = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');

export async function prepareFeishuLink(input: {
  url: string;
  requirementName: string;
  pending: PendingFeishuTable | undefined;
  onCreated: (pending: PendingFeishuTable) => void;
  api: FeishuPreparationApi;
}) {
  const url = input.url.trim();
  let pending = input.pending?.url === url ? input.pending : undefined;
  if (!pending) {
    let appToken: string;
    try { appToken = (await input.api.resolveFeishuLink(url)).appToken; }
    catch (cause) { throw new Error(`连接飞书多维表格失败：${readableError(cause)}`); }
    let table: PendingFeishuTable['table'];
    try { table = await input.api.createFeishuTable({ appToken, name: `${input.requirementName.trim()} - 验收问题` }); }
    catch (cause) { throw new Error(`创建数据表失败：${readableError(cause)}。若请求超时，请先在飞书中检查是否已创建，避免重复创建。`); }
    pending = { url, appToken, table };
    input.onCreated(pending);
  }
  try {
    const fields = await input.api.ensureFeishuFields({ appToken: pending.appToken, tableId: pending.table.id });
    return { url: feishuTableUrl(url, pending.table.id), appToken: pending.appToken,
      tableId: pending.table.id, tableName: pending.table.name, fields: mapFeishuIssueFields(fields) };
  } catch (cause) {
    throw new Error(`数据表“${pending.table.name}”已创建，字段初始化失败：${readableError(cause)}。请重试，将继续使用此表。`);
  }
}
