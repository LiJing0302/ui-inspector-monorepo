import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { FeishuRequirementLink, RequirementFrontendOwner, RequirementMeta } from '@shared/verify';
import Select from '../components/Select';
import FeishuLinkEditor, { type FeishuLinkEditorHandle } from '../components/FeishuLinkEditor';

interface RequirementsPageProps {
  /** 打开需求 = 直达验收工作台（素材、配对、画布都在那一个页面里） */
  onOpen: (requirement: RequirementMeta) => void;
  /** 插件直传导入后由 App 递增，用来触发静默重新拉取 */
  reloadToken?: number;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const DEFAULT_PLATFORM = 'APP';
const PLATFORM_OPTIONS = ['APP', 'H5', '小程序'];
const samePlatform = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase();
const initialOwners = (): RequirementFrontendOwner[] => [];

interface CreateRequirementDialogProps {
  name: string;
  description: string;
  owners: RequirementFrontendOwner[];
  editing: boolean;
  initialFeishu?: FeishuRequirementLink;
  feishuValid: boolean;
  onFeishuChange: (value: Omit<FeishuRequirementLink, 'id'> | null, valid: boolean) => void;
  busy: boolean;
  error: string | null;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onOwnersChange: (owners: RequirementFrontendOwner[]) => void;
  onClose: () => void;
  onSubmit: (feishu: Omit<FeishuRequirementLink, 'id'> | null) => Promise<void>;
}

const CreateRequirementDialog: React.FC<CreateRequirementDialogProps> = ({
  name, description, owners, editing, initialFeishu, feishuValid, onFeishuChange, busy, error, onNameChange, onDescriptionChange, onOwnersChange, onClose, onSubmit,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [feishuBusy, setFeishuBusy] = useState(false);
  const [feishuError, setFeishuError] = useState<string | null>(null);
  const feishuEditor = useRef<FeishuLinkEditorHandle>(null);
  const dialogBusy = busy || feishuBusy;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(<dialog ref={dialogRef} className="requirement-create-dialog" aria-labelledby="requirement-create-title"
    onCancel={event => { event.preventDefault(); if (!dialogBusy) onClose(); }}>
    <form onSubmit={event => {
      event.preventDefault();
      if (dialogBusy || !name.trim() || !feishuValid) return;
      setFeishuBusy(true);
      setFeishuError(null);
      void (async () => {
        try {
          const link = await feishuEditor.current!.prepare();
          await onSubmit(link);
        } catch (cause) {
          setFeishuError(cause instanceof Error ? cause.message : String(cause));
        } finally {
          setFeishuBusy(false);
        }
      })();
    }}>
      <header className="requirement-create-header">
        <div><h2 id="requirement-create-title">{editing ? '编辑需求' : '新建需求'}</h2><p>{editing ? '更新需求信息和各端负责人' : '创建后即可导入设计稿并开始验收'}</p></div>
        <button type="button" className="requirement-create-close" aria-label="关闭" disabled={dialogBusy} onClick={onClose}>×</button>
      </header>
      <div className="requirement-create-body">
        <div className="field"><label className="field-label" htmlFor="req-name">需求名称 <span>必填</span></label>
          <input id="req-name" className="input" value={name} placeholder="请输入需求名称" autoFocus
            disabled={dialogBusy} required onChange={event => onNameChange(event.target.value)} />
        </div>
        <div className="field"><label className="field-label" htmlFor="req-desc">描述 <span>选填</span></label>
          <input id="req-desc" className="input" value={description} placeholder="补充版本、验收范围等信息"
            disabled={dialogBusy} onChange={event => onDescriptionChange(event.target.value)} />
        </div>
        <div className="field requirement-owner-field">
          <div className="field-label">前端负责人 <span>选填，可分别维护不同端</span></div>
          <div className="requirement-owner-rows">
            {owners.map((row, index) => <div className="requirement-owner-row" key={index}>
              <Select className="owner-platform" value={row.platform} disabled={dialogBusy} label={`平台 ${index + 1}`} options={(PLATFORM_OPTIONS.includes(row.platform) ? PLATFORM_OPTIONS : [...PLATFORM_OPTIONS, row.platform]).map(value => ({ value, label: value }))}
                onChange={value => onOwnersChange(owners.map((item, i) => i === index ? { ...item, platform: value } : item))} />
              <input className="input owner-name" value={row.owner} placeholder="请输入负责人" disabled={dialogBusy}
                aria-label={`${row.platform}负责人`} onChange={event => onOwnersChange(owners.map((item, i) => i === index ? { ...item, owner: event.target.value } : item))} />
              <button type="button" className="requirement-owner-remove" aria-label={`删除第 ${index + 1} 个负责人`} disabled={dialogBusy}
                onClick={() => onOwnersChange(owners.filter((_, i) => i !== index))}>×</button>
            </div>)}
          </div>
          <button type="button" className="requirement-owner-add" disabled={dialogBusy}
            onClick={() => onOwnersChange([...owners, { platform: PLATFORM_OPTIONS.find(option => !owners.some(row => samePlatform(row.platform, option))) ?? DEFAULT_PLATFORM, owner: '' }])}>＋ 添加平台</button>
        </div>
        <FeishuLinkEditor ref={feishuEditor} initial={initialFeishu} requirementName={name} disabled={dialogBusy} onChange={onFeishuChange} />
        {feishuError && <div className="alert error" role="alert">{feishuError}</div>}
        {error && <div className="alert error" role="alert">{error}</div>}
      </div>
      <footer className="requirement-create-actions">
        <button type="button" className="btn" disabled={dialogBusy} onClick={onClose}>取消</button>
        <button type="submit" className="btn primary" disabled={dialogBusy || !name.trim() || !feishuValid}>{dialogBusy ? '保存中…' : editing ? '保存修改' : '创建需求'}</button>
      </footer>
    </form>
  </dialog>, document.body);
};

const RequirementsPage: React.FC<RequirementsPageProps> = ({ onOpen, reloadToken = 0 }) => {
  const [requirements, setRequirements] = useState<RequirementMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<RequirementMeta | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [ownerRows, setOwnerRows] = useState<RequirementFrontendOwner[]>(initialOwners);
  const [feishuValid, setFeishuValid] = useState(true);
  const handleFeishuChange = useCallback((_value: Omit<FeishuRequirementLink, 'id'> | null, valid: boolean) => { setFeishuValid(valid); }, []);

  /**
   * 刻意**不在这里 setLoading(true)**：`loading` 的初始值已经是 true，
   * 只在首次拉取结束时落回 false。这样插件直传触发的静默刷新（以及新建/删除后的刷新）
   * 不会让列表闪一下「加载中…」，只有真正的首屏才显示。
   */
  const refresh = useCallback(async () => {
    setError(null);
    try {
      setRequirements(await window.api.verify.listRequirements());
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, reloadToken]);

  const handleCreate = useCallback(async (preparedFeishu: Omit<FeishuRequirementLink, 'id'> | null) => {
    const name = newName.trim();
    if (!name) return;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const input = {
        name,
        feishu: preparedFeishu,
        description: newDescription.trim() || undefined,
        frontendOwners: ownerRows.filter(row => row.platform.trim() && row.owner.trim()).map(({ platform, owner }) => ({ platform, owner })),
      };
      const saved = editing ? await window.api.verify.updateRequirement({ id: editing.id, ...input })
        : await window.api.verify.createRequirement(input);
      setNewName('');
      setNewDescription('');
      setOwnerRows(initialOwners());
      setCreating(false);
      await refresh();
      if (!editing) onOpen(saved);
      setEditing(null);
    } catch (cause) {
      setCreateError((cause as Error).message?.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || (editing ? '保存需求失败' : '创建需求失败'));
    } finally {
      setCreateBusy(false);
    }
  }, [editing, newDescription, newName, onOpen, ownerRows, refresh]);

  const handleDelete = useCallback(
    async (requirement: RequirementMeta) => {
      const confirmed = window.confirm(
        `删除需求「${requirement.name}」？\n\n该需求下的设计稿、截图与问题记录都会被一并删除，且不可恢复。`,
      );
      if (!confirmed) return;
      try {
        await window.api.verify.deleteRequirement(requirement.id);
        await refresh();
      } catch (cause) {
        setError((cause as Error).message);
      }
    },
    [refresh],
  );

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">需求列表</h1>
          <p className="page-sub">
            一次 UI 验收 = 一个需求。在里面导入 Figma 设计稿、采集真机截图，然后配对进入验收。
          </p>
        </div>
        <button type="button" className="btn primary" onClick={() => { setEditing(null); setFeishuValid(true); setCreateError(null); setCreating(true); }}>
          新建需求
        </button>
      </div>

      {creating && <CreateRequirementDialog name={newName} description={newDescription} owners={ownerRows} editing={Boolean(editing)} initialFeishu={editing?.feishu} feishuValid={feishuValid} onFeishuChange={handleFeishuChange} busy={createBusy} error={createError}
        onNameChange={setNewName} onDescriptionChange={setNewDescription} onOwnersChange={setOwnerRows}
        onClose={() => { setCreating(false); setEditing(null); setNewName(''); setNewDescription(''); setOwnerRows(initialOwners()); setCreateError(null); }}
        onSubmit={handleCreate} />}

      {error && <div className="alert error">{error}</div>}

      {loading ? (
        <div className="empty">加载中…</div>
      ) : requirements.length === 0 ? (
        <div className="empty">
          还没有需求，点击右上角「新建需求」开始。
        </div>
      ) : (
        <div className="req-grid">
          {requirements.map((requirement) => {
            const frameLevel = requirement.designAssets.filter((asset) => asset.isFrameLevel).length;
            const openIssues = requirement.issues.filter((issue) => issue.status === 'open').length;
            return (
              // 整卡可点：点需求直接进验收工作台，少一次「打开 → 再选入口」
              <div
                className="card req-card clickable"
                key={requirement.id}
                role="button"
                tabIndex={0}
                title="打开验收工作台"
                onClick={() => onOpen(requirement)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onOpen(requirement);
                  }
                }}
              >
                <div className="req-card-head">
                  <span className="req-name">{requirement.name}</span>
                  <span className="req-time">{formatTime(requirement.updatedAt)}</span>
                </div>
                {requirement.description && <div className="req-desc">{requirement.description}</div>}
                {Boolean(requirement.frontendOwners?.length) && <div className="req-owners">
                  {(requirement.frontendOwners ?? []).map((item, index) => <span key={`${item.platform}-${index}`}>{item.platform} · {item.owner}</span>)}
                </div>}
                <div className="req-stats">
                  <span className="stat">
                    设计稿 <b>{requirement.designAssets.length}</b>
                    {frameLevel !== requirement.designAssets.length && (
                      <em title="元素级导出不参与整页匹配">帧级 {frameLevel}</em>
                    )}
                  </span>
                  <span className="stat">
                    截图 <b>{requirement.appSnapshots.length}</b>
                  </span>
                  <span className="stat">
                    配对 <b>{requirement.pairs.length}</b>
                  </span>
                  <span className={`stat${openIssues > 0 ? ' warn' : ''}`}>
                    待修复 <b>{openIssues}</b>
                  </span>
                </div>
                <div className="req-actions">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(requirement);
                    }}
                  >
                    进入验收
                  </button>
                  <button type="button" className="btn" onKeyDown={event => event.stopPropagation()} onClick={event => {
                    event.stopPropagation();
                    setEditing(requirement);
                    setFeishuValid(true);
                    setNewName(requirement.name);
                    setNewDescription(requirement.description ?? '');
                    const existing = requirement.frontendOwners ?? [];
                    setOwnerRows(existing.length ? existing.map(item => ({ ...item, platform: PLATFORM_OPTIONS.find(option => samePlatform(option, item.platform)) ?? item.platform })) : initialOwners());
                    setCreateError(null);
                    setCreating(true);
                  }}>编辑</button>
                  <button
                    type="button"
                    className="btn ghost danger"
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleDelete(requirement);
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
};

export default RequirementsPage;
