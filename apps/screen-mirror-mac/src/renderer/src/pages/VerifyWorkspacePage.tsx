import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { MatchPairMeta, PairDraft, RequirementMeta } from '@shared/verify';
import type { ExportPairDebugResult, VerifyPairView } from '@shared/ipc';

import CanvasBoard from '../components/CanvasBoard';
import MatchBoard from '../components/MatchBoard';
import PairList from '../components/PairList';
import { canvasMaterialSignature, canvasSessionKey, dropCanvasSession } from '../hooks/useCanvasSession';
import { prepareFeishuLink, type PendingFeishuTable } from '../lib/feishuLink';

interface VerifyWorkspacePageProps {
  requirementId: string;
  headerCenter: HTMLElement | null;
  onBack: () => void;
  onNameChange: (name: string) => void;
  /** 插件直传导入后由 App 递增，用来触发静默重新拉取（素材与配对会变） */
  reloadToken?: number;
}

type WorkspaceTab = 'match' | 'canvas';

const MissingFeishuTableDialog: React.FC<{ tableName: string; busy: boolean; error: string | null; onIgnore: () => void; onCreate: () => void }> = ({ tableName, busy, error, onIgnore, onCreate }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return createPortal(<dialog ref={ref} className="requirement-create-dialog missing-feishu-dialog" aria-labelledby="missing-feishu-title"
    onCancel={event => { event.preventDefault(); if (!busy) onIgnore(); }}>
    <div className="requirement-create-header"><div><h2 id="missing-feishu-title">找不到飞书数据表</h2></div></div>
    <div className="missing-feishu-body">
      <p>关联的数据表“{tableName}”已找不到，可能已在飞书中被删除。</p>
      <p>自动创建后，将在原多维表格中新建数据表，并重新同步本需求的已有问题。选择忽略可继续使用需求，飞书同步暂时无法完成。</p>
      {error && <div className="alert error" role="alert">{error}</div>}
    </div>
    <div className="requirement-create-actions">
      <button type="button" className="btn" disabled={busy} onClick={onIgnore}>忽略</button>
      <button type="button" className="btn primary" disabled={busy} onClick={onCreate}>{busy ? '创建中…' : '自动创建表'}</button>
    </div>
  </dialog>, document.body);
};

/**
 * 验收工作台：一次验收的全部动作都在这一个页面里完成。
 *
 * 顶部两个 tab 切换工作模式，下方为完整画布，配对列表与节点面板悬浮在两侧。
 * 左侧配对列表是导航主轴，内容区包含
 * 「页面匹配」（组织素材、替换配对两侧）与「画布验收」（逐页比对）。
 *
 * 之所以不再拆「需求详情 / 匹配 / 画布」三张页面：素材、配对、验收是同一件事的
 * 三个阶段，来回跳页会让「我现在在改哪个配对」这个核心上下文丢失。
 */
