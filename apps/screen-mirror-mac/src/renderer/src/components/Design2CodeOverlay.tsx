import type { DesignDraft } from '@ui-inspector/protocol';
const colors = ['#2563eb', '#9333ea', '#db2777', '#0891b2', '#ea580c', '#16a34a'];
const blocks = { container: 'transparent', image: '#93c5fd', text: '#86efac', price: '#fca5a5', button: '#c4b5fd', icon: '#fde047' };
const labels = { 'content-variable': '内容', 'text-rows-variable': '行数', 'number-variable': '数字', 'count-variable': '条数', 'state-variable': '状态', unstable: '遮罩' };
/** 此层始终透传命中，不遮住节点；所有框沿用设计坐标。 */
export default function Design2CodeOverlay({ draft, blockView }: { draft: DesignDraft; blockView: boolean }) {
  return <div className={`d2c-overlay${blockView ? ' block-view' : ''}`} aria-hidden="true">
    {blockView && draft.blocks.filter(b => b.type !== 'container').map(b => <div key={b.id} className="d2c-block" style={{ left: b.x, top: b.y, width: b.w, height: b.h, background: blocks[b.type] }} />)}
    {draft.modules.map((m, index) => <div key={m.id} className="d2c-module" style={{ left: m.frame.x, top: m.frame.y, width: m.frame.w, height: m.frame.h, borderColor: colors[index % colors.length] }}><span style={{ background: colors[index % colors.length] }}>{m.name}</span></div>)}
    {draft.dynamics.map(d => { const block = draft.blocks.find(b => b.nodeId === d.nodeId); if (!block) return null;
      return <span className="d2c-dynamic" key={d.nodeId} style={{ left: block.x + block.w, top: block.y }}>{labels[d.type]}</span>;
    })}
  </div>;
}
