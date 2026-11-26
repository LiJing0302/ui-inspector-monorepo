import { useState } from 'react';
import type { CorrectionOperation, DevelopFlowState } from '@ui-inspector/protocol';
import { pendingItems } from '@ui-inspector/design2code-core';
const stages = ['导入设计稿', 'AI 分模块与识别动态', '校正与冻结', '生成实现计划', 'AI 实现', '上机采集', 'AI Review', '问题清单', '修复与复验', '完成与报告'];
interface Props {
  flow: DevelopFlowState; busy: boolean; error: string;
  onStart: () => void; onFreeze: () => void; onRevise: () => void;
  onCorrect: (op: CorrectionOperation) => void; onSelect: (id: string) => void;
}
export default function DevelopFlowPanel({ flow, busy, error, onStart, onFreeze, onRevise, onCorrect, onSelect }: Props) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const active = expanded ?? Math.min(flow.stage, 3);
  const pending = flow.draft ? pendingItems(flow.draft) : [];
  return <aside className="develop-flow"><h2>AI 还原流程</h2>
    {error && <p className="alert error" role="alert">{error}</p>}
    {stages.map((name, index) => {
      const stage = index + 1;
      const complete = stage === 1 ? !!flow.design : stage === 2 ? !!flow.draft : stage === 3 && flow.status === 'frozen';
      const summary = complete ? '已完成' : stage === 2 && flow.status === 'running' ? '识别中' : stage === 3 && flow.draft ? `待确认 ${pending.length} 项` : stage > 3 ? '后续阶段' : '未开始';
      return <div className="flow-item" key={name}><button onClick={() => setExpanded(stage)} aria-expanded={active === stage}><span>{complete ? '●' : '○'}</span> {stage}. {name}<small>{summary}</small></button>
        {active === stage && <div className="d2c-stage-body">
          {stage === 1 && <p>{flow.design ? '设计稿已导入。再次上传将替换当前页，旧基线保留。' : '请在 Figma 插件选中一张页面并导入。'}</p>}
          {stage === 2 && <><p>按设计结构与内容规则生成模块、动态类型和色块草稿。</p><button className="btn primary" disabled={!flow.design || busy || flow.status === 'running' || !!flow.draft} onClick={() => { setExpanded(null); onStart(); }}>{flow.status === 'running' ? '识别中…' : flow.status === 'error' ? '重试识别' : '开始'}</button>
            {flow.error && <p role="alert">{flow.error}</p>}
            {flow.draft && <p>{flow.draft.stats.moduleCount} 个模块 · {flow.draft.stats.dynamicCount} 项动态 · {flow.draft.stats.blockCount} 个色块</p>}
          </>}
          {stage === 3 && (flow.draft ? <>
            <p>在左栏选择节点校正模块与动态。低于 0.85 的识别项需逐项确认。</p>
            {flow.status === 'editing' && <><div className="d2c-pending-list">{pending.map(item => <div key={item.key}><button onClick={() => {
              const id = item.key.startsWith('mod:') ? flow.draft!.modules.find(m => `mod:${m.id}` === item.key)!.rootNodeId : item.key.slice(4); onSelect(id);
            }}>{item.name} <small>{item.confidence}</small></button><button disabled={busy} onClick={() => onCorrect({ kind: 'confirm', key: item.key })}>确认</button></div>)}</div>
              <button className="btn primary" disabled={busy || pending.length > 0} onClick={onFreeze}>确认冻结基线</button>
            </>}
            {flow.status === 'frozen' && flow.baseline && <><p>已冻结 {flow.baseline.version}</p><code>{flow.baseline.baselineHash}</code><p>当前基线只读。</p><button className="btn" disabled={busy} onClick={onRevise}>创建修订</button></>}
          </> : <p>请先完成分模块与动态识别。</p>)}
          {stage === 4 && <p>{flow.status === 'frozen' ? '基线已冻结，计划生成将在 M3 开放。' : '基线未冻结，不能生成实现计划。'}</p>}
          {stage > 4 && <p>此阶段将在后续期开放。</p>}
        </div>}
      </div>;
    })}
  </aside>;
}
