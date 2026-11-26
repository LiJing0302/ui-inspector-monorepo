import { FEISHU_ISSUE_FIELDS } from './fields';

/** Feishu Bitable API client. Credentials and tokens must never be sent to the renderer. */
export interface FeishuCredentials { appId: string; appSecret: string }
export interface FeishuTable { id: string; name: string }
export interface FeishuField { id: string; name: string; type: number; isPrimary: boolean }
export interface FeishuTarget { appToken: string; tableId: string }
export interface FeishuRecord { id: string; fields: Record<string, unknown> }

interface Envelope<T> { code: number; msg?: string; data?: T }
interface Page<T> { items?: T[]; has_more?: boolean; page_token?: string }

export class FeishuApiError extends Error {
  constructor(message: string, readonly code?: number, readonly httpStatus?: number) {
    super(message);
    this.name = 'FeishuApiError';
  }
}

/** The client uses the Feishu China API, so only accept matching Feishu URLs. */
export function parseFeishuLink(link: string): { type: 'base' | 'wiki'; token: string; tableId?: string } {
  let url: URL;
  try { url = new URL(link.trim()); } catch { throw new Error('请输入完整的飞书多维表格链接'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || !(host === 'feishu.cn' || host.endsWith('.feishu.cn'))) {
    throw new Error('请输入飞书的 HTTPS 表格链接');
  }
  const match = url.pathname.match(/^\/(base|wiki)\/([A-Za-z0-9_-]+)\/?$/);
  if (!match) throw new Error('链接应指向飞书多维表格或知识库节点');
  const tableId = url.searchParams.get('table') || undefined;
  if (tableId && !/^[A-Za-z0-9_-]+$/.test(tableId)) throw new Error('链接中的数据表 ID 无效');
  return { type: match[1] as 'base' | 'wiki', token: match[2], tableId };
}

export class FeishuClient {
  private token?: { value: string; expiresAt: number };
  constructor(private readonly credentials: FeishuCredentials, private readonly baseUrl = 'https://open.feishu.cn', private readonly fetcher: typeof fetch = fetch) {}

  private async request<T>(path: string, init: RequestInit = {}, authenticated = true): Promise<T> {
    const headers = new Headers(init.headers);
    if (authenticated) headers.set('Authorization', `Bearer ${await this.accessToken()}`);
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(20000) });
    } catch (error) {
      throw new FeishuApiError(`连接飞书失败：${error instanceof Error ? error.message : String(error)}`);
    }
    let result: Envelope<T>;
    try { result = await response.json() as Envelope<T>; }
    catch { throw new FeishuApiError(`飞书返回了无法识别的响应（HTTP ${response.status}）`, undefined, response.status); }
    if (!response.ok || result.code !== 0) throw new FeishuApiError(`飞书接口错误${result.code ? ` ${result.code}` : ''}：${result.msg || `HTTP ${response.status}`}`, result.code, response.status);
    return result.data as T;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    // This endpoint places token fields at the top level, not under data.
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: this.credentials.appId, app_secret: this.credentials.appSecret }), signal: AbortSignal.timeout(20000),
      });
    } catch (error) { throw new FeishuApiError(`连接飞书失败：${error instanceof Error ? error.message : String(error)}`); }
    let result: { code: number; msg?: string; tenant_access_token?: string; expire?: number };
    try { result = await response.json() as typeof result; }
    catch { throw new FeishuApiError(`飞书认证响应无效（HTTP ${response.status}）`, undefined, response.status); }
    if (!response.ok || result.code !== 0 || !result.tenant_access_token) throw new FeishuApiError(`飞书认证失败：${result.msg || `HTTP ${response.status}`}`, result.code, response.status);
    this.token = { value: result.tenant_access_token, expiresAt: Date.now() + Math.max(0, (result.expire ?? 7200) - 120) * 1000 };
    return this.token.value;
  }

  private json(method: string, data: unknown): RequestInit {
    return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
  }

  async resolveLink(link: string): Promise<{ appToken: string; tableId?: string }> {
    const parsed = parseFeishuLink(link);
    if (parsed.type === 'base') return { appToken: parsed.token, tableId: parsed.tableId };
    const data = await this.request<{ node?: { obj_type?: string; obj_token?: string } }>(`/open-apis/wiki/v2/spaces/get_node?${new URLSearchParams({ token: parsed.token })}`);
    if (data?.node?.obj_type !== 'bitable' || !data.node.obj_token) throw new Error('此知识库链接不是多维表格');
    return { appToken: data.node.obj_token, tableId: parsed.tableId };
  }

  private async listAll<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ page_size: '100' });
      if (pageToken) params.set('page_token', pageToken);
      const page: Page<T> = await this.request(`${path}?${params}`);
      items.push(...(page?.items ?? []));
      if (page?.has_more && (!page.page_token || page.page_token === pageToken)) throw new Error('飞书分页响应无效');
      pageToken = page?.has_more ? page.page_token : undefined;
    } while (pageToken);
    return items;
  }

  async listTables(appToken: string): Promise<FeishuTable[]> {
    const items = await this.listAll<{ table_id: string; name: string }>(`/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`);
    return items.map(item => ({ id: item.table_id, name: item.name }));
  }

  async createTable(appToken: string, name: string): Promise<FeishuTable> {
    if (!/^[A-Za-z0-9_-]+$/.test(appToken)) throw new Error('无效的多维表格标识');
    const title = name.trim();
    if (!title || title.length > 100) throw new Error('数据表名称应为 1 至 100 个字符');
    const data = await this.request<{ table_id?: string }>(
      `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`,
      this.json('POST', { table: { name: title, fields: FEISHU_ISSUE_FIELDS.map(field => ({ field_name: field.name, type: field.type })) } }),
    );
    if (!data?.table_id) throw new Error('飞书未返回数据表 ID，请先检查表格中是否已创建，避免重复创建');
    return { id: data.table_id, name: title };
  }

  async listFields(target: FeishuTarget): Promise<FeishuField[]> {
    const items = await this.listAll<{ field_id: string; field_name: string; type: number; is_primary?: boolean }>(`${this.tablePath(target)}/fields`);
    return items.map(item => ({ id: item.field_id, name: item.field_name, type: item.type, isPrimary: item.is_primary === true }));
  }

  async createField(target: FeishuTarget, name: string, type: number): Promise<void> {
    await this.request(`${this.tablePath(target)}/fields`, this.json('POST', { field_name: name, type }));
  }

  private tablePath(target: FeishuTarget): string {
    return `/open-apis/bitable/v1/apps/${encodeURIComponent(target.appToken)}/tables/${encodeURIComponent(target.tableId)}`;
  }

  async findRecords(target: FeishuTarget, fieldName: string, issueId: string): Promise<FeishuRecord[]> {
    const records: FeishuRecord[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ page_size: '100' });
      if (pageToken) params.set('page_token', pageToken);
      const data: Page<{ record_id: string; fields: Record<string, unknown> }> = await this.request(`${this.tablePath(target)}/records/search?${params}`, this.json('POST', {
        filter: { conjunction: 'and', conditions: [{ field_name: fieldName, operator: 'is', value: [issueId] }] },
      }));
      if (!data || typeof data !== 'object' || (data.items !== undefined && !Array.isArray(data.items))) throw new Error('飞书记录查询响应无效，无法确认是否已有记录');
      for (const item of data.items ?? []) {
        if (!item || typeof item.record_id !== 'string' || !item.record_id) throw new Error('飞书记录查询响应缺少记录 ID');
        records.push({ id: item.record_id, fields: item.fields });
      }
      if (data?.has_more && (!data.page_token || data.page_token === pageToken)) throw new Error('飞书记录分页响应无效');
      pageToken = data?.has_more ? data.page_token : undefined;
    } while (pageToken);
    return records;
  }

  async createRecord(target: FeishuTarget, fields: Record<string, unknown>, clientToken?: string): Promise<string> {
    const query = clientToken ? `?${new URLSearchParams({ client_token: clientToken })}` : '';
    const data = await this.request<{ record?: { record_id?: string } }>(`${this.tablePath(target)}/records${query}`, this.json('POST', { fields }));
    if (!data?.record?.record_id) throw new Error('飞书未返回新记录 ID，请检查表格后再重试');
    return data.record.record_id;
  }

  async updateRecord(target: FeishuTarget, recordId: string, fields: Record<string, unknown>): Promise<void> {
    await this.request(`${this.tablePath(target)}/records/${encodeURIComponent(recordId)}`, this.json('PUT', { fields }));
  }

  async deleteRecord(target: FeishuTarget, recordId: string): Promise<void> {
    await this.request(`${this.tablePath(target)}/records/${encodeURIComponent(recordId)}`, { method: 'DELETE' });
  }

  async uploadImage(appToken: string, fileName: string, bytes: Uint8Array): Promise<string> {
    const form = new FormData();
    form.set('file_name', fileName);
    form.set('parent_type', 'bitable_image');
    form.set('parent_node', appToken);
    form.set('size', String(bytes.byteLength));
    form.set('file', new Blob([bytes], { type: 'image/png' }), fileName);
    const data = await this.request<{ file_token?: string }>('/open-apis/drive/v1/medias/upload_all', { method: 'POST', body: form });
    if (!data?.file_token) throw new Error('飞书未返回图片素材 ID');
    return data.file_token;
  }
}