const VerifyWorkspacePage: React.FC<VerifyWorkspacePageProps> = ({
  requirementId,
  headerCenter,
  onBack,
  onNameChange,
  reloadToken = 0,
}) => {
  const [requirement, setRequirement] = useState<RequirementMeta | null>(null);
  const [pairs, setPairs] = useState<VerifyPairView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletionStatus, setDeletionStatus] = useState<{ pending: number; error?: string }>({ pending: 0 });
  const [dismissedDeletionError, setDismissedDeletionError] = useState<string | null>(null);
  const [dismissedIssueErrors, setDismissedIssueErrors] = useState<Record<string, string>>({});
  const [missingFeishuLinkId, setMissingFeishuLinkId] = useState<string | null>(null);
  const [recreateBusy, setRecreateBusy] = useState(false);
  const [recreateError, setRecreateError] = useState<string | null>(null);
  const pendingFeishuTable = useRef<PendingFeishuTable>();

  const [tab, setTab] = useState<WorkspaceTab>('canvas');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PairDraft | null>(null);
  const [toolbarContainer, setToolbarContainer] = useState<HTMLDivElement | null>(null);
  const [panelContainer, setPanelContainer] = useState<HTMLDivElement | null>(null);
  const [openPanel, setOpenPanel] = useState<'pairs' | 'layers' | null>('pairs');

  /** 正在导出的配对 id（按钮转「导出中…」）；同一时刻只允许一个 */
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportPairDebugResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  // 首次载入按「有没有配对」决定落哪个 tab；之后不再覆盖用户的手动切换
  const initedForRef = useRef<string>('');

  const load = useCallback(async (createdPairId?: string): Promise<void> => {
    setError(null);
    try {
      const [req, views, deletions] = await Promise.all([
        window.api.verify.getRequirement(requirementId),
        window.api.verify.getPairs(requirementId),
        window.api.verify.getFeishuDeletionStatus(requirementId),
      ]);
      setDeletionStatus(deletions);
      if (createdPairId && !views.some(view => view.meta.id === createdPairId)) {
        throw new Error('配对已保存，但暂时无法加载，请刷新后查看');
      }
      setRequirement(req);
      setPairs(views);
      if (req) onNameChange(req.name);

      setActiveId((current) =>
        createdPairId ?? (views.some((view) => view.meta.id === current) ? current : (views[0]?.meta.id ?? null)),
      );
      if (createdPairId) setDraft(null);

      if (initedForRef.current !== requirementId) {
        initedForRef.current = requirementId;
        // 没有配对时画布是空的，直接落到「页面匹配」才有事可做
        setTab(views.length > 0 ? 'canvas' : 'match');
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onNameChange, requirementId]);

  useEffect(() => {
    void load();
  }, [load, reloadToken]);

  useEffect(() => {
    let cancelled = false;
    setMissingFeishuLinkId(null);
    pendingFeishuTable.current = undefined;
    void window.api.verify.checkFeishuTable(requirementId).then(result => {
      if (!cancelled && result && !result.exists) setMissingFeishuLinkId(result.linkId);
    }).catch(cause => {
      if (!cancelled) setError(`检查飞书数据表失败：${(cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')}`);
    });
    return () => { cancelled = true; };
  }, [requirementId]);

  const recreateFeishuTable = useCallback(async () => {
    if (!requirement?.feishu || !missingFeishuLinkId || recreateBusy) return;
    setRecreateBusy(true);
    setRecreateError(null);
    try {
      const link = await prepareFeishuLink({
        url: requirement.feishu.url, requirementName: requirement.name, pending: pendingFeishuTable.current,
        onCreated: pending => { pendingFeishuTable.current = pending; }, api: window.api.verify,
      });
      const updated = await window.api.verify.replaceMissingFeishuTable(requirement.id, missingFeishuLinkId, link);
      setRequirement(updated);
      setMissingFeishuLinkId(null);
      pendingFeishuTable.current = undefined;
    } catch (cause) {
      setRecreateError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
    } finally { setRecreateBusy(false); }
  }, [requirement, missingFeishuLinkId, recreateBusy]);

  useEffect(() => {
    if (!deletionStatus.error) setDismissedDeletionError(null);
  }, [deletionStatus.error]);

  useEffect(() => {
    setDismissedIssueErrors(current => {
      const next = Object.fromEntries(Object.entries(current).filter(([id, message]) =>
        requirement?.issues.some(issue => issue.id === id && issue.feishuSync?.status === 'failed' && (issue.feishuSync.error || '同步失败') === message),
      ));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [requirement]);

  useEffect(() => window.api.verify.onFeishuSyncChanged(id => {
    if (id !== requirementId) return;
    void window.api.verify.getRequirement(id).then(setRequirement).catch(() => {});
    void window.api.verify.getFeishuDeletionStatus(id).then(setDeletionStatus).catch(() => {});
  }), [requirementId]);

  const pairMetas: MatchPairMeta[] = useMemo(() => pairs.map((view) => view.meta), [pairs]);

  const activePair = useMemo(
    () => pairMetas.find((pair) => pair.id === activeId) ?? null,
    [activeId, pairMetas],
  );

  /** 画布 tab 当前展示的配对：选中项，或退回第一个 */
  const canvasPair = useMemo(
    () => pairs.find((view) => view.meta.id === activeId) ?? pairs[0] ?? null,
    [activeId, pairs],
  );

  const designById = useMemo(
    () => new Map((requirement?.designAssets ?? []).map((asset) => [asset.id, asset])),
    [requirement],
  );
  const appById = useMemo(
    () => new Map((requirement?.appSnapshots ?? []).map((snapshot) => [snapshot.id, snapshot])),
    [requirement],
  );
  const issueCountByPair = useMemo(
    () => new Map(pairs.map((view) => [view.meta.id, view.issueCount])),
    [pairs],
  );

  /** 替换的目标：草稿优先（正在新建），否则是左列表选中的配对 */
  const targetDesignId = draft ? (draft.designAssetId ?? null) : (activePair?.designAssetId ?? null);
  const targetAppId = draft ? (draft.appSnapshotId ?? null) : (activePair?.appSnapshotId ?? null);

  /** 目标设计稿已配过对的截图（同一设计稿可以对多张截图） */
  const pairedAppIds = useMemo(() => {
    if (!targetDesignId) return new Set<string>();
    return new Set(
      pairMetas
        .filter((pair) => pair.designAssetId === targetDesignId)
        .map((pair) => pair.appSnapshotId),
    );
  }, [pairMetas, targetDesignId]);

  /** 草稿两侧都齐了 → 落库，并选中新建出来的配对 */
  const commitDraft = useCallback(
    async (completed: Required<PairDraft>): Promise<void> => {
      try {
        const created = await window.api.verify.savePair({
          requirementId,
          designAssetId: completed.designAssetId,
          appSnapshotId: completed.appSnapshotId,
        });
        await load(created.id);
      } catch (cause) {
        setError((cause as Error).message);
      }
    },
    [load, requirementId],
  );

  const handlePickDesign = useCallback(
    (designAssetId: string): void => {
      if (draft) {
        const next: PairDraft = { ...draft, designAssetId };
        if (next.appSnapshotId) {
          void commitDraft({ designAssetId, appSnapshotId: next.appSnapshotId });
        } else {
          setDraft(next);
        }
        return;
      }
      // 一个配对都没有时，点素材本身就是「我要开始配对」的意图，
      // 直接开草稿比让人去找那个按钮更顺 —— 否则这一下点击是静默无反应的。
      if (!activePair) {
        setDraft({ designAssetId });
        return;
      }
      void (async () => {
        try {
          await window.api.verify.savePair({
            requirementId,
            pairId: activePair.id,
            designAssetId,
            appSnapshotId: activePair.appSnapshotId,
          });
          await load();
        } catch (cause) {
          setError((cause as Error).message);
        }
      })();
    },
    [activePair, commitDraft, draft, load, requirementId],
  );

  const handlePickApp = useCallback(
    (appSnapshotId: string): void => {
      if (draft) {
        const next: PairDraft = { ...draft, appSnapshotId };
        if (next.designAssetId) {
          void commitDraft({ designAssetId: next.designAssetId, appSnapshotId });
        } else {
          setDraft(next);
        }
        return;
      }
      if (!activePair) {
        setDraft({ appSnapshotId });
        return;
      }
      void (async () => {
        try {
          await window.api.verify.savePair({
            requirementId,
            pairId: activePair.id,
            designAssetId: activePair.designAssetId,
            appSnapshotId,
          });
          await load();
        } catch (cause) {
          setError((cause as Error).message);
        }
      })();
    },
    [activePair, commitDraft, draft, load, requirementId],
  );

  /**
   * 导出配对调试包。
   *
   * 主进程会**重新读盘、重新归一化、重新跑一遍匹配**，而不是把上一次验收的结果转存 ——
   * 排查输入侧问题（为什么匹配 0）时，最怕的就是导出的是「另一次运行」的中间态。
   */
  const handleExportPair = useCallback(
    (pairId: string): void => {
      setExportingId(pairId);
      setExportError(null);
      void (async () => {
        try {
          const result = await window.api.verify.exportPairDebug({ requirementId, pairId });
          setExportResult(result);
        } catch (cause) {
          setExportError((cause as Error).message);
        } finally {
          setExportingId(null);
        }
      })();
    },
    [requirementId],
  );

  const copyExportPath = useCallback((): void => {
    const file = exportResult?.file;
    if (!file) return;
    void navigator.clipboard.writeText(file).catch(() => {
      // 剪贴板不可用（如非安全上下文）时不报错：路径在提示条里是可选中复制的
    });
  }, [exportResult]);

  const handleDeletePair = useCallback(
    (pairId: string): void => {
      const confirmed = window.confirm('删除这个配对？\n\n该配对下已记录的问题及其在飞书多维表格中的对应记录也会一并删除，且不可恢复。飞书同步失败时会自动重试。');
      if (!confirmed) return;
      void (async () => {
        try {
          await window.api.verify.deletePair(pairId);
          // 配对没了，它的画布会话也没有主语了 —— 顺手清掉，别留着几百节点的选中引用
          dropCanvasSession(pairId);
          await load();
        } catch (cause) {
          setError((cause as Error).message);
        }
      })();
    },
    [load],
  );

  /**
   * 删除一份素材（设计稿 / 截图）。两侧语义完全一致，只有数组与提示文案不同。
   *
   * 确认框里报出**会被连带删除的配对数量**：一份设计稿可以对多张截图、一张截图
   * 也可以对多份设计稿，「删掉一张卡片」听起来只影响一个格子，实际可能是整页的
   * 配对一起消失 —— 代价先摆出来，再让用户决定。
   */
  const handleDeleteAsset = useCallback(
    (kind: 'design' | 'app', assetId: string): void => {
      const label =
        kind === 'design'
          ? (designById.get(assetId)?.name ?? '')
          : (appById.get(assetId)?.label ?? '');
      if (!label) return;

      const cascaded = pairMetas.filter((pair) =>
        kind === 'design' ? pair.designAssetId === assetId : pair.appSnapshotId === assetId,
      ).length;
      const detail =
        cascaded > 0
          ? `引用它的 ${cascaded} 个配对、其下的问题及飞书多维表格中的对应记录会一并删除，不可恢复。飞书同步失败时会自动重试。`
          : '当前没有任何配对它，删除后不影响已有验收内容。';

      const confirmed = window.confirm(
        `删除${kind === 'design' ? '设计稿' : '截图'}「${label}」？\n\n${detail}`,
      );
      if (!confirmed) return;

      void (async () => {
        try {
          const input = { requirementId, assetId };
          if (kind === 'design') await window.api.verify.deleteDesignAsset(input);
          else await window.api.verify.deleteSnapshot(input);

          // 草稿若正引用着刚删掉的素材，退回「未选」——
          // 否则它会卡在一个指向已不存在 id 的空引用上，两侧永远凑不齐。
          setDraft((current) => {
            if (!current) return current;
            const referenced = kind === 'design' ? current.designAssetId : current.appSnapshotId;
            return referenced === assetId ? null : current;
          });
          await load();
        } catch (cause) {
          setError((cause as Error).message);
        }
      })();
    },
    [appById, designById, load, pairMetas, requirementId],
  );

  if (loading && !requirement) {
    return (
      <main className="workspace">
        <div className="empty">加载需求…</div>
      </main>
    );
  }

  if (!requirement) {
    return (
      <main className="workspace">
        <div className="workspace-main">
          <div className="alert error">{error ?? '需求不存在或已被删除'}</div>
          <div className="head-actions">
            <button type="button" className="btn" onClick={onBack}>
              返回需求列表
            </button>
          </div>
        </div>
      </main>
    );
  }

  const canCreate = requirement.designAssets.length > 0 && requirement.appSnapshots.length > 0;

  /**
   * 画布页两侧素材的**内容指纹**：两侧 id + 各自的写入时间。
   *
   * 时间戳不能省：插件直传选「覆盖」时复用原 id 只换内容，只看 id 会把「重新导出的
   * 同一帧」当成同一份素材。它同时进 key 与画布会话的签名 —— 两者必须同源。
   */
  const canvasSignature = canvasPair
    ? canvasMaterialSignature({
        designAssetId: canvasPair.meta.designAssetId,
        designImportedAt: designById.get(canvasPair.meta.designAssetId)?.importedAt,
        appSnapshotId: canvasPair.meta.appSnapshotId,
        appCapturedAt: appById.get(canvasPair.meta.appSnapshotId)?.capturedAt,
      })
    : '';

  const layersAvailable = tab === 'canvas' && !!canvasPair;
  const activePanel = openPanel === 'layers' && !layersAvailable ? 'pairs' : openPanel;

  return (
    <main className="workspace">
      {missingFeishuLinkId && requirement.feishu?.id === missingFeishuLinkId && <MissingFeishuTableDialog tableName={requirement.feishu.tableName} busy={recreateBusy} error={recreateError} onIgnore={() => setMissingFeishuLinkId(null)} onCreate={() => void recreateFeishuTable()} />}
      {headerCenter && createPortal(
        <nav className="workspace-tabs" aria-label="验收工作区视图">
          <button
            type="button"
            className={`workspace-tab${tab === 'match' ? ' active' : ''}`}
            aria-pressed={tab === 'match'}
            onClick={() => setTab('match')}
          >
            页面匹配
          </button>
          <button
            type="button"
            className={`workspace-tab${tab === 'canvas' ? ' active' : ''}`}
            aria-pressed={tab === 'canvas'}
            onClick={() => setTab('canvas')}
          >
            画布验收
            {pairs.length > 0 && <span className="tab-count">{pairs.length}</span>}
          </button>
        </nav>, headerCenter)}

      <div className="workspace-content" role="region" aria-label="画布">
        <div className="workspace-tools" ref={setToolbarContainer} />
        <div className="workspace-notifications" aria-live="polite">
          {error && <div className="workspace-notification error" role="alert">
            <div className="workspace-notification-copy"><strong>操作失败</strong><p>{error}</p></div>
            <button type="button" aria-label="关闭错误提示" onClick={() => setError(null)}>×</button>
          </div>}
          {requirement.issues.filter(issue => issue.feishuSync?.status === 'failed' && dismissedIssueErrors[issue.id] !== (issue.feishuSync.error || '同步失败')).map(issue => <div key={issue.id} className="workspace-notification error" role="alert">
            <div className="workspace-notification-copy"><strong>飞书问题同步失败</strong><p>{issue.feishuSync?.error || '同步失败'}</p><small>问题：{issue.description} · 将自动重试</small></div>
            <button type="button" aria-label="关闭飞书问题同步错误提示" onClick={() => setDismissedIssueErrors(current => ({ ...current, [issue.id]: issue.feishuSync?.error || '同步失败' }))}>×</button>
          </div>)}
          {deletionStatus.error && deletionStatus.error !== dismissedDeletionError && <div className="workspace-notification error" role="alert">
            <div className="workspace-notification-copy"><strong>飞书问题删除同步失败</strong><p>{deletionStatus.error}</p><small>将自动重试</small></div>
            <button type="button" aria-label="关闭飞书同步错误提示" onClick={() => setDismissedDeletionError(deletionStatus.error ?? null)}>×</button>
          </div>}
        </div>
        <div className="workspace-side-panel" ref={setPanelContainer}>
          <div className="workspace-panel-header" aria-label="工作区面板">
            <button type="button" className={`workspace-panel-tab${activePanel === 'pairs' ? ' active' : ''}`}
              aria-expanded={activePanel === 'pairs'} aria-controls="workspace-pairs-panel"
              onPointerDown={event => { if (event.button === 0) { event.preventDefault(); if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur(); } }}
              onClick={() => setOpenPanel(activePanel === 'pairs' ? null : 'pairs')}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="1.5" y="3" width="5" height="10" rx="1.3" /><rect x="9.5" y="3" width="5" height="10" rx="1.3" /><path d="M6.5 8h3" /></svg>
              <span>配对</span><span className="workspace-panel-count">{pairs.length}</span>
            </button>
            <button type="button" className={`workspace-panel-tab${activePanel === 'layers' ? ' active' : ''}`}
              aria-expanded={activePanel === 'layers'} aria-controls={layersAvailable ? 'workspace-layers-panel' : undefined}
              disabled={!layersAvailable} title={layersAvailable ? '图层' : '请先进入画布验收并选择配对'}
              onPointerDown={event => { if (event.button === 0) { event.preventDefault(); if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur(); } }}
              onClick={() => setOpenPanel(activePanel === 'layers' ? null : 'layers')}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m8 2 6 3.3L8 8.6 2 5.3 8 2Z" /><path d="m2 8 6 3.3L14 8M2 10.7 8 14l6-3.3" /></svg>
              <span>图层</span>
            </button>
          </div>
          <PairList
            collapsed={activePanel !== 'pairs'}
            requirementId={requirementId}
            pairs={pairMetas}
            designById={designById}
            appById={appById}
            activeId={draft ? null : activeId}
            issueCountByPair={issueCountByPair}
            draft={draft}
            canCreate={canCreate}
            onSelect={(id) => {
              setDraft(null);
              setActiveId(id);
            }}
            onDelete={handleDeletePair}
            // 新建配对的两侧都在「页面匹配」里点选，所以顺手把右侧切过去 ——
            // 否则在「画布验收」下点这一颗按钮，只看到左列表多出一条草稿，
            // 而真正要操作的那一屏还在 tab 后面，像是点了没反应。
            onCreate={() => {
              setDraft({});
              setTab('match');
            }}
            onCancelDraft={() => setDraft(null)}
            onExport={handleExportPair}
            exportingId={exportingId}
          />
        </div>

        <section className="workspace-main">
          <div className="workspace-body">
            {exportError && (
              <div className="alert error flush">
                <span>导出失败：{exportError}</span>
                <button type="button" className="btn tiny" onClick={() => setExportError(null)}>
                  收起
                </button>
              </div>
            )}

            {exportResult && (
              <div className="export-notice">
                <div className="export-notice-main">
                  <span className="export-notice-title">
                    已导出调试包 {formatBytes(exportResult.bytes)}
                  </span>
                  <code className="export-notice-path" title={exportResult.file}>
                    {exportResult.file}
                  </code>
                  <span className="export-notice-counts">
                    {describeStatusCounts(exportResult.statusCounts)}
                  </span>
                </div>
                <div className="export-notice-actions">
                  <button type="button" className="btn tiny" onClick={copyExportPath}>
                    复制路径
                  </button>
                  <button type="button" className="btn tiny" onClick={() => setExportResult(null)}>
                    收起
                  </button>
                </div>
              </div>
            )}

            {tab === 'match' ? (
              <MatchBoard
                requirementId={requirementId}
                requirement={requirement}
                targetDesignId={targetDesignId}
                targetAppId={targetAppId}
                draft={draft}
                pairedAppIds={pairedAppIds}
                onPickDesign={handlePickDesign}
                onPickApp={handlePickApp}
                onDeleteDesign={(id) => handleDeleteAsset('design', id)}
                onDeleteApp={(id) => handleDeleteAsset('app', id)}
                onCancelDraft={() => setDraft(null)}
                onChanged={() => void load()}
              />
            ) : canvasPair ? (
              <CanvasBoard
                layersOpen={activePanel === 'layers'}
                panelContainer={panelContainer}
                /*
                  换配对即重建：清掉上一页的节点选中态，别让两个槽停在别的页面的节点上。
                  素材指纹（含「覆盖重导」这一路）也进 key：配对本身还是那一条，
                  但它两侧的素材换过了，画布上的一切人工操作就该作废。
                */
                key={canvasSessionKey(canvasPair.meta.id, canvasSignature)}
                pair={canvasPair}
                issues={(requirement?.issues ?? []).filter(issue => issue.pairId === canvasPair.meta.id)}
                signature={canvasSignature}
                toolbarContainer={toolbarContainer}
                onIssuesChanged={() => void load()}
              />
            ) : (
              <div className="empty">
                这个需求还没有配对。
                <br />
                请先通过顶部「插件直传」发送设计稿、采集截图，再点左上角「＋ 新建配对」。
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
};

/** 导出提示里的分档文案；顺序固定，便于逐页对比时一眼看出分布变化 */
const EXPORT_STATUS_LABEL: Record<string, string> = {
  matched: '匹配',
  ambiguous: '待确认',
  missing: '缺失',
  extra: '多余',
  ignored: '已忽略',
};
const EXPORT_STATUS_ORDER = ['matched', 'ambiguous', 'missing', 'extra', 'ignored'];

function describeStatusCounts(counts: Record<string, number>): string {
  return EXPORT_STATUS_ORDER.filter((key) => (counts[key] ?? 0) > 0)
    .map((key) => `${EXPORT_STATUS_LABEL[key] ?? key} ${counts[key]}`)
    .join(' · ');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default VerifyWorkspacePage;
