import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { seedSampleRequirement } from '../src/main/store/sampleRequirement';

const sampleRoot = path.resolve('resources/sample-requirement');
const root = await mkdtemp(path.join(os.tmpdir(), 'acceptance-sample-'));
try {
  const template = JSON.parse(await readFile(path.join(sampleRoot, 'requirement.json'), 'utf8'));
  assert.equal(await seedSampleRequirement(root, sampleRoot), true);
  const index = JSON.parse(await readFile(path.join(root, 'index.json'), 'utf8'));
  assert.deepEqual(index.requirements[0], template);
  assert.ok(template.feishu);
  assert.ok(template.issues.some((issue: { feishuSync?: unknown }) => issue.feishuSync));
  const dir = path.join(root, 'requirements', template.id);
  for (const asset of template.designAssets) for (const file of [asset.schemaFile, asset.screenshotFile, asset.thumbnailFile]) await stat(path.join(dir, 'design', asset.id, file));
  for (const asset of template.appSnapshots) for (const file of [asset.nodesFile, asset.screenshotFile, asset.thumbnailFile]) await stat(path.join(dir, 'app', asset.id, file));
  for (const issue of template.issues) for (const image of issue.images ?? []) await stat(path.join(dir, 'issues', issue.id, image.fileName));
  await writeFile(path.join(root, 'index.json'), JSON.stringify({ version: 1, requirements: [], feishuDeletions: [] }));
  assert.equal(await seedSampleRequirement(root, sampleRoot), false);
  assert.equal(JSON.parse(await readFile(path.join(root, 'index.json'), 'utf8')).requirements.length, 0);
  console.log('示例需求素材、飞书关联、首次初始化和删除后不重建验证通过');
} finally { await rm(root, { recursive: true, force: true }); }
