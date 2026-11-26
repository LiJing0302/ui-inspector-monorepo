import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RequirementMeta } from '../../types/verify';
import { writeJsonAtomic } from './atomic';

/** Seed only a workspace that has never had an index. Existing and deleted data are untouched. */
export async function seedSampleRequirement(workspace: string, sampleRoot: string): Promise<boolean> {
  const index = path.join(workspace, 'index.json');
  try { await stat(index); return false; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }

  const sample = JSON.parse(await readFile(path.join(sampleRoot, 'requirement.json'), 'utf8')) as RequirementMeta;
  if (!sample.id || !/^[a-zA-Z0-9-]+$/.test(sample.id) || !Array.isArray(sample.designAssets) || !Array.isArray(sample.appSnapshots)) {
    throw new Error('示例需求数据无效');
  }
  const requirements = path.join(workspace, 'requirements');
  const target = path.join(requirements, sample.id);
  const marker = path.join(target, '.sample-seed');
  const staging = path.join(requirements, `.sample-${sample.id}-${process.pid}`);
  await mkdir(requirements, { recursive: true });
  try {
    let recover = false;
    try { await stat(marker); recover = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (!recover) {
      await cp(path.join(sampleRoot, 'files'), staging, { recursive: true, errorOnExist: true, force: false });
      await writeFile(path.join(staging, '.sample-seed'), '1');
      await rename(staging, target);
    }
    await writeJsonAtomic(index, { version: 1, requirements: [sample], feishuDeletions: [] });
    await rm(marker, { force: true });
    return true;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
