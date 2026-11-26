import { useEffect, useRef, useState } from 'react';
import type { CorrectionOperation, DevelopFlowState } from '@ui-inspector/protocol';
import DevelopDesignPanel from './DevelopDesignPanel';
import DevelopFlowPanel from './DevelopFlowPanel';
import MirrorPage from '../pages/MirrorPage';
const initial: DevelopFlowState = { design: null, revision: 0, stage: 1, status: 'idle', draft: null, baseline: null };
export default function DevelopWorkspace({ active }: { active: boolean }) {
  const [flow, setFlow] = useState(initial); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [focusTarget, setFocusTarget] = useState<{ id: string; revision: number } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const latest = useRef(flow); const generation = useRef(0);
  const receive = (state: DevelopFlowState) => {
    if (latest.current.design?.assetId !== state.design?.assetId) { generation.current++; setSelectedId(null); setFocusTarget(null); }
    latest.current = state; setFlow(state);
  };
  useEffect(() => {
    let alive = true; let observed = false;
    const off = window.api.design2code.onState(state => { observed = true; if (alive) receive(state); });
    void window.api.design2code.getFlowState().then(state => { if (alive && !observed) receive(state); }).catch((cause: Error) => { if (alive) setError(cause.message); });
    return () => { alive = false; off(); };
  }, []);
  const run = async (action: () => Promise<DevelopFlowState>) => {
    if (busy) return; const token = generation.current; setBusy(true); setError('');
    try { await action(); } catch (cause) { if (token === generation.current) setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const command = { assetId: flow.design?.assetId ?? '', revision: flow.revision };
  const correct = (operation: CorrectionOperation) => { void run(() => window.api.design2code.applyCorrection({ ...command, operation })); };
  return <div className="develop-layout" hidden={!active}>
    <DevelopDesignPanel focusTarget={focusTarget} flow={flow} selectedId={selectedId} onSelect={setSelectedId} busy={busy} onCorrect={correct} />
    <section className="develop-mirror"><MirrorPage embedded active={active} /></section>
    <DevelopFlowPanel flow={flow} busy={busy} error={error} onSelect={id => { setSelectedId(id); setFocusTarget({ id, revision: Date.now() }); }} onCorrect={correct}
      onStart={() => void run(() => window.api.design2code.processDesign(command))}
      onFreeze={() => void run(() => window.api.design2code.freezeBaseline(command))}
      onRevise={() => void run(() => window.api.design2code.reviseBaseline(command))} />
  </div>;
}
