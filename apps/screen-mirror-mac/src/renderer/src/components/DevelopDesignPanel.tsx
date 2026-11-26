import { useEffect, useMemo, useRef, useState } from 'react';
import type { CorrectionOperation, DevelopFlowState, DynamicType } from '@ui-inspector/protocol';
import { DYNAMIC_TYPES } from '@ui-inspector/design2code-core';
import type { BridgeStatus } from '@shared/ipc';
import { toRenderNode, type DesignNode, type SideData } from '@shared/verify';
import { ancestorChain, planCanvasClick, planCanvasHover, type ClickCycle } from '../lib/selection';
import BridgeChip from './BridgeChip';
import FeishuAppGuide from './FeishuAppGuide';
import CanvasViewport, { type CanvasViewportHandle } from './CanvasViewport';
import NodeCanvas from './NodeCanvas';
import Design2CodeOverlay from './Design2CodeOverlay';

export const dynamicLabels: Record<DynamicType, string> = { 'content-variable': '内容可变', 'text-rows-variable': '文本行数可变', 'number-variable': '数字位数可变', 'count-variable': '条数可变', 'state-variable': '状态可变', unstable: '完全不稳定（遮罩）' };
interface Props {
  focusTarget: { id: string; revision: number } | null;
  flow: DevelopFlowState; selectedId: string | null; onSelect: (id: string | null) => void;
  busy: boolean; onCorrect: (operation: CorrectionOperation) => void;
}
/** 开发阶段仅持有当前设计页，节点命中与验收画布共用。 */
export default function DevelopDesignPanel({ flow, focusTarget, selectedId, onSelect, busy, onCorrect }: Props) {
  const [design, setDesign] = useState<SideData<DesignNode> | null>(null);
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [bridgePending, setBridgePending] = useState(false);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(.7);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [blockView, setBlockView] = useState(false);
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  const viewport = useRef<CanvasViewportHandle>(null);
  const cycle = useRef<ClickCycle | null>(null);
  const assetId = flow.design?.assetId;
  useEffect(() => {
    let alive = true; setDesign(null); setMergeIds([]); setHoveredId(null); setBlockView(false); cycle.current = null;
    if (flow.design) void window.api.verify.getDesignView(flow.design).then(value => { if (alive) { setDesign(value); setError(''); } }).catch((cause: Error) => { if (alive) setError(cause.message); });
    return () => { alive = false; };
  }, [assetId]);
  useEffect(() => {
    const off = window.api.bridge.onEvent(event => {
      if (event.type === 'status') setStatus(event.status);
      if (event.type === 'imported') setError(event.last.fatal ?? (event.last.failed ? '设计导入失败，保留当前页' : ''));
    });
    void window.api.bridge.status().then(setStatus).catch((cause: Error) => setError(cause.message));
    return off;
  }, []);
  useEffect(() => {
    if (!design) return;
    const request = requestAnimationFrame(() => viewport.current?.focusRect({ source: 'design', rect: { x: 0, y: 0, width: design.width, height: design.height } }));
    return () => cancelAnimationFrame(request);
  }, [design]);
  const nodes = useMemo(() => design?.nodes.map(n => toRenderNode(n, 'design')) ?? [], [design]);
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  useEffect(() => {
    if (!focusTarget) return;
    const node = byId.get(focusTarget.id);
    if (node) viewport.current?.focusRect({ source: 'design', rect: node.rect });
  }, [focusTarget, byId]);
  const selected = design?.nodes.find(n => n.id === selectedId);
  const draft = flow.draft;
  const editable = flow.status === 'editing' && !busy;
  const module = draft?.modules.find(m => selectedId && m.nodeIds.includes(selectedId));
  const dynamic = draft?.dynamics.find(d => d.nodeId === selectedId);
  const frames = useMemo(() => design ? [{ source: 'design' as const, imageUrl: design.imageUrl, imageLabel: design.imageLabel, logicalWidth: design.width }] : [], [design]);
  const selections = useMemo(() => selected ? [{ source: 'design' as const, rect: selected.rect }] : [], [selected]);
  const hovered = hoveredId ? byId.get(hoveredId) : null;
  const pick = (id: string, focus = false) => { cycle.current = null; onSelect(id); if (focus) { const node = byId.get(id); if (node) viewport.current?.focusRect({ source: 'design', rect: node.rect }); } };
  return <section className="develop-design">
    <div className="develop-design-heading"><h2>设计稿</h2><span>当前仅支持 1 页</span></div>
    <BridgeChip status={status} pending={bridgePending} onToggle={enabled => {
      setBridgePending(true); void window.api.bridge.setEnabled(enabled).then(setStatus).catch((cause: Error) => setError(cause.message)).finally(() => setBridgePending(false));
    }} />
    <details className="d2c-import-help" open={!design}><summary>通过 Figma 插件导入</summary>
      <p>在 Figma 选中一张页面 Frame，点击「导入验收平台」，新页将替换当前画布。</p>
      <FeishuAppGuide title="如何导入 Figma 插件" videoSrc="./guides/figma-plugin-install.mp4" description="下载并解压插件包，在 Figma 桌面端导入 manifest.json。" />
      <button className="btn tiny" onClick={() => void window.api.verify.saveFigmaPlugin().catch((cause: Error) => setError(cause.message))}>下载 Figma 插件</button>
    </details>
    {error && <p className="alert error" role="alert">{error}</p>}
    {design ? <>
      <div className="d2c-canvas-toolbar"><strong title={design.imageLabel}>{design.imageLabel}</strong>
        <button aria-label="缩小画布" onClick={() => setZoom(z => Math.max(.1, z / 1.25))}>−</button><span>{Math.round(zoom * 100)}%</span><button aria-label="放大画布" onClick={() => setZoom(z => Math.min(8, z * 1.25))}>＋</button>
        <button onClick={() => viewport.current?.focusRect({ source: 'design', rect: { x: 0, y: 0, width: design.width, height: design.height } })}>适应</button>
        {draft && <label><input type="checkbox" checked={blockView} onChange={e => setBlockView(e.target.checked)} />色块</label>}
      </div>
      <div className="d2c-canvas" onKeyDown={event => {
        if (event.key !== 'Escape') return;
        const parent = selectedId ? byId.get(selectedId)?.parentId : null; cycle.current = null; setHoveredId(null); onSelect(parent ?? null);
      }}>
        <CanvasViewport key={assetId} ref={viewport} zoom={zoom} onZoomChange={setZoom} frames={frames} selections={selections}
          hover={hovered ? { source: 'design', rect: hovered.rect } : null} annotationColor="#2563eb" pinnedColors={[]}>
          <NodeCanvas source="design" width={design.width} height={design.height} hasImage={!!design.imageUrl} imageLabel={design.imageLabel} nodes={nodes} selectedId={selectedId} hoveredId={hoveredId}
            onSelect={(node, point) => { const next = planCanvasClick({ chain: ancestorChain(byId, node.id), selectedId, point, prev: cycle.current }); if (next) { cycle.current = next.cycle; onSelect(next.selectedId); setHoveredId(planCanvasHover({ chain: ancestorChain(byId, node.id), selectedId: next.selectedId, point, prev: next.cycle })); } }}
            onHover={(node, point) => setHoveredId(node && point ? planCanvasHover({ chain: ancestorChain(byId, node.id), selectedId, point, prev: cycle.current }) : null)}
            onClearSelection={() => { cycle.current = null; setHoveredId(null); onSelect(null); }}
            overlay={draft ? <Design2CodeOverlay draft={draft} blockView={blockView} /> : undefined} />
        </CanvasViewport>
      </div>
      <div className="d2c-selection-tools">
        <p className="d2c-hint">点击选中 · 原地再点或 Esc 上移 · 拖动画布平移 · 滚轮缩放</p>
        {selected ? <><strong>{selected.name}</strong><small> {selected.type} · {selected.id} · {selected.rect.width}×{selected.rect.height} 设计 px</small>
          {selected.text?.characters && <p className="d2c-text">{selected.text.characters}</p>}
          {draft && <fieldset disabled={!editable}>
            {module && <form key={`${module.id}:${module.name}`} onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); onCorrect({ kind: 'rename', moduleId: module.id, name: String(data.get('name')) }); }}>
              <input name="name" aria-label="模块名称" defaultValue={module.name} required /><button>改名</button>
              <select aria-label="模块位置" value={module.position} onChange={e => onCorrect({ kind: 'position', moduleId: module.id, position: e.target.value as 'fixed' | 'scroll' })}><option value="fixed">固定</option><option value="scroll">滚动</option></select>
            </form>}
            <label>动态类型 <select aria-label="动态类型" value={dynamic?.type ?? ''} onChange={e => onCorrect({ kind: 'dynamic', nodeId: selected.id, type: (e.target.value || null) as DynamicType | null })}>
              <option value="">固定内容</option>{DYNAMIC_TYPES.map(type => <option key={type} value={type}>{dynamicLabels[type]}</option>)}
            </select></label>
            {dynamic && <p className="d2c-hint">置信度 {dynamic.confidence} · {dynamic.reason}</p>}
            <form key={selected.id} onSubmit={event => { event.preventDefault(); onCorrect({ kind: 'split', nodeId: selected.id, name: String(new FormData(event.currentTarget).get('splitName')) }); }}>
              <input aria-label="新模块名称" name="splitName" defaultValue={selected.name} required /><button>拆为新模块</button>
            </form>
            <label>移交子树 <select aria-label="移交到模块" value="" onChange={e => { if (e.target.value) onCorrect({ kind: 'move', nodeId: selected.id, moduleId: e.target.value }); }}><option value="">选择目标模块</option>{draft.modules.filter(m => m.id !== module?.id).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          </fieldset>}
        </> : <p>在画布或节点树选择元素，查看信息与校正操作。</p>}
        {draft && <details><summary>模块（{draft.modules.length}）</summary><fieldset>
          {draft.modules.map(m => <div className="d2c-module-row" key={m.id}><input disabled={!editable} type="checkbox" aria-label={`合并选择 ${m.name}`} checked={mergeIds.includes(m.id)} onChange={e => setMergeIds(current => e.target.checked ? [...current, m.id] : current.filter(id => id !== m.id))} />
            <button type="button" disabled={false} onClick={() => pick(m.rootNodeId, true)}>{m.name} · {m.nodeIds.length} 节点</button></div>)}
          <button disabled={!editable || mergeIds.length !== 2} onClick={() => { onCorrect({ kind: 'merge', moduleIds: mergeIds }); setMergeIds([]); }}>合并所选两个模块</button>
        </fieldset></details>}
        <details><summary>节点树（{design.nodes.length}）</summary><div className="d2c-node-tree">{design.nodes.map(node => <button className={selectedId === node.id ? 'selected' : ''} style={{ paddingLeft: 8 + node.depth * 10 }} key={node.id} onClick={() => pick(node.id, true)}>{node.name} <small>{node.type}</small></button>)}</div></details>
      </div>
    </> : <div className="empty small">请通过 Figma 插件导入一张设计页</div>}
  </section>;
}
