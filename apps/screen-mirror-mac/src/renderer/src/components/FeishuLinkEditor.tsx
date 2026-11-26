import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { FeishuRequirementLink } from '@shared/verify';
import { prepareFeishuLink, type PendingFeishuTable } from '../lib/feishuLink';
import FeishuAppGuide from './FeishuAppGuide';

const readableError = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
type Link = Omit<FeishuRequirementLink, 'id'>;

export interface FeishuLinkEditorHandle {
  prepare: () => Promise<Link | null>;
}

const FeishuLinkEditor = forwardRef<FeishuLinkEditorHandle, {
  initial?: FeishuRequirementLink;
  requirementName: string;
  disabled: boolean;
  onChange: (value: Link | null, valid: boolean) => void;
}>(({ initial, requirementName, disabled, onChange }, ref) => {
  const [enabled, setEnabled] = useState(Boolean(initial));
  const [url, setUrl] = useState(initial?.url ?? '');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [statusError, setStatusError] = useState('');
  const pendingTables = useRef(new Map<string, PendingFeishuTable>());
  const originalLink = useRef(initial);

  useEffect(() => {
    let active = true;
    void window.api.verify.getFeishuCredentialStatus().then(status => {
      if (active) setConfigured(status.configured);
    }).catch(cause => { if (active) setStatusError(readableError(cause)); });
    return () => { active = false; };
  }, []);

  const unchanged = Boolean(initial && url.trim() === initial.url.trim());
  useEffect(() => {
    if (!enabled) onChange(null, true);
    else if (unchanged && originalLink.current) onChange(originalLink.current, true);
    else onChange(null, Boolean(url.trim() && configured));
  }, [enabled, url, configured, unchanged, onChange]);

  useImperativeHandle(ref, () => ({
    prepare: async () => {
      if (!enabled) return null;
      if (unchanged && originalLink.current) return originalLink.current;
      const targetUrl = url.trim();
      if (!targetUrl || !requirementName.trim()) throw new Error('请填写需求名称和飞书多维表格链接');
      if (!configured) throw new Error('请先在 .env 配置飞书应用并重启应用');
      return prepareFeishuLink({
        url: targetUrl,
        requirementName,
        pending: pendingTables.current.get(targetUrl),
        onCreated: pending => pendingTables.current.set(targetUrl, pending),
        api: window.api.verify,
      });
    },
  }), [enabled, unchanged, url, configured, requirementName]);

  return <section className="feishu-editor">
    <label className="feishu-toggle"><input type="checkbox" checked={enabled} disabled={disabled} onChange={event => setEnabled(event.target.checked)} /><span>关联飞书多维表格</span><small>选填</small></label>
    {enabled && <div className="feishu-editor-content">
      <p>在飞书中创建多维表格，并将助手添加为文档应用、授予编辑权限 <FeishuAppGuide /><br />保存需求时将自动新建数据表并配置同步字段。</p>
      {configured === false && <div className="alert error" role="alert">请在 .env 配置文件中设置 FEISHU_APP_ID 和 FEISHU_APP_SECRET，然后重启应用。</div>}
      {statusError && <div className="alert error" role="alert">{statusError}</div>}
      <label className="feishu-url-label">飞书多维表格链接<input className="input" value={url} placeholder="粘贴多维表格链接" disabled={disabled}
        onChange={event => setUrl(event.target.value)} /></label>
      {unchanged && initial ? <p className="feishu-create-hint">已关联数据表：{initial.tableName}</p>
        : <p className="feishu-create-hint">将创建“{requirementName.trim() || '需求名称'} - 验收问题”。数据表创建后保存在飞书中。</p>}
    </div>}
  </section>;
});
FeishuLinkEditor.displayName = 'FeishuLinkEditor';
export default FeishuLinkEditor;
