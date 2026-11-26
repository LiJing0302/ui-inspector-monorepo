import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyCorrection, detectDynamicForNode, pendingItems, processDesign } from '../src/index.ts';
import type { DesignInput, CorrectionOperation } from '../src/index.ts';
const input: DesignInput = JSON.parse(readFileSync(new URL('./product-detail.json', import.meta.url), 'utf8'));
const draft = processDesign(input, 'sample');
const dyn = (name: string) => draft.dynamics.filter(d => d.nodeName === name);
test('移植原型：7 模块、导航与底栏 fixed，同名同构列表和不同名按钮分开处理', () => {
  assert.equal(draft.modules.length, 7);
  assert.equal(draft.modules.find(m => m.name === '导航栏')!.position, 'fixed');
  assert.equal(draft.modules.find(m => m.name === '底部操作栏')!.position, 'fixed');
  assert.equal(draft.modules.find(m => m.name === '推荐商品列表')!.listTemplate!.instanceCount, 3);
  assert.equal(draft.modules.find(m => m.name === '底部操作栏')!.listTemplate, undefined);
  assert.equal(dyn('推荐商品列表')[0].type, 'count-variable');
});
test('移植原型：价格、销量、时间、主图、商品名、地址；固定短标题和按钮不误判', () => {
  for (const name of ['价格','销量']) assert.equal(dyn(name)[0].type, 'number-variable');
  assert.equal(dyn('倒计时')[0].type, 'unstable'); assert.equal(dyn('卡片价格').length, 3);
  assert.equal(dyn('商品主图')[0].type, 'content-variable');
  for (const name of ['商品名','配送地址']) assert.equal(dyn(name)[0].type, 'text-rows-variable');
  for (const name of ['标题','按钮文字','活动文案']) assert.equal(dyn(name).length, 0);
  assert.equal(detectDynamicForNode({ id: 'x', name: '促销标签', type: 'TEXT', rect: { x: 0,y: 0,width: 5,height: 5 },text: { characters: '已售罄' } })!.type,'state-variable');
});
test('移植原型：蓝图容器、图片、价格；倍率不改变设计坐标，待确认统一小于 0.85', () => {
  assert.equal(draft.blocks.filter(b => b.type === 'container').length,7);
  assert.equal(draft.blocks.find(b => b.name === '价格')!.variable,'width');
  assert.equal(draft.blocks.find(b => b.name === '商品主图')!.variable,'content');
  assert.deepEqual(processDesign({ ...input, exportScale: 1 },'sample').blocks,draft.blocks);
  assert.ok(pendingItems(draft).every(p => p.confidence < .85));
  const legacy = { id:'x',name:'标题',type:'TEXT',rect:{x:0,y:0,width:1,height:1},characters:'¥999' };
  assert.equal(detectDynamicForNode(legacy),null,'禁止读取 REST characters');
});
test('校正：合并、拆分、移交、改名、位置、动态改判/取消/补标、确认与记录', () => {
  let state = structuredClone(draft);
  const change = (operation: CorrectionOperation) => { state = applyCorrection(state,input,operation,'2026-11-26T00:00:00Z'); };
  change({ kind:'merge',moduleIds:['mod-3','mod-4'] }); assert.equal(state.modules.length,6);
  assert.equal(state.dynamics.find(d => d.nodeId==='4:2')!.moduleId,'mod-3');
  change({kind:'split',nodeId:'4:2',name:'独立价格'}); const target=state.modules.find(m=>m.name==='独立价格')!;
  assert.deepEqual(target.nodeIds,['4:2']);
  change({kind:'rename',moduleId:target.id,name:'价格模块'}); change({kind:'position',moduleId:target.id,position:'fixed'});
  change({kind:'move',nodeId:'4:3',moduleId:target.id});
  change({kind:'dynamic',nodeId:'4:2',type:'state-variable'}); assert.equal(state.blocks.find(b=>b.nodeId==='4:2'&&b.type!=='container')!.variable,'state');
  change({kind:'dynamic',nodeId:'4:2',type:null}); assert.equal(state.dynamics.some(d=>d.nodeId==='4:2'),false);
  change({kind:'dynamic',nodeId:'1:3',type:'content-variable'});
  for(const item of pendingItems(state)) change({kind:'confirm',key:item.key});
  assert.equal(state.stats.lowConfidenceCount,0); assert.ok(state.corrections.length>6);
  assert.equal(draft.modules.length,7,'原草稿不被修改');
  assert.equal(new Set(state.modules.flatMap(m=>m.nodeIds)).size,state.modules.reduce((n,m)=>n+m.nodeIds.length,0));
});
test('非法校正拒绝：空名称、未知模块/节点、整模块拆分、非法动态类型和重复合并', () => {
  for(const operation of [{kind:'rename',moduleId:'mod-1',name:''},{kind:'split',nodeId:'1:1',name:'整块'},{kind:'merge',moduleIds:['mod-1','mod-1']},{kind:'move',nodeId:'missing',moduleId:'mod-1'},{kind:'rename',moduleId:'missing',name:'x'},{kind:'dynamic',nodeId:'1:3',type:'bad'}]) {
    assert.throws(()=>applyCorrection(draft,input,operation as CorrectionOperation,'now'));
  }
});
test('真实仓库 schema 可直接处理，忽略隐藏子树并拒绝重复 ID', () => {
  const real: DesignInput = JSON.parse(readFileSync(new URL('../../../apps/screen-mirror-mac/resources/sample-requirement/files/design/94e3087f-5e05-49af-8966-7f4079c96b06/schema.json',import.meta.url),'utf8'));
  const result=processDesign(real,'real'); assert.ok(result.modules.length); assert.ok(result.blocks.length>100);
  const copy=structuredClone(input); copy.tree.children![0].visible=false;
  assert.equal(processDesign(copy,'hidden').modules.some(m=>m.rootNodeId==='1:1'),false);
  copy.tree.children![1].id=copy.tree.id; assert.throws(()=>processDesign(copy,'bad'));
});

test('模块保持自然容器边界，裁剪外子节点不撑大模块框', () => {
  const copy=structuredClone(input); copy.tree.children![0].children![0].rect.x=-5000;
  const result=processDesign(copy,'overflow');
  assert.deepEqual(result.modules[0].frame,{x:0,y:0,w:375,h:88});
});
