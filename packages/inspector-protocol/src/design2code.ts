/** 开发流程只使用设计坐标；截图像素坐标必须显式乘 exportScale。 */
export type DynamicType = 'content-variable' | 'text-rows-variable' | 'number-variable' | 'count-variable' | 'state-variable' | 'unstable';
export interface DesignFrame { x: number; y: number; w: number; h: number }
export interface DesignInputNode {
  id: string; name: string; type: string; visible?: boolean;
  rect: { x: number; y: number; width: number; height: number };
  text?: { characters: string }; fills?: { type: string; visible?: boolean }[];
  children?: DesignInputNode[];
}
export interface DesignInput { frameName: string; width: number; height: number; exportScale: number; tree: DesignInputNode }
export interface DesignModule {
  id: string; name: string; rootNodeId: string; nodeIds: string[]; frame: DesignFrame;
  position: 'fixed' | 'scroll'; confidence: number;
  listTemplate?: { templateRootId: string; instanceCount: number; instanceIds: string[] };
}
export interface DesignDynamic { nodeId: string; nodeName: string; moduleId: string | null; type: DynamicType; confidence: number; reason: string }
export interface DesignBlock extends DesignFrame {
  id: string; nodeId: string; moduleId: string | null; name: string;
  type: 'container' | 'image' | 'text' | 'price' | 'button' | 'icon';
  variable: 'content' | 'height' | 'width' | 'count' | 'state' | 'masked' | null;
  relativeTo?: { anchor: string; gapX: number; gapY: number };
}
export interface DesignCorrection {
  at: string; operation: CorrectionOperation; before: unknown; after: unknown;
}
export interface DesignDraft {
  version: 'draft'; page: { name: string; width: number; height: number; designAssetId: string; exportScale: number };
  modules: DesignModule[]; dynamics: DesignDynamic[]; blocks: DesignBlock[];
  confirmed: string[]; corrections: DesignCorrection[];
  stats: { moduleCount: number; dynamicCount: number; blockCount: number; lowConfidenceCount: number };
}
export type DesignBaseline = Omit<DesignDraft, 'version'> & { version: `baseline-v${number}`; baselineHash: string; frozenAt: string };
export type CorrectionOperation =
  | { kind: 'confirm'; key: string }
  | { kind: 'rename'; moduleId: string; name: string }
  | { kind: 'position'; moduleId: string; position: 'fixed' | 'scroll' }
  | { kind: 'merge'; moduleIds: string[] }
  | { kind: 'split'; nodeId: string; name: string }
  | { kind: 'move'; nodeId: string; moduleId: string }
  | { kind: 'dynamic'; nodeId: string; type: DynamicType | null };
export interface DevelopFlowState {
  design: { requirementId: string; assetId: string } | null;
  revision: number; stage: 1 | 2 | 3 | 4; status: 'idle' | 'running' | 'editing' | 'frozen' | 'error';
  draft: DesignDraft | null; baseline: DesignBaseline | null; error?: string;
}
export interface DevelopCommand { assetId: string; revision: number }
export interface Design2CodeApi {
  getFlowState(): Promise<DevelopFlowState>;
  processDesign(input: DevelopCommand): Promise<DevelopFlowState>;
  applyCorrection(input: DevelopCommand & { operation: CorrectionOperation }): Promise<DevelopFlowState>;
  freezeBaseline(input: DevelopCommand): Promise<DevelopFlowState>;
  reviseBaseline(input: DevelopCommand): Promise<DevelopFlowState>;
  advanceFlow(input: DevelopCommand & { stage: number }): Promise<DevelopFlowState>;
  setImportTarget(target: 'develop' | 'verify'): Promise<void>;
  onState(listener: (state: DevelopFlowState) => void): () => void;
}
