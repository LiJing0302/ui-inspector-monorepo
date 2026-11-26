import Select from './Select';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type { AppNode, DesignNode, Issue, IssueSeverity, VerifySource } from '@shared/verify';
import type { CanvasCapture } from '@shared/ipc';
import type { AppAlignContext } from '../lib/comparison';
import { designAlignedScale, isManualLength, hasPropertyValue, type ManualField } from '../lib/manualAcceptance';
import { ManualAcceptanceTable, PropertyValue } from './ManualAcceptanceTable';
import { buildInspectionFields, inspectionKey, resolveProperties, type InspectionGroups, type InspectionScope } from '../lib/elementInspection';
import { appLayerHint, designLayerHint } from '../lib/stack';
import { NodeOverlayPreview } from './NodeOverlayPreview';
import IssueList from './IssueList';
import IssueImageEditor from './IssueImageEditor';
import { identityText } from './SnapshotFilters';
import type { OverlayImage } from '../lib/nodeOverlay';

export type SelectedNode =
  | { source: 'design'; node: DesignNode }
  | { source: 'app'; node: AppNode };

export interface StackMemberView {
  id: string;

  name: string;

  hint: string;
}

export interface StackView {

  selectedId: string;
  members: StackMemberView[];
}

interface NodeInfoPanelProps {
  visible: boolean;
  selected: SelectedNode | null;
  comparison?: { design: DesignNode; app: AppNode } | null;
  spacingActive: boolean;
  spacingFields?: ManualField[];
  requirementId: string;
  pairId: string;
  appIdentity?: { appName?: string; appCarrier?: 'app' | 'miniprogram' | 'h5'; platform?: 'ios' | 'android' };
  issues: Issue[];
  onIssueSaved: () => void;
  onCaptureCanvas: () => Promise<CanvasCapture>;

  inspectionGroups?: InspectionGroups;

  onPickStackLayer?: (source: VerifySource, id: string) => void;

  appAlign?: AppAlignContext;
  previewImages?: { design: OverlayImage; app: OverlayImage };
  overlayMode?: boolean;

}

export const shortClassName = (className: string): string => className.split('.').pop() || className;

const StackList: React.FC<{ stack: StackView; onPick?: (id: string) => void }> = ({
  stack,
  onPick,
}) => (
  <div className="stack-rows">
    {[...stack.members].reverse().map(member => <button key={member.id} type="button"
      className={`stack-row${member.id === stack.selectedId ? ' on' : ''}`}
      onClick={() => onPick?.(member.id)}>
      <span className="stack-name">{member.name}</span><span className="stack-hint">{member.hint}</span>
    </button>)}
  </div>
);

