import { identityText } from './SnapshotFilters';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Issue } from '@shared/verify';
import { issueImageUrl } from '../lib/assets';
import CollapseChevron from './CollapseChevron';

const issueTime = (value: string): string => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
};

const ImageViewer: React.FC<{ url: string; onClose: () => void }> = ({ url, onClose }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onCloseRef.current(); }
      else if (event.key === 'Tab') { event.preventDefault(); closeRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); if (opener?.isConnected) opener.focus(); };
  }, []);
  return createPortal(<div className="issue-viewer-backdrop" onClick={onClose}>
    <div className="issue-viewer" role="dialog" aria-modal="true" aria-label="问题图片预览" onClick={event => event.stopPropagation()}>
      <button type="button" ref={closeRef} className="issue-viewer-close" aria-label="关闭图片预览" onClick={onClose}>×</button>
      <img src={url} alt="问题图片大图" />
    </div>
  </div>, document.body);
};

const IssueList: React.FC<{ issues: Issue[]; onChanged: () => void }> = ({ issues, onChanged }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ordered = [...issues].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const remove = async (issue: Issue) => {
    if (!window.confirm('确定删除这条问题及其图片吗？飞书多维表格中的对应记录也会删除，且不可恢复。飞书同步失败时会自动重试。')) return;
    setDeleting(issue.id);
    setError(null);
    try { await window.api.verify.deleteIssue(issue.id); onChanged(); }
    catch (cause) { setError((cause as Error).message || '删除问题失败'); }
    finally { setDeleting(null); }
  };
  return <div className={`issue-list${collapsed ? ' collapsed' : ''}`}>
    <button type="button" className="panel-collapse-control issue-list-heading" aria-expanded={!collapsed}
      aria-controls="issue-list-content" onClick={() => setCollapsed(value => !value)}>
      <CollapseChevron collapsed={collapsed} />
      <strong>本页问题</strong><span className="issue-list-count">{ordered.length}</span>
    </button>
    <div id="issue-list-content" className="issue-list-scroll" hidden={collapsed}>
      {error && <div className="issue-list-error" role="alert">{error}</div>}
      {ordered.length === 0 ? <div className="issue-list-empty">本页还没有问题记录</div> : ordered.map(issue => {
        const images = issue.images?.length ? issue.images : issue.image ? [issue.image] : [];
        const urls = images.map(image => issueImageUrl(issue.requirementId, issue.id, image.fileName));
        return <details className="issue-list-card" key={issue.id}>
          <summary className="issue-list-summary">
            <div className="issue-list-main"><div className="issue-list-title">
              <span className={`issue-severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span>
              <span className="issue-list-description">{issue.description}</span>
            </div><time dateTime={issue.createdAt}>{issueTime(issue.createdAt)}</time>
            {issue.feishuSync && <span className={`issue-feishu-status ${issue.feishuSync.status}`}>
              {issue.feishuSync.status === 'synced' ? '已同步飞书' : issue.feishuSync.status === 'failed' ? '飞书同步失败' : '正在同步飞书'}
            </span>}
            {issue.status !== 'open' && <span className="issue-list-status">{issue.status === 'resolved' ? '已解决' : '已忽略'}</span>}</div>
            {urls[0] && <span className="issue-list-thumb"><img src={urls[0]} alt="" />
              {urls.length > 1 && <span>+{urls.length - 1}</span>}</span>}
          </summary>
          <div className="issue-list-detail">
            <p>{issue.description}</p>
            <div className="snapshot-identity">{identityText(issue)}</div>
            {urls.length > 0 && <div className="issue-list-images">{urls.map((url, index) => <button type="button" key={url}
              aria-label={`查看第 ${index + 1} 张问题图片`} onClick={() => setViewer(url)}><img src={url} alt="" /></button>)}</div>}
            {issue.feishuSync?.status === 'failed' && <div className="issue-feishu-error" role="status">
              <span>{issue.feishuSync.error || '同步失败'}</span>
              <button type="button" className="feishu-link-button" disabled={retrying !== null} onClick={() => {
                setRetrying(issue.id); setError(null);
                void window.api.verify.retryFeishuIssue(issue.requirementId, issue.id).then(onChanged)
                  .catch(cause => setError((cause as Error).message || '重试失败')).finally(() => setRetrying(null));
              }}>{retrying === issue.id ? '重试中…' : '立即重试'}</button>
            </div>}
            <button type="button" className="issue-list-delete" disabled={deleting !== null} onClick={() => void remove(issue)}>
              {deleting === issue.id ? '删除中…' : '删除问题'}
            </button>
          </div>
        </details>;
      })}
    </div>
    {viewer && <ImageViewer url={viewer} onClose={() => setViewer(null)} />}
  </div>;
};

export default IssueList;
