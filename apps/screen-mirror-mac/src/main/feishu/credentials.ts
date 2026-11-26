import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import type { FeishuCredentials } from './client';

/** 仅加载飞书配置，进程环境变量优先。文件不存在时允许应用正常启动。 */
export function loadFeishuEnvironment(filePath: string): void {
  try {
    const values = parse(readFileSync(filePath));
    for (const key of ['FEISHU_APP_ID', 'FEISHU_APP_SECRET'] as const) {
      if (process.env[key] === undefined && values[key] !== undefined) process.env[key] = values[key];
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[feishu] 无法读取环境配置文件:', (error as Error).message);
  }
}

/** 飞书应用凭据只由主进程从启动环境读取。 */
export async function loadFeishuCredentials(): Promise<FeishuCredentials | null> {
  const appId = process.env.FEISHU_APP_ID?.trim();
  const appSecret = process.env.FEISHU_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
}

export async function getFeishuCredentialStatus(): Promise<{ configured: boolean }> {
  return { configured: Boolean(await loadFeishuCredentials()) };
}