interface IssueDialogProps {
  hidden: boolean;
  busy: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const IssueDialog: React.FC<IssueDialogProps> = ({ hidden, busy, onClose, children }) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const [position, setPosition] = useState(() => ({ x: Math.max(8, window.innerWidth - 840), y: 80 }));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);
  const clampPosition = (x: number, y: number) => {
    const rect = dialogRef.current?.getBoundingClientRect();
    return {
      x: Math.max(8, Math.min(x, window.innerWidth - (rect?.width ?? 400) - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - (rect?.height ?? 0) - 8)),
    };
  };
  useEffect(() => () => {
    if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!hidden) dialogRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus({ preventScroll: true });
  }, [hidden]);
  useEffect(() => {
    const clamp = () => setPosition(current => {
      const next = clampPosition(current.x, current.y);
      return next.x === current.x && next.y === current.y ? current : next;
    });
    const observer = new ResizeObserver(clamp);
    if (dialogRef.current) observer.observe(dialogRef.current);
    window.addEventListener('resize', clamp);
    clamp();
    return () => { observer.disconnect(); window.removeEventListener('resize', clamp); };
  }, []);
  return createPortal(<div ref={dialogRef} className={`issue-dialog${dragging ? ' dragging' : ''}`} role="dialog" aria-labelledby="issue-dialog-title"
    style={{ left: position.x, top: position.y, visibility: hidden ? 'hidden' : undefined }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape' && !busy) { event.preventDefault(); onClose(); }
    }}
    onPointerDown={event => {
      const target = event.target as HTMLElement;
      if (event.button !== 0 || !target.closest('.issue-dialog-header') || target.closest('button')) return;
      const rect = event.currentTarget.getBoundingClientRect();
      drag.current = { pointerId: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
      event.preventDefault();
    }}
    onPointerMove={event => {
      if (drag.current?.pointerId !== event.pointerId) return;
      setPosition(clampPosition(event.clientX - drag.current.offsetX, event.clientY - drag.current.offsetY));
    }}
    onPointerUp={event => {
      if (drag.current?.pointerId !== event.pointerId) return;
      drag.current = null;
      setDragging(false);
      event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onPointerCancel={() => { drag.current = null; setDragging(false); }}>
    {children}
  </div>, document.body);
};

const NodeInfoPanel: React.FC<NodeInfoPanelProps> = ({
  visible,
  selected,
  comparison,
  spacingActive,
  spacingFields = [],
  requirementId,
  pairId,
  appIdentity,
  issues,
  onIssueSaved,
  onCaptureCanvas,
  inspectionGroups,
  onPickStackLayer,
  appAlign,
  previewImages,
  overlayMode = false,
}) => {
  const displayScale = designAlignedScale(appAlign);
  const groups: InspectionGroups = {
    design: inspectionGroups?.design ?? (comparison?.design ? { anchor: comparison.design, members: [comparison.design] }
      : selected?.source === 'design' ? { anchor: selected.node, members: [selected.node] } : undefined),
    app: inspectionGroups?.app ?? (comparison?.app ? { anchor: comparison.app, members: [comparison.app] }
      : selected?.source === 'app' ? { anchor: selected.node, members: [selected.node] } : undefined),
  };
  const [scopeChoices, setScopeChoices] = useState<Partial<Record<VerifySource, { key: string; scope: InspectionScope }>>>({});
  const scopeKey = (source: VerifySource): string => {
    const group = groups[source];
    return pairId + (group ? inspectionKey<DesignNode | AppNode>(source, group) : source);
  };
  const scopes: Record<VerifySource, InspectionScope> = {
    design: scopeChoices.design?.key === scopeKey('design') ? scopeChoices.design.scope : 'element',
    app: scopeChoices.app?.key === scopeKey('app') ? scopeChoices.app.scope : 'element',
  };
  const chooseScope = (source: VerifySource, scope: InspectionScope): void => {
    const key = scopeKey(source);
    setScopeChoices(prev => ({ ...prev, [source]: { key, scope } }));
  };
  const singleProperties = selected?.source === 'design' && groups.design
    ? resolveProperties('design', groups.design, appAlign, scopes.design)
    : selected?.source === 'app' && groups.app ? resolveProperties('app', groups.app, appAlign, scopes.app) : [];
  const fields = spacingActive ? spacingFields : comparison ? buildInspectionFields(groups, appAlign, scopes) : [];
  const renderInspectionLayers = (source: VerifySource): React.ReactNode => {
    const group = groups[source];
    if (!group || group.members.length <= 1) return null;
    // 始终检查元素汇总，切换到单层后也能保留冲突模块与返回汇总的入口。
    if (!resolveProperties<DesignNode | AppNode>(source, group, appAlign, 'element')
      .some(property => property.sources.state === 'ambiguous' && hasPropertyValue(property.value, property.sources))) return null;
    const title = source === 'app' ? 'App' : '设计稿';
    const stack: StackView = { selectedId: source === 'design' ? (group.anchor as DesignNode).id : (group.anchor as AppNode).nodeId,
      members: group.members.map(node => source === 'design'
        ? { id: (node as DesignNode).id, name: (node as DesignNode).name, hint: designLayerHint(node as DesignNode) }
        : { id: (node as AppNode).nodeId, name: shortClassName((node as AppNode).className), hint: appLayerHint(node as AppNode) }) };
    return <div className="info-stack" key={source}>
      <div className="stack-head"><span>{title} · 由 {group.members.length} 层组成</span><span className="stack-badge">位置重合</span></div>
      <div className="inspection-scope" role="group" aria-label={`${title}检查范围`}>
        <button type="button" aria-pressed={scopes[source] === 'element'} onClick={() => chooseScope(source, 'element')}>元素汇总</button>
        <button type="button" aria-pressed={scopes[source] === 'layer'} onClick={() => chooseScope(source, 'layer')}>单层属性</button>
      </div>
      <div className="stack-foot">{scopes[source] === 'element' ? '按属性来源汇总，冲突值需逐层确认。' : `仅检查当前层：${stack.members.find(m => m.id === stack.selectedId)?.name}`}</div>
      <details><summary>查看 {group.members.length} 个原始图层</summary>
        <StackList stack={stack} onPick={id => { chooseScope(source, 'layer'); onPickStackLayer?.(source, id); }} />
      </details>
    </div>;
  };
  const [nodePreviewCollapsed, setNodePreviewCollapsed] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueSeverity, setIssueSeverity] = useState<IssueSeverity>('P2');
  const [issueDescription, setIssueDescription] = useState('');
  const [issueImages, setIssueImages] = useState<Array<{ id: number; capture: CanvasCapture }>>([]);
  const nextImageId = useRef(0);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [issueBusy, setIssueBusy] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [editingCapture, setEditingCapture] = useState<CanvasCapture | null>(null);

  const openIssueForm = (): void => {
    setIssueSeverity('P2');
    setIssueDescription('');
    setIssueImages([]);
    setIssueError(null);
    setIssueOpen(true);
  };

  const saveIssue = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!issueDescription.trim()) return;
    setIssueBusy(true);
    setIssueError(null);
    try {
      if (issueImages.length > 0) {
        let supported = false;
        try { supported = typeof window.api.verify.issueImagesSupported === 'function' && await window.api.verify.issueImagesSupported(); }
        catch { /* An older main process does not have the capability handler. */ }
        if (!supported) throw new Error('当前应用版本尚未启用多图保存，请重启应用后重新截图。');
      }
      await window.api.verify.saveIssue({
        requirementId,
        pairId,
        source: 'general',
        position: null,
        nodeId: null,
        severity: issueSeverity,
        description: issueDescription.trim(),
        images: issueImages.map(({ capture }) => ({ dataUrl: capture.dataUrl, width: capture.width, height: capture.height })),
      });
      setIssueOpen(false);
      setIssueDescription('');
      onIssueSaved();
    } catch (cause) {
      setIssueError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') || '保存问题失败');
    } finally {
      setIssueBusy(false);
    }
  };

  const captureCanvas = async (): Promise<void> => {
    setCaptureBusy(true);
    setIssueError(null);
    try {
      const capture = await onCaptureCanvas();
      setEditingCapture(capture);
    } catch (cause) {
      setIssueError((cause as Error).message === '已取消截图' ? null : (cause as Error).message || '截图失败');
    } finally {
      setCaptureBusy(false);
    }
  };

  let content: React.ReactNode;
  if (overlayMode) {
    content = <div className="info-empty">叠图验收<br />截图内拖动截图，截图外平移画布；点选节点请切回「全页验收」。</div>;
  } else if (spacingActive) {
    content = <div className="info-content compare-content">
      <div className="info-hint">量的是两个元素布局框的边界距离，不等同于源码 margin / padding。两侧分别固定对应元素后可对照。</div>
      {spacingFields.length ? <ManualAcceptanceTable fields={spacingFields} align={appAlign} /> : <div className="info-empty">当前两个框没有可显示的间距</div>}
    </div>;
  } else if (comparison) {
    content = <div className="info-content compare-content">
      {renderInspectionLayers('design')}{renderInspectionLayers('app')}
      <ManualAcceptanceTable fields={fields} align={appAlign} />
    </div>;
  } else if (!selected) {
    content = <div className="info-empty">单击画布选中元素</div>;
  } else {
    content = <div className="info-content">
      {renderInspectionLayers(selected.source)}
      {((groups[selected.source]?.members.length ?? 0) > 1 && scopes[selected.source] === 'element')
        ? <div className="inspection-properties" role="table" aria-label="元素汇总属性">{singleProperties.filter(property => hasPropertyValue(property.value, property.sources)).map(property => <div className="inspection-property" role="row" key={property.label}>
          <span role="rowheader">{property.label}</span><div role="cell"><PropertyValue value={property.value} sources={property.sources}
            scale={selected.source === 'app' && isManualLength(property.label) ? displayScale : undefined} /></div>
        </div>)}</div>
        : <div className="info-fields">{singleProperties.filter(property => hasPropertyValue(property.value, property.sources)).map(property => <div className="info-row" key={property.label}>
          <div className="row-key">{property.label}</div>
          <div className="row-val"><PropertyValue value={property.value}
            scale={selected.source === 'app' && isManualLength(property.label) ? displayScale : undefined} /></div>
        </div>)}</div>}
    </div>;
  }

  return (
    <>
      {visible && (
        <>
          {content}
          {!overlayMode && comparison && !spacingActive && previewImages && <NodeOverlayPreview
            key={JSON.stringify([pairId, comparison.design.id, comparison.app.nodeId, previewImages.design.imageUrl, previewImages.app.imageUrl])}
            design={{ ...previewImages.design, rect: comparison.design.rect }}
            app={{ ...previewImages.app, rect: { x: comparison.app.x, y: comparison.app.y, width: comparison.app.width, height: comparison.app.height } }}
            collapsed={nodePreviewCollapsed} onCollapsedChange={setNodePreviewCollapsed}
          />}

        </>
      )}
      <div className="issue-create-area">
        <button type="button" className="btn issue-create-trigger" disabled={issueOpen} onClick={openIssueForm}>
          ＋ 记录问题
        </button>
        <IssueList issues={issues} onChanged={onIssueSaved} />
      </div>
      {issueOpen && <IssueDialog hidden={captureBusy || Boolean(editingCapture)} busy={issueBusy} onClose={() => setIssueOpen(false)}>
        <form className="issue-create-form" onSubmit={(event) => void saveIssue(event)}>
          <header className="issue-dialog-header">
            <div><h2 id="issue-dialog-title">记录问题</h2><p>拖动标题栏移动 · 可继续操作画布</p></div>
            <button type="button" className="issue-dialog-close" aria-label="关闭" disabled={issueBusy} onClick={() => setIssueOpen(false)}>×</button>
          </header>
          <div className="issue-dialog-body">
            <div className="snapshot-identity">当前配对：{identityText(appIdentity)} · 保存时记录</div>
            <div className="issue-form-fields">
              <label>问题级别
                <Select label="问题级别" value={issueSeverity} onChange={value => setIssueSeverity(value as IssueSeverity)}
                  options={[{ value: 'P0', label: 'P0 · 阻断' }, { value: 'P1', label: 'P1 · 严重' }, { value: 'P2', label: 'P2 · 一般' }]} />
              </label>
            </div>
            <label className="issue-description-label"><span>问题描述 <span className="issue-required">必填</span></span>
              <textarea value={issueDescription} onChange={(event) => setIssueDescription(event.target.value)}
                placeholder="描述实际表现与预期差异" rows={4} required />
            </label>
            <div className="issue-image-field">
              <div className="issue-image-actions">
                <span className="issue-image-label">问题图片 <small>选填{issueImages.length > 0 ? ` · ${issueImages.length} 张` : ''}</small></span>
                <button type="button" className="btn tiny" disabled={issueBusy || captureBusy} onClick={() => void captureCanvas()}>
                  {captureBusy ? '请拖拽选择…' : issueImages.length ? '继续截图' : '拖拽截图'}
                </button>
              </div>
              {issueImages.length ? <div className="issue-image-grid">
                {issueImages.map(({ id, capture }, index) => <div className="issue-image-item" key={id}>
                  <img className="issue-image-preview" src={capture.dataUrl} alt={`问题截图 ${index + 1}`} />
                  <button type="button" className="issue-image-remove" aria-label={`移除问题截图 ${index + 1}`}
                    disabled={issueBusy || captureBusy} onClick={() => setIssueImages(current => current.filter(item => item.id !== id))}>×</button>
                </div>)}
              </div> : <div className="issue-image-hint">可多次截取画布、图层或节点信息；截图时弹窗会暂时隐藏。</div>}
            </div>
            {issueError && <div className="issue-form-error" role="alert">{issueError}</div>}
          </div>
          <footer className="issue-form-actions">
            <button type="button" className="btn" disabled={issueBusy} onClick={() => setIssueOpen(false)}>取消</button>
            <button type="submit" className="btn primary" disabled={issueBusy || captureBusy || !issueDescription.trim()}>
              {issueBusy ? '保存中…' : '保存问题'}
            </button>
          </footer>
        </form>
      </IssueDialog>}
      {editingCapture && <IssueImageEditor capture={editingCapture}
        onCancel={() => setEditingCapture(null)}
        onConfirm={capture => {
          setIssueImages(current => [...current, { id: nextImageId.current++, capture }]);
          setEditingCapture(null);
        }} />}

    </>
  );
};

export default NodeInfoPanel;
