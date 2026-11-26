import { createHash } from 'node:crypto';
import { readFile, access } from 'node:fs/promises';
import { applyCorrection, pendingItems, processDesign } from '@ui-inspector/design2code-core';
import type { CorrectionOperation, DesignBaseline, DesignDraft, DesignInput, DevelopCommand, DevelopFlowState } from '@ui-inspector/protocol';
import { readJsonSafe, writeJsonAtomic } from '../store/atomic';
import { design2codePath, designBaselinePath, designSchemaPath, developmentCurrentPath } from '../store/paths';
import { getOrCreateDevelopmentRequirement } from '../store/workspace';
import { importFigmaPackageFromBytes } from '../importer/figmaImport';

const empty = (): DevelopFlowState => ({ design: null, revision: 0, stage: 1, status: 'idle', draft: null, baseline: null });
/** 所有状态修改串行；识别计算在队列外，提交时再核对素材与修订号。 */
export class DevelopmentService {
  constructor(private readonly processor: (input: DesignInput, assetId: string) => DesignDraft | Promise<DesignDraft> = processDesign) {}
  onState: (state: DevelopFlowState) => void = () => {};
  private jobs = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action); this.queue = result.catch(() => {}); return result;
  }
  private async read(): Promise<DevelopFlowState> {
    const pointer = await readJsonSafe<NonNullable<DevelopFlowState['design']>>(developmentCurrentPath());
    if (!pointer) return empty();
    const state = await readJsonSafe<DevelopFlowState>(design2codePath(pointer.requirementId, pointer.assetId, 'flow.json'));
    if (!state || state.design?.assetId !== pointer.assetId) throw new Error('开发流程文件损坏，请重新导入设计稿');
    if (state.status === 'running' && !this.jobs.has(`${state.design.assetId}:${state.revision}`)) return { ...state, status: 'error', error: '上次识别被中断，请重试' };
    return state;
  }
  getFlowState(): Promise<DevelopFlowState> { return this.serial(() => this.read()); }
  private async save(state: DevelopFlowState): Promise<DevelopFlowState> {
    if (!state.design) throw new Error('没有当前设计稿');
    if (state.draft) await writeJsonAtomic(design2codePath(state.design.requirementId, state.design.assetId, 'draft.json'), state.draft);
    await writeJsonAtomic(design2codePath(state.design.requirementId, state.design.assetId, 'flow.json'), state);
    this.onState(structuredClone(state)); return structuredClone(state);
  }
  private validate(state: DevelopFlowState, command: DevelopCommand): asserts state is DevelopFlowState & { design: NonNullable<DevelopFlowState['design']> } {
    if (!command || !state.design || state.design.assetId !== command.assetId || state.revision !== command.revision) throw new Error('设计稿或流程已更新，请刷新后重试');
  }
  private async schema(state: DevelopFlowState): Promise<DesignInput> {
    if (!state.design) throw new Error('请先导入设计稿');
    return JSON.parse(await readFile(designSchemaPath(state.design.requirementId, state.design.assetId), 'utf8')) as DesignInput;
  }
  importPackage(bytes: Uint8Array, name: string) {
    return this.serial(async () => {
      const requirement = await getOrCreateDevelopmentRequirement();
      const result = await importFigmaPackageFromBytes(requirement.id, bytes, name, 'replace', true);
      const frame = result.frames[0];
      if (!result.fatal && frame?.assetId && frame.status !== 'failed') {
        const design = { requirementId: requirement.id, assetId: frame.assetId };
        const state: DevelopFlowState = { ...empty(), design, revision: 1, stage: 2 };
        // 指针最后提交：写盘失败时当前画布与旧基线仍可读取。
        await writeJsonAtomic(design2codePath(design.requirementId, design.assetId, 'flow.json'), state);
        await writeJsonAtomic(developmentCurrentPath(), design);
        this.onState(state);
      }
      return { result, requirementId: requirement.id };
    });
  }
  async processDesign(command: DevelopCommand): Promise<DevelopFlowState> {
    const start = await this.serial(async () => {
      const current = await this.read(); this.validate(current, command);
      if (current.status === 'running' || current.status === 'frozen' || current.draft) throw new Error('已有草稿或冻结基线，请先完成校正或创建修订');
      this.jobs.add(`${current.design.assetId}:${current.revision + 1}`);
      return this.save({ ...current, revision: current.revision + 1, stage: 2, status: 'running', error: undefined });
    });
    try {
      const draft = await this.processor(await this.schema(start), start.design!.assetId);
      return await this.serial(async () => {
        const current = await this.read(); this.validate(current, { assetId: start.design!.assetId, revision: start.revision });
        return this.save({ ...current, revision: current.revision + 1, stage: 3, status: 'editing', draft, error: undefined });
      });
    } catch (cause) {
      return this.serial(async () => {
        const current = await this.read(); this.validate(current, { assetId: start.design!.assetId, revision: start.revision });
        return this.save({ ...current, revision: current.revision + 1, status: 'error', error: (cause as Error).message });
      });
    } finally { this.jobs.delete(`${start.design!.assetId}:${start.revision}`); }
  }
  applyCorrection(command: DevelopCommand & { operation: CorrectionOperation }): Promise<DevelopFlowState> {
    return this.serial(async () => {
      const state = await this.read(); this.validate(state, command);
      if (state.status !== 'editing' || !state.draft || state.stage !== 3) throw new Error('仅校正阶段可编辑，冻结基线只读');
      const draft = applyCorrection(state.draft, await this.schema(state), command.operation, new Date().toISOString());
      return this.save({ ...state, draft, revision: state.revision + 1 });
    });
  }
  freezeBaseline(command: DevelopCommand): Promise<DevelopFlowState> {
    return this.serial(async () => {
      const state = await this.read(); this.validate(state, command);
      if (state.status !== 'editing' || !state.draft) throw new Error('当前不在校正阶段');
      if (pendingItems(state.draft).length) throw new Error('待确认项未清零，不能冻结');
      let version = 1;
      while (await access(designBaselinePath(state.design.requirementId, state.design.assetId, version)).then(() => true, () => false)) version++;
      const data = { ...state.draft, version: `baseline-v${version}` as const, frozenAt: new Date().toISOString() };
      const baseline: DesignBaseline = { ...data, baselineHash: `g1-${createHash('sha256').update(canonicalJson(data)).digest('hex').slice(0, 16)}` };
      await writeJsonAtomic(designBaselinePath(state.design.requirementId, state.design.assetId, version), baseline);
      return this.save({ ...state, revision: state.revision + 1, stage: 4, status: 'frozen', baseline });
    });
  }
  reviseBaseline(command: DevelopCommand): Promise<DevelopFlowState> {
    return this.serial(async () => {
      const state = await this.read(); this.validate(state, command);
      if (state.status !== 'frozen' || !state.baseline) throw new Error('没有可修订的冻结基线');
      const { baselineHash: _hash, frozenAt: _time, ...data } = state.baseline;
      const draft: DesignDraft = { ...data, version: 'draft' };
      return this.save({ ...state, revision: state.revision + 1, stage: 3, status: 'editing', draft });
    });
  }
  advanceFlow(command: DevelopCommand & { stage: number }): Promise<DevelopFlowState> {
    return this.serial(async () => {
      const state = await this.read(); this.validate(state, command);
      if (command.stage >= 4 && state.status !== 'frozen') throw new Error('基线未冻结，不能生成实现计划');
      throw new Error('计划生成及后续阶段将在 M3 开放');
    });
  }
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
export const developmentService = new DevelopmentService();
