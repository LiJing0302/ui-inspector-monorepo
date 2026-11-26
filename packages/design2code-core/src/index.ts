import type { CorrectionOperation, DesignBlock, DesignDraft, DesignDynamic, DesignInput, DesignInputNode, DesignModule, DynamicType } from '../../inspector-protocol/src/design2code.ts';
export type * from '../../inspector-protocol/src/design2code.ts';
export const DYNAMIC_TYPES: DynamicType[] = ['content-variable', 'text-rows-variable', 'number-variable', 'count-variable', 'state-variable', 'unstable'];
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const variables: Record<DynamicType, DesignBlock['variable']> = {
  'content-variable': 'content', 'text-rows-variable': 'height', 'number-variable': 'width',
  'count-variable': 'count', 'state-variable': 'state', unstable: 'masked',
};
export function walk(root: DesignInputNode): DesignInputNode[] {
  if (root.visible === false) return [];
  return [root, ...(root.children ?? []).flatMap(walk)];
}
const frame = (node: DesignInputNode) => ({ x: node.rect.x, y: node.rect.y, w: node.rect.width, h: node.rect.height });
const image = (node: DesignInputNode) => node.fills?.some(fill => fill.type === 'IMAGE' && fill.visible !== false) || node.type === 'IMAGE' || /图|banner|运营|主图|avatar/i.test(node.name) && ['RECTANGLE', 'ELLIPSE'].includes(node.type);
export function detectDynamicForNode(node: DesignInputNode, inList = false): Pick<DesignDynamic, 'type' | 'confidence' | 'reason'> | null {
  const text = node.text?.characters ?? ''; const name = node.name;
  if (image(node)) return { type: 'content-variable', confidence: .92, reason: '图片填充或素材节点，内容随数据变化' };
  if (node.type !== 'TEXT') return null;
  if (/\d{1,2}:\d{2}(:\d{2})?|\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(text) || /倒计时|时间|日期/.test(name)) return { type: 'unstable', confidence: .95, reason: '时间、日期或倒计时，每次打开不同' };
  if (/[¥￥]\s*\d|^\d+\.\d{2}$/.test(text) || /价格|售价/.test(name)) return { type: 'number-variable', confidence: .93, reason: '价格数字与位数随商品变化' };
  if (/徽标|标签|已售罄|促销/.test(name) || /已售罄|仅剩/.test(text)) return { type: 'state-variable', confidence: .7, reason: '状态文案随业务状态出现或消失' };
  if (/已售|销量|库存|评分|好评|万件|人付款/.test(text) || /销量|库存|评分/.test(name)) return { type: 'number-variable', confidence: .88, reason: '销量、库存或评分类指标' };
  if (/地址|配送至/.test(text) || /地址/.test(name)) return { type: 'text-rows-variable', confidence: .85, reason: '地址长度与行数因人而异' };
  if (/商品名|描述|用户名/.test(name) || text.length >= 20) return { type: 'text-rows-variable', confidence: text.length >= 20 ? .8 : .72, reason: '长文本或业务文案，内容与行数可变' };
  if (inList) return { type: 'text-rows-variable', confidence: .65, reason: '列表实例内文案随条目变化' };
  return null;
}
const signature = (node: DesignInputNode): string => `${node.type}(${(node.children ?? []).filter(n => n.visible !== false).map(signature).join(',')})`;
function union(nodes: DesignInputNode[]) {
  const x = Math.min(...nodes.map(n => n.rect.x)); const y = Math.min(...nodes.map(n => n.rect.y));
  return { x, y, w: Math.max(...nodes.map(n => n.rect.x + n.rect.width)) - x, h: Math.max(...nodes.map(n => n.rect.y + n.rect.height)) - y };
}
export function pendingItems(draft: DesignDraft): { key: string; name: string; confidence: number }[] {
  return [...draft.modules.map(m => ({ key: `mod:${m.id}`, name: m.name, confidence: m.confidence })),
    ...draft.dynamics.map(d => ({ key: `dyn:${d.nodeId}`, name: d.nodeName, confidence: d.confidence }))]
    .filter(item => item.confidence < .85 && !draft.confirmed.includes(item.key));
}
/** 每次校正都重建归属与蓝图，避免模块、动态、色块出现三份互相矛盾的状态。 */
function rebuild(draft: DesignDraft, input: DesignInput): DesignDraft {
  const nodes = walk(input.tree); const byId = new Map(nodes.map(n => [n.id, n]));
  const parentById = new Map(nodes.flatMap(n => (n.children ?? []).map(child => [child.id, n.id] as const)));
  const owner = new Map<string, string>();
  for (const mod of draft.modules) {
    mod.nodeIds = [...new Set(mod.nodeIds)].filter(id => byId.has(id));
    if (!mod.nodeIds.length) throw new Error('模块不能为空');
    for (const id of mod.nodeIds) { if (owner.has(id)) throw new Error('节点不能同时属于两个模块'); owner.set(id, mod.id); }
    const members = new Set(mod.nodeIds);
    // 天然容器使用自身几何；只有合并或移交后的独立根取并集，不能把裁剪外后代算进模块框。
    mod.frame = union(mod.nodeIds.filter(id => !members.has(parentById.get(id) ?? '')).map(id => byId.get(id)!));
    if (!mod.nodeIds.includes(mod.rootNodeId)) mod.rootNodeId = mod.nodeIds[0];
    if (mod.listTemplate && ![mod.listTemplate.templateRootId, ...mod.listTemplate.instanceIds].every(id => mod.nodeIds.includes(id))) delete mod.listTemplate;
  }
  const dynamic = new Map(draft.dynamics.map(d => [d.nodeId, d]));
  draft.dynamics.forEach(d => { d.moduleId = owner.get(d.nodeId) ?? null; });
  draft.blocks = nodes.filter(n => n !== input.tree).flatMap(node => {
    const dyn = dynamic.get(node.id); let type: DesignBlock['type'] | null = null;
    if (image(node)) type = 'image';
    else if (node.type === 'TEXT') type = dyn?.type === 'number-variable' ? 'price' : 'text';
    else if (/按钮|button/i.test(node.name)) type = 'button';
    else if (['VECTOR', 'ELLIPSE', 'BOOLEAN_OPERATION'].includes(node.type)) type = 'icon';
    if (!type) return [];
    const moduleId = owner.get(node.id) ?? null;
    return [{ id: `${moduleId ?? 'page'}/${node.id}`, nodeId: node.id, moduleId, name: node.name, type, ...frame(node), variable: dyn ? variables[dyn.type] : null }];
  });
  for (const mod of draft.modules) draft.blocks.unshift({ id: `${mod.id}/container`, nodeId: mod.rootNodeId, moduleId: mod.id, name: mod.name, type: 'container', ...mod.frame, variable: dynamic.get(mod.rootNodeId)?.type === 'count-variable' ? 'count' : null });
  // 文本高度或条数变化后，下游块以相对间距为准。
  for (const block of draft.blocks.filter(b => b.type !== 'container')) {
    const anchor = draft.blocks.filter(a => a.moduleId === block.moduleId && a.nodeId !== block.nodeId && (a.variable === 'height' || a.variable === 'count') && a.y + a.h <= block.y && a.x < block.x + block.w && a.x + a.w > block.x)
      .sort((a, b) => b.y + b.h - a.y - a.h)[0];
    if (anchor) block.relativeTo = { anchor: anchor.nodeId, gapX: block.x - anchor.x, gapY: block.y - anchor.y - anchor.h };
  }
  draft.stats = { moduleCount: draft.modules.length, dynamicCount: draft.dynamics.length, blockCount: draft.blocks.length, lowConfidenceCount: pendingItems(draft).length };
  return draft;
}
export function processDesign(input: DesignInput, designAssetId: string): DesignDraft {
  if (![input.width, input.height, input.exportScale].every(v => Number.isFinite(v) && v > 0)) throw new Error('设计尺寸或截图倍率无效');
  const nodes = walk(input.tree); const ids = new Set<string>();
  for (const node of nodes) {
    if (!node.id || ids.has(node.id) || !Object.values(node.rect).every(Number.isFinite) || node.rect.width < 0 || node.rect.height < 0) throw new Error('设计节点 ID 或坐标无效');
    ids.add(node.id);
  }
  const modules: DesignModule[] = (input.tree.children ?? []).filter(n => n.visible !== false && ['FRAME', 'GROUP', 'COMPONENT', 'INSTANCE', 'SECTION', 'COMPONENT_SET'].includes(n.type)).map((node, i) => {
    const rect = frame(node);
    const mod: DesignModule = { id: `mod-${i + 1}`, name: node.name, rootNodeId: node.id, nodeIds: walk(node).map(n => n.id), frame: rect,
      position: rect.y <= 8 || rect.y + rect.h >= input.height - 8 ? 'fixed' : 'scroll', confidence: /导航|轮播|活动|价格|信息|列表|操作栏|header|list/i.test(node.name) ? .9 : .66 };
    const children = (node.children ?? []).filter(n => n.visible !== false && n.type === 'FRAME');
    if (children.length >= 2 && children[0].children?.length && children.every(n => n.name === children[0].name && signature(n) === signature(children[0]))) {
      mod.listTemplate = { templateRootId: children[0].id, instanceCount: children.length, instanceIds: children.map(n => n.id) };
    }
    return mod;
  });
  if (!modules.length) modules.push({ id: 'mod-1', name: input.frameName, rootNodeId: input.tree.id, nodeIds: nodes.map(n => n.id), frame: frame(input.tree), position: 'scroll', confidence: .66 });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const listNodes = new Set(modules.flatMap(m => m.listTemplate?.instanceIds ?? []).flatMap(id => walk(byId.get(id)!).map(node => node.id)));
  const dynamics: DesignDynamic[] = nodes.filter(n => n !== input.tree).flatMap(node => {
    const hit = detectDynamicForNode(node, listNodes.has(node.id));
    return hit ? [{ nodeId: node.id, nodeName: node.name, moduleId: null, ...hit }] : [];
  });
  for (const mod of modules) if (mod.listTemplate) dynamics.push({ nodeId: mod.rootNodeId, nodeName: mod.name, moduleId: mod.id, type: 'count-variable', confidence: .9, reason: `${mod.listTemplate.instanceCount} 个同名同构实例，条数随数据变化` });
  return rebuild({ version: 'draft', page: { name: input.frameName, width: input.width, height: input.height, designAssetId, exportScale: input.exportScale }, modules, dynamics, blocks: [], confirmed: [], corrections: [], stats: { moduleCount: 0, dynamicCount: 0, blockCount: 0, lowConfidenceCount: 0 } }, input);
}
export function applyCorrection(source: DesignDraft, input: DesignInput, operation: CorrectionOperation, at: string): DesignDraft {
  const draft = clone(source); const before = { modules: source.modules, dynamics: source.dynamics, confirmed: source.confirmed };
  const nodes = new Map(walk(input.tree).map(n => [n.id, n]));
  const moduleOf = (id: string) => { const m = draft.modules.find(m => m.id === id); if (!m) throw new Error('模块不存在'); return m; };
  const nodeOf = (id: string) => { const n = nodes.get(id); if (!n) throw new Error('节点不存在'); return n; };
  switch (operation.kind) {
    case 'confirm': if (!pendingItems(draft).some(p => p.key === operation.key)) throw new Error('待确认项不存在'); draft.confirmed.push(operation.key); break;
    case 'rename': { if (!operation.name.trim()) throw new Error('模块名称不能为空'); const m = moduleOf(operation.moduleId); m.name = operation.name.trim(); draft.confirmed.push(`mod:${m.id}`); break; }
    case 'position': { if (!['fixed', 'scroll'].includes(operation.position)) throw new Error('位置类型无效'); const m = moduleOf(operation.moduleId); m.position = operation.position; draft.confirmed.push(`mod:${m.id}`); break; }
    case 'merge': {
      if (new Set(operation.moduleIds).size !== 2) throw new Error('请选择两个不同模块');
      const [a, b] = operation.moduleIds.map(moduleOf); a.nodeIds = [...a.nodeIds, ...b.nodeIds]; delete a.listTemplate;
      draft.modules = draft.modules.filter(m => m.id !== b.id); draft.confirmed.push(`mod:${a.id}`); break;
    }
    case 'split': case 'move': {
      const node = nodeOf(operation.nodeId); if (node.id === input.tree.id) throw new Error('请选择页面内的子节点'); const subtree = new Set(walk(node).map(n => n.id));
      if (operation.kind === 'split' && !operation.name.trim()) throw new Error('模块名称不能为空');
      let target = operation.kind === 'move' ? moduleOf(operation.moduleId) : null;
      if (target && subtree.has(target.rootNodeId)) throw new Error('目标模块已在所选子树内');
      const touched = draft.modules.filter(m => m.nodeIds.some(id => subtree.has(id)));
      if (operation.kind === 'split' && touched.length === 1 && touched[0].nodeIds.every(id => subtree.has(id))) throw new Error('请选择模块内的子节点进行拆分');
      draft.modules.forEach(m => { m.nodeIds = m.nodeIds.filter(id => !subtree.has(id)); delete m.listTemplate; });
      draft.modules = draft.modules.filter(m => m.nodeIds.length);
      if (!target) { target = { id: `mod-user-${draft.corrections.length + 1}`, name: operation.kind === 'split' ? operation.name.trim() : node.name, rootNodeId: node.id, nodeIds: [], frame: frame(node), position: 'scroll', confidence: 1 }; draft.modules.push(target); }
      target.nodeIds.push(...subtree); draft.confirmed.push(`mod:${target.id}`); touched.forEach(m => draft.confirmed.push(`mod:${m.id}`)); break;
    }
    case 'dynamic': {
      const node = nodeOf(operation.nodeId); if (operation.type !== null && !DYNAMIC_TYPES.includes(operation.type)) throw new Error('动态类型无效');
      draft.dynamics = draft.dynamics.filter(d => d.nodeId !== node.id);
      if (operation.type) draft.dynamics.push({ nodeId: node.id, nodeName: node.name, moduleId: null, type: operation.type, confidence: 1, reason: '人工校正' });
      draft.confirmed.push(`dyn:${node.id}`); break;
    }
    default: throw new Error('不支持的校正操作');
  }
  draft.confirmed = [...new Set(draft.confirmed)]; rebuild(draft, input);
  draft.corrections.push({ at, operation, before, after: { modules: clone(draft.modules), dynamics: clone(draft.dynamics), confirmed: [...draft.confirmed] } });
  return draft;
}
