/**
 * 验收工作流的 IPC 层：把存储层 / 导入管线 / 采集模块接到渲染层。
 *
 * 约定（沿用主进程既有经验）：**handler 不能返回 BrowserWindow 等不可结构化克隆的对象**，
 * 否则 `invoke` 会直接 reject 且错误信息很难定位。这里统一只返回纯数据。
 */

import { app, BrowserWindow, dialog, ipcMain, nativeImage } from 'electron';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  normalizeTextSamples,
  platformLabel,
  type AppSnapshotMeta,
  type DesignAssetMeta,
  type Issue,
  type MatchPairMeta,
  type RequirementMeta,
} from '../types/verify';
import type { AcceptanceReceiverInfo } from '../types/acceptance';
import type {
  AcceptanceReadiness,
  AcceptanceRunHistoryItem,
  AcceptanceRunMeta,
  AiConfigStatus,
  AiConnectionTestResult,
  NodeMapping,
  RunAcceptanceInput,
  SaveNodeMappingInput,
  SaveAiConfigInput,
  TestAiConfigInput,
} from '../types/aiAcceptance';
import { getAiConfigStatus, loadAiConfig, saveAiConfig, testAiConnection } from './acceptance/ai';
import { FeishuClient } from './feishu/client';
import { ensureFeishuFields } from './feishu/fields';
import { getFeishuCredentialStatus, loadFeishuCredentials } from './feishu/credentials';
import { retryFeishuIssue, wakeFeishuSync } from './feishu/sync';
import type {
  AndroidCaptureResult,
  AndroidDeviceInfo,
  AppSnapshotReceived,
  CanvasCaptureBounds,
  CaptureAndroidInput,
  CreateRequirementInput,
  UpdateRequirementInput,
  DeleteAssetInput,
  ExportPairDebugInput,
  ExportPairDebugResult,
  ImportFigmaInput,
  ImportResult,
  RenameSnapshotInput,
  SaveIssueInput,
  SavePairInput,
  VerifyPairView,
} from '../types/ipc';
import type {
  ExportGroundTruthInput,
  ExportGroundTruthResult,
  GroundTruth,
  SaveGroundTruthInput,
} from '../types/groundTruth';

import {
  ensureAndroidAcceptanceReverse,
  listAndroidDevices,
  prepareAndroidAcceptanceReverse,
  receiveSdkSnapshot,
  removeAndroidAcceptanceReverse,
} from './capture/androidCapture';
import { AcceptanceReceiver, type AcceptanceUpload } from './capture/acceptanceReceiver';
import { createAcceptanceService } from './acceptance/service';
import {
  loadSamaClean,
  runSamaAcceptance,
  type SamaRunInput,
  type SamaRunResult,
} from './acceptance/sama';
import { exportPairDebug } from './acceptance/debugExport';
import { exportGroundTruth } from './acceptance/groundTruthExport';
import { importFigmaPackage } from './importer/figmaImport';
import { writeThumbnail } from './importer/thumb';
import { assetUrl } from './protocol';
import { writeBinaryAtomic, writeJsonAtomic } from './store/atomic';
import { loadAppNodes, loadDesignNodes } from './store/assets';
import { appSnapshotDir, designAssetDir, issueDir, issueImagePath, workspaceRoot } from './store/paths';
import {
  createId,
  createRequirement,
  deleteRequirement,
  listFeishuDeletions,
  queueFeishuDeletions,
  getRequirement,
  listRequirements,
  mutateRequirement,
  timestamp,
} from './store/workspace';

// ---------- 配对视图 ----------

function pairName(design: DesignAssetMeta | undefined, app: AppSnapshotMeta | undefined): string {
  if (design) return design.name;
  // 老快照没有 platform 字段时沿用历史兜底（这是配对/窗口名，不参与任何验收结论）
  if (app) return `${platformLabel(app.platform) ?? 'Android'} ${app.device ?? ''}`.trim();
  return '未命名配对';
}

/** 导出以便冒烟测试直接校验配对视图的组装结果 */
export async function buildPairViews(requirement: RequirementMeta): Promise<VerifyPairView[]> {
  const designById = new Map(requirement.designAssets.map((asset) => [asset.id, asset]));
  const appById = new Map(requirement.appSnapshots.map((snapshot) => [snapshot.id, snapshot]));

  const views: VerifyPairView[] = [];

  for (const [index, pair] of requirement.pairs.entries()) {
    const design = designById.get(pair.designAssetId);
    const app = appById.get(pair.appSnapshotId);
    if (!design || !app) continue;

    const [designNodes, appNodes] = await Promise.all([
      loadDesignNodes(requirement.id, design),
      loadAppNodes(requirement.id, app),
    ]);

    views.push({
      appIdentity: { appName: app.appName, appCarrier: app.appCarrier, platform: app.platform },
      meta: pair,
      name: pairName(design, app),
      pageNumber: index + 1,
      issueCount: requirement.issues.filter((issue) => issue.pairId === pair.id && issue.status === 'open')
        .length,
      design: {
        width: design.width,
        height: design.height,
        imageUrl: assetUrl(requirement.id, 'design', design.id, design.screenshotFile),
        imageLabel: `${design.name}（${design.width}×${design.height}）`,
        nodes: designNodes,
      },
      app: {
        width: app.width,
        platform: app.platform,
        acceptanceContext: app.acceptanceContext,
        devicePageWidth: app.devicePageWidth ?? (app.densityDpi
          ? (app.coordinateInset?.sdkWidth ?? app.pixelWidth) * 160 / app.densityDpi : app.width),
        sdkVersion: app.sdkVersion,
        height: app.height,
        // 物理像素比（iOS 3 / 安卓 2.625）：渲染层靠它把「面板上这个小数的来历」写出来 ——
        // 设备侧的长度读数总可以写成 `k / pixelRatio`（`w(8)` 在 3x 屏上是 `26/3` = 8.67）。
        // 只是把已存在的元数据带过去，不参与任何换算，见 `SideData.pixelRatio`。
        pixelRatio: app.densityDpi ? app.densityDpi / 160 : undefined,
        // 物理像素宽同样只是元数据透传：面板要用它构造投影契约（`@shared/pixelTransform`）
        // 把设计节点算成物理像素。老快照没有 pixelWidth → undefined → 面板整块不画。
        pixelWidth: app.pixelWidth,
        // 宿主取整档位：面板的目标像素与报告的几何期望值必须同源（同一个矩形两档差 1px）。
        // 未声明时**不在这里补默认值** —— 解析只有一份（`toPixelHostProfile`），
        // 两处各写一次 `?? 'presnap'` 就会在改默认值时漏掉一处。
        hostProfile: app.hostProfile,
        imageUrl: assetUrl(requirement.id, 'app', app.id, app.screenshotFile),
        imageLabel: `${app.device ?? app.platform}（${app.width}×${app.height}）`,
        nodes: appNodes,
      },
    });
  }

  return views;
}

/**
 * 配对写入：新建 / 复用 / 原地替换三种语义都收在这里。
 *
 * 抽成纯函数是为了能在冒烟测试里直接验证「替换不会多出一个配对」——
 * 这条分支靠 UI 点是验不出来的（UI 看起来都对，只是列表悄悄多了一项）。
 */
export function applyPairSave(requirement: RequirementMeta, input: SavePairInput): MatchPairMeta {
  // 替换：按 pairId 原地改两侧素材。
  // 缺省路径是「按组合查重再新建」，若用它来换一侧，新组合查不到就会**多出一个配对**，
  // 所以替换必须走这条分支。
  if (input.pairId) {
    const target = requirement.pairs.find((pair) => pair.id === input.pairId);
    if (target) {
      target.designAssetId = input.designAssetId;
      target.appSnapshotId = input.appSnapshotId;
      if (input.matchScore !== undefined) target.matchScore = input.matchScore;
      // 素材换了，之前的验收结论不再对应当前内容 → 回到待验收。
      // 已记录的问题**不删**（删除不可逆），由人复核后自行处理。
      target.status = 'pending';
      return target;
    }
  }

  const existing = requirement.pairs.find(
    (pair) => pair.designAssetId === input.designAssetId && pair.appSnapshotId === input.appSnapshotId,
  );
  if (existing) {
    existing.matchScore = input.matchScore;
    return existing;
  }

  const pair: MatchPairMeta = {
    id: createId(),
    requirementId: input.requirementId,
    designAssetId: input.designAssetId,
    appSnapshotId: input.appSnapshotId,
    matchScore: input.matchScore,
    status: 'pending',
    createdAt: timestamp(),
  };
  requirement.pairs.push(pair);
  return pair;
}

/** 素材种类。设计稿与截图的删除语义完全一致，只是所在数组不同 */
export type AssetKind = 'design' | 'app';

/** 删除素材的连带影响。返回给调用方（UI 提示 / 冒烟断言）用，不进 IPC 契约 */
export interface AssetDeletePlan {
  /** 素材是否存在。不存在时是**幂等空操作**：不抛错、不改任何数据 */
  found: boolean;
  /** 被级联删除的配对 id */
  pairIds: string[];
  /** 被级联删除的问题数 */
  issueCount: number;
}

/**
 * 删除一份素材（设计稿 / 截图），并**级联清掉引用它的配对与其下的问题**。
 *
 * 为什么不能只把素材从数组里摘掉：配对本质上只是「两份素材 id 的组合」，
 * 素材没了它就成悬空引用。而 `buildPairViews` 遇到解析不出的配对会 `continue` ——
 * 于是悬空配对**在界面上消失、却仍留在 index.json 里**：看不见、删不掉、
 * 还会让「配对总数」这类计数对不上（左列表 3 条、需求里其实 4 个）。
 * 问题记录同理，它们挂在 `pairId` 上，配对没了就没有归属。
 *
 * 抽成纯函数是为了能在冒烟里直接验证级联范围 —— 这条靠 UI 点是验不出来的：
 * 界面看起来都对（卡片和配对确实消失了），只有索引里是否残留幽灵数据看不出来。
 */
export function applyAssetDelete(
  requirement: RequirementMeta,
  kind: AssetKind,
  assetId: string,
  deletionQueue?: import('./store/workspace').FeishuDeletion[],
): AssetDeletePlan {
  const exists =
    kind === 'design'
      ? requirement.designAssets.some((asset) => asset.id === assetId)
      : requirement.appSnapshots.some((snapshot) => snapshot.id === assetId);
  if (!exists) return { found: false, pairIds: [], issueCount: 0 };

  if (kind === 'design') {
    requirement.designAssets = requirement.designAssets.filter((asset) => asset.id !== assetId);
  } else {
    requirement.appSnapshots = requirement.appSnapshots.filter(
      (snapshot) => snapshot.id !== assetId,
    );
  }

  // 同一份设计稿可以对多张截图、同一张截图也可以对多份设计稿，所以要收全部命中项
  const pairIds = requirement.pairs
    .filter((pair) =>
      kind === 'design' ? pair.designAssetId === assetId : pair.appSnapshotId === assetId,
    )
    .map((pair) => pair.id);

  if (pairIds.length > 0) {
    const dead = new Set(pairIds);
    requirement.pairs = requirement.pairs.filter((pair) => !dead.has(pair.id));
    const before = requirement.issues.length;
    if (deletionQueue) queueFeishuDeletions(requirement, requirement.issues.filter(issue => dead.has(issue.pairId)), deletionQueue);
    requirement.issues = requirement.issues.filter((issue) => !dead.has(issue.pairId));
    return { found: true, pairIds, issueCount: before - requirement.issues.length };
  }

  return { found: true, pairIds: [], issueCount: 0 };
}

/**
 * 素材删除的落盘顺序：**先改索引（`mutateRequirement` 内部已 persist）→ 再删目录**。
 * 反过来的话，删完目录还没写索引就崩溃，索引会指向一个不存在的目录 ——
 * 与 `deleteRequirement` 同一个理由。
 *
 * 目录清理失败只告警不抛错：用户的意图（素材从需求里消失）已经达成，
 * 残留一个孤儿目录不影响任何功能。而且素材级目录**不在 reconcile 的覆盖范围**
 * （`initWorkspace` 只查需求目录），这里更不能让它把整个删除动作拖失败。
 */
async function removeAsset(
  requirementId: string,
  kind: AssetKind,
  assetId: string,
): Promise<void> {
  const plan = await mutateRequirement(requirementId, (requirement, queue) =>
    applyAssetDelete(requirement, kind, assetId, queue),
  );
  if (!plan.found) return;
  wakeFeishuSync();

  const dir =
    kind === 'design'
      ? designAssetDir(requirementId, assetId)
      : appSnapshotDir(requirementId, assetId);
  await rm(dir, { recursive: true, force: true }).catch((cause: unknown) => {
    console.warn(`[verify] 素材目录清理失败（索引已更新，仅残留孤儿目录）：${dir}`, cause);
  });
}

// ---------- IPC 注册 ----------

/**
 * USB 直传隧道的巡检间隔。
 *
 * 这个值决定「插上线之后多久 App 判定 USB 可行」，也决定设备重插后多久恢复 ——
 * 太短会让 adb 被无谓地反复调用，太长则用户插好线还要等。15 秒是两者之间的折中：
 * 手机侧探一次只要 1.2 秒超时，探不到会立刻落到局域网，不会卡住用户。
 */
const USB_REVERSE_KEEPALIVE_MS = 15 * 1000;

export function registerVerifyIpc(
  receiver: AcceptanceReceiver,
  hooks: { onAppSnapshotReceived?: (result: AppSnapshotReceived) => void } = {},
): void {
  const acceptance = createAcceptanceService();
  let activeUsbReverse: { serial: string; devicePort: number } | null = null;
  /** 常驻等待期间的 USB 隧道巡检定时器；没开常驻时为空。 */
  let usbReverseTimer: NodeJS.Timeout | null = null;

  const clearUsbReverse = async (): Promise<void> => {
    const reverse = activeUsbReverse;
    activeUsbReverse = null;
    if (reverse) await removeAndroidAcceptanceReverse(reverse.serial, reverse.devicePort);
  };

  const feishuClient = async (): Promise<FeishuClient> => {
    const credentials = await loadFeishuCredentials();
    if (!credentials) throw new Error('请在 .env 配置文件中设置 FEISHU_APP_ID 和 FEISHU_APP_SECRET 后重启应用');
    return new FeishuClient(credentials);
  };
  const validateFeishuLink = async (input: NonNullable<CreateRequirementInput['feishu']>): Promise<NonNullable<RequirementMeta['feishu']>> => {
    const client = await feishuClient();
    const resolved = await client.resolveLink(input.url);
    if (resolved.appToken !== input.appToken) throw new Error('表格链接与选择的数据表不匹配，请重新连接');
    const tables = await client.listTables(resolved.appToken);
    const table = tables.find(item => item.id === input.tableId);
    if (!table) throw new Error('找不到所选数据表，请重新连接');
    const fields = await client.listFields({ appToken: resolved.appToken, tableId: table.id });
    const checks: Array<[string, string | undefined, number]> = [
      ['问题 ID', input.fields.issueId, 1], ['问题描述', input.fields.description, 1],
      ['问题等级', input.fields.severity, 1], ['创建时间', input.fields.createdAt, 5],
      ['问题图片', input.fields.images, 17],
      ...(input.fields.status ? [['问题状态', input.fields.status, 1] as [string, string, number]] : []),
      ...([['应用名称', input.fields.appName], ['系统平台', input.fields.platform], ['应用形态', input.fields.appCarrier]] as Array<[string, string | undefined]>).filter(([, name]) => name).map(([label, name]) => [label, name, 1] as [string, string | undefined, number]),
    ];
    const selected = checks.map(([, name]) => name);
    if (new Set(selected).size !== selected.length) throw new Error('每项同步信息必须选择不同的飞书字段');
    for (const [label, name, type] of checks) {
      if (!name || !fields.some(field => field.name === name && field.type === type)) throw new Error(`请选择有效的${label}字段`);
    }
    return { id: createId(), url: input.url.trim(), appToken: resolved.appToken, tableId: table.id, tableName: table.name, fields: { ...input.fields } };
  };
  ipcMain.handle('verify:feishu-credential-status', () => getFeishuCredentialStatus());
  ipcMain.handle('verify:feishu-create-table', async (_event, input: { appToken: string; name: string }) => {
    if (!input || typeof input.appToken !== 'string' || typeof input.name !== 'string') throw new Error('无效的数据表配置');
    return (await feishuClient()).createTable(input.appToken, input.name);
  });
  ipcMain.handle('verify:feishu-resolve-link', async (_event, url: string) => {
    const client = await feishuClient();
    const target = await client.resolveLink(url);
    return { ...target, tables: await client.listTables(target.appToken) };
  });
  ipcMain.handle('verify:feishu-fields', async (_event, target: { appToken: string; tableId: string }) =>
    (await feishuClient()).listFields(target));
  ipcMain.handle('verify:feishu-ensure-fields', async (_event, target: { appToken: string; tableId: string }) =>
    ensureFeishuFields(await feishuClient(), target));
  ipcMain.handle('verify:feishu-check-table', async (_event, requirementId: string) => {
    const requirement = await getRequirement(requirementId);
    const link = requirement?.feishu;
    if (!link) return null;
    const tables = await (await feishuClient()).listTables(link.appToken);
    return { linkId: link.id, exists: tables.some(table => table.id === link.tableId) };
  });
  ipcMain.handle('verify:feishu-replace-missing-table', async (_event, requirementId: string, expectedLinkId: string, input: NonNullable<CreateRequirementInput['feishu']>) => {
    const previous = (await getRequirement(requirementId))?.feishu;
    if (!previous || previous.id !== expectedLinkId || previous.appToken !== input.appToken) throw new Error('飞书关联已更改，请重新打开需求');
    const validated = await validateFeishuLink(input);
    const result = await mutateRequirement(requirementId, requirement => {
      if (requirement.feishu?.id !== expectedLinkId) throw new Error('飞书关联已更改，请重新打开需求');
      requirement.feishu = validated;
      for (const issue of requirement.issues) {
        issue.feishuSync = { linkId: validated.id, status: 'pending', revision: (issue.feishuSync?.revision ?? 0) + 1 };
      }
      return requirement;
    });
    wakeFeishuSync();
    return result;
  });
  ipcMain.handle('verify:feishu-retry', (_event, requirementId: string, issueId: string) => retryFeishuIssue(requirementId, issueId));

  ipcMain.handle('verify:req-list', (): Promise<RequirementMeta[]> => listRequirements());

  ipcMain.handle('verify:req-get', (_event, id: string): Promise<RequirementMeta | null> =>
    getRequirement(id),
  );

  ipcMain.handle('verify:design-view', async (_event, input: { requirementId: string; assetId: string }) => {
    const requirement = await getRequirement(input.requirementId);
    const design = requirement?.designAssets.find((asset) => asset.id === input.assetId);
    if (!design) throw new Error('设计素材不存在');
    return { width: design.width, height: design.height, imageLabel: design.name,
      imageUrl: assetUrl(requirement!.id, 'design', design.id, design.screenshotFile),
      nodes: await loadDesignNodes(requirement!.id, design) };
  });

  ipcMain.handle('verify:req-create', async (_event, input: CreateRequirementInput): Promise<RequirementMeta> => {
    const feishu = input.feishu ? await validateFeishuLink(input.feishu) : undefined;
    return createRequirement({ ...input, feishu });
  });

  ipcMain.handle('verify:req-update', async (_event, input: UpdateRequirementInput): Promise<RequirementMeta> => {
    const validated = input.feishu ? await validateFeishuLink(input.feishu) : undefined;
    const result = await mutateRequirement(input.id, requirement => {
      const name = input.name.trim();
      if (!name) throw new Error('请输入需求名称');
      requirement.name = name;
      requirement.description = input.description?.trim() || undefined;
      requirement.frontendPlatform = input.frontendPlatform?.trim() || 'APP';
      requirement.frontendOwners = input.frontendOwners?.filter(item => item.platform.trim() && item.owner.trim())
        .map(item => ({ platform: item.platform.trim(), owner: item.owner.trim() }));
      // Undefined means an older client did not send this field; null explicitly unlinks.
      if (input.feishu !== undefined) {
        const previous = requirement.feishu;
        if (validated && previous && previous.appToken === validated.appToken && previous.tableId === validated.tableId) validated.id = previous.id;
        const changed = JSON.stringify(previous) !== JSON.stringify(validated);
        requirement.feishu = validated;
        if (changed) for (const issue of requirement.issues) {
          if (!validated) delete issue.feishuSync;
          else {
            const sameLink = issue.feishuSync?.linkId === validated.id;
            issue.feishuSync = { linkId: validated.id, status: 'pending', revision: (issue.feishuSync?.revision ?? 0) + 1,
              ...(sameLink && issue.feishuSync?.recordId ? { recordId: issue.feishuSync.recordId } : {}),
              ...(sameLink && issue.feishuSync?.createRequest ? { createRequest: issue.feishuSync.createRequest } : {}) };
          }
        }
      }
      return requirement;
    });
    wakeFeishuSync();
    return result;
  });

  ipcMain.handle('verify:req-delete', (_event, id: string): Promise<void> => deleteRequirement(id));

  ipcMain.handle('verify:save-figma-plugin', async (): Promise<boolean> => {
    const source = path.join(app.getAppPath(), process.env.ELECTRON_RENDERER_URL ? 'src/renderer/public' : 'out/renderer', 'figma-plugin.zip');
    const bytes = await readFile(source);
    const picked = await dialog.showSaveDialog({ title: '保存 Figma 插件', defaultPath: 'ui-acceptance-figma-plugin.zip', filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }] });
    if (picked.canceled || !picked.filePath) return false;
    await writeFile(picked.filePath, bytes);
    return true;
  });

  ipcMain.handle('verify:pick-import-path', async (): Promise<string | null> => {
    const picked = await dialog.showOpenDialog({
      title: '选择 Figma 导出包（zip 或导出文件夹）',
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Figma 导出包', extensions: ['zip'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    return picked.filePaths[0] ?? null;
  });

  ipcMain.handle('verify:import-figma', (_event, input: ImportFigmaInput): Promise<ImportResult> =>
    importFigmaPackage(input.requirementId, input.sourcePath, input.conflict),
  );

  ipcMain.handle('verify:android-devices', (): Promise<AndroidDeviceInfo[]> => listAndroidDevices());

  ipcMain.handle(
    'verify:acceptance-receiver',
    (): AcceptanceReceiverInfo => receiver.info(),
  );

  ipcMain.handle(
    'verify:cancel-android-capture',
    async (): Promise<void> => {
      receiver.cancelWait();
      await clearUsbReverse();
    },
  );

  /**
   * 把一份 SDK 上传落成这个需求下的一份 App 截图。
   *
   * 手动接收与常驻接收共用一份实现：两者的差别只在「谁在等这份上传」，落盘这件事一个字都
   * 不该分叉 —— 一旦分叉，就会长出「手动传的能进去、常驻传的缺个缩略图」这种只在一条路上
   * 出现的问题，而它恰好不会在你手测的那条路上出现。
   */
  const persistAppSnapshot = async (
    requirementId: string,
    upload: AcceptanceUpload,
  ): Promise<AndroidCaptureResult> => {
    const output = receiveSdkSnapshot(upload);

    const snapshotId = createId();
    const dir = appSnapshotDir(requirementId, snapshotId);

    const screenshotName = 'screenshot.png';
    const screenshotPath = path.join(dir, screenshotName);
    await writeBinaryAtomic(screenshotPath, output.screenshot);

    const nodesFile = 'nodes.json';
    await writeJsonAtomic(path.join(dir, nodesFile), output.nodes);

    await writeThumbnail(screenshotPath, path.join(dir, 'thumb.png'));

    const meta: AppSnapshotMeta = {
      id: snapshotId,
      requirementId,
      // 照抄上传里报的平台（Android / iOS 共用这一条接收链）。写死 'android' 时，
      // iPhone 上采的那份会被记成安卓，配对列表里就成了「Android iPhone 15」。
      platform: output.platform,
      device: output.deviceModel,
      devicePageWidth: output.devicePageWidth,
      width: output.logicalWidth,
      height: output.logicalHeight,
      pixelWidth: output.pixelWidth,
      pixelHeight: output.pixelHeight,
      densityDpi: output.densityDpi,
      acceptanceContext: output.acceptanceContext,
      appName: output.appName,
      appCarrier: output.appCarrier,
      sdkVersion: output.sdkVersion,
      nodesFile,
      screenshotFile: screenshotName,
      thumbnailFile: 'thumb.png',
      nodeCount: output.nodes.length,
      textSamples: normalizeTextSamples(output.nodes.map((node) => node.text)),
      // 默认名给个有信息量的（前台包名 / 机型），UI 同学再改成页面名。
      // 兜底那个名字要跟着平台走 —— 写死「Android 截图」在 iOS 那条路上就是错的。
      label:
        output.packageName ??
        output.deviceModel ??
        `${platformLabel(output.platform) ?? 'App'} 截图`,
      source: 'sdk',
      captureId: output.captureId,
      collectionQuality: output.collection,
      coordinateInset: output.coordinateInset,
      capturedAt: timestamp(),
      foregroundPackage: output.packageName,
    };

    // 先写文件、后写索引
    await writeJsonAtomic(path.join(dir, 'meta.json'), meta);
    await mutateRequirement(requirementId, (requirement: RequirementMeta) => {
      requirement.appSnapshots.push(meta);
    });

    return {
      snapshotId,
      captureId: output.captureId,
      source: output.source,
      nodeCount: meta.nodeCount,
      width: meta.width,
      height: meta.height,
      pixelWidth: meta.pixelWidth,
      pixelHeight: meta.pixelHeight,
      densityDpi: meta.densityDpi ?? 0,
      collection: output.collection,
      packageName: output.packageName,
      deviceModel: output.deviceModel,
      warning: output.warning,
    };
  };

  ipcMain.handle(
    'verify:capture-android',
    async (_event, request: CaptureAndroidInput): Promise<AndroidCaptureResult> => {
      if (request.transport === 'usb') {
        activeUsbReverse = await prepareAndroidAcceptanceReverse(
          request.androidSerial,
          receiver.info().port,
        );
      }

      // 立靶 + 等上传是一次调用：靶是「这份快照算哪个需求的」唯一依据，
      // 与等待分开会出现「立了靶但没人接」的中间态 —— 那时上传会被接受却没人落盘。
      try {
        const upload = await receiver.waitForUpload({
          requirementId: request.requirementId,
          ttlMs: request.ttlMs,
        });
        return await persistAppSnapshot(request.requirementId, upload);
      } finally {
        await clearUsbReverse();
      }
    },
  );

  /**
   * 常驻接收：手机点「上传」时 Mac 侧**没有人在 `await`**（用户没点过任何按钮），
   * 这份快照由这里接住 —— 落盘，然后推给验收页刷新。
   *
   * 失败只记日志：这是一次没有请求方在等的服务端动作，没有人能收到这个错误，
   * 唯一有意义的做法是把它留在日志里，同时让界面上的「等待中」状态继续有效。
   */
  receiver.onReceived = (upload) => {
    void persistAppSnapshot(upload.requirementId, upload)
      .then((result) => hooks.onAppSnapshotReceived?.({ ...result, requirementId: upload.requirementId }))
      .catch((error: unknown) => {
        console.error('[acceptance] 常驻接收落盘失败：', (error as Error).message);
      });
  };

  /**
   * 巡检并补齐 USB 直传隧道（adb reverse）。
   *
   * 手动时代隧道是点「开始接收（USB直传）」时建的、等到就拆 —— 那时它只需要活过一次等待。
   * 改成常驻等待之后，隧道必须**一直活着**：手机侧判断「USB 直传可不可行」探的就是这条
   * 隧道（`127.0.0.1:23458`），它不存在的话每次都被判不可行，用户就只能走局域网，
   * 而「插着线却总走 WiFi」这件事从界面上完全看不出来。
   * 设备重插、adb server 重启都会让映射消失，所以定期补一次 —— 纯幂等操作。
   */
  const ensureUsbReverses = async (): Promise<void> => {
    const devices = await listAndroidDevices().catch(() => [] as AndroidDeviceInfo[]);
    const port = receiver.info().port;
    for (const device of devices.filter((item) => item.state === 'device')) {
      await ensureAndroidAcceptanceReverse(device.serial, port).catch(() => {});
    }
  };

  const setUsbReverseKeepAlive = (active: boolean): void => {
    if (usbReverseTimer) clearInterval(usbReverseTimer);
    usbReverseTimer = null;
    if (!active) return;
    void ensureUsbReverses();
    usbReverseTimer = setInterval(() => void ensureUsbReverses(), USB_REVERSE_KEEPALIVE_MS);
    usbReverseTimer.unref?.();
  };

  /**
   * 常驻等待登记：验收页打开某个需求时调用，传 null（离开需求页）即撤销。
   *
   * 用一条独立通道而不是复用 `verify:capture-android`：那条通道的语义是「立靶 + 等一份」，
   * 会挂住一个 Promise 直到上传到达或超时；常驻等待没有任何人在等，两者混在一起会让
   * 「界面切走了，可旧的那个等待还活着」这类竞态无处安放。
   */
  ipcMain.handle(
    'verify:acceptance-standby',
    (_event, requirementId: string | null): AcceptanceReceiverInfo => {
      const info = receiver.setStandbyTarget(requirementId);
      setUsbReverseKeepAlive(receiver.standbyTarget() !== null);
      return info;
    },
  );

  ipcMain.handle('verify:snapshot-rename', (_event, input: RenameSnapshotInput): Promise<void> =>
    mutateOwningRequirement(input.snapshotId, (requirement: RequirementMeta) => {
      const snapshot = requirement.appSnapshots.find((item) => item.id === input.snapshotId);
      if (snapshot) snapshot.label = input.label.trim() || snapshot.label;
    }),
  );

  ipcMain.handle('verify:snapshot-identity', (_event, input: { requirementId: string; snapshotId: string; appName: string; appCarrier: string; platform: string }): Promise<void> =>
    mutateRequirement(input.requirementId, requirement => {
      const snapshot = requirement.appSnapshots.find(item => item.id === input.snapshotId);
      if (!snapshot) throw new Error('找不到截图');
      if (typeof input.appName !== 'string' || !input.appName.trim() || input.appName.trim().length > 100 || !['app', 'miniprogram', 'h5'].includes(input.appCarrier) || !['ios', 'android'].includes(input.platform)) throw new Error('应用信息无效');
      if ((snapshot.platform === 'android' || snapshot.platform === 'ios') && snapshot.platform !== input.platform) throw new Error('系统平台由采集设备决定，无法修改');
      snapshot.appName = input.appName.trim();
      snapshot.appCarrier = input.appCarrier as AppSnapshotMeta['appCarrier'];
      snapshot.platform = input.platform as AppSnapshotMeta['platform'];
    }),
  );

  // 删除素材（设计稿 / 截图）。两者语义一致：素材本身 + 引用它的配对 + 那些配对的问题
  ipcMain.handle('verify:design-delete', (_event, input: DeleteAssetInput): Promise<void> =>
    removeAsset(input.requirementId, 'design', input.assetId),
  );

  ipcMain.handle('verify:snapshot-delete', (_event, input: DeleteAssetInput): Promise<void> =>
    removeAsset(input.requirementId, 'app', input.assetId),
  );

  ipcMain.handle('verify:pair-save', (_event, input: SavePairInput): Promise<MatchPairMeta> =>
    mutateRequirement(input.requirementId, (requirement: RequirementMeta): MatchPairMeta => {
      const snapshot = requirement.appSnapshots.find(item => item.id === input.appSnapshotId);
      if (!snapshot?.appName?.trim() || !snapshot.appCarrier || !['android', 'ios'].includes(snapshot.platform)) throw new Error('截图缺少应用信息，请通过 SDK 重新上传');
      return applyPairSave(requirement, input);
    }),
  );

  ipcMain.handle('verify:pair-delete', async (_event, id: string): Promise<void> => {
    await mutateOwningRequirement(id, (requirement, queue) => {
      queueFeishuDeletions(requirement, requirement.issues.filter(issue => issue.pairId === id), queue);
      requirement.pairs = requirement.pairs.filter((pair) => pair.id !== id);
      requirement.issues = requirement.issues.filter((issue) => issue.pairId !== id);
    });
    wakeFeishuSync();
  });

  ipcMain.handle('verify:canvas-capture', async (event, bounds: CanvasCaptureBounds) => {
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) {
      throw new Error('画布截取区域无效');
    }
    if (bounds.width <= 0 || bounds.height <= 0 || bounds.width > 8192 || bounds.height > 8192) {
      throw new Error('画布截取区域尺寸无效');
    }
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || window.isDestroyed()) throw new Error('验收窗口不可用');
    const image = await window.webContents.capturePage({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
    const png = image.toPNG();
    const size = image.getSize();
    return {
      dataUrl: `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
      width: size.width,
      height: size.height,
    };
  });

  ipcMain.handle('verify:issue-images-supported', () => true);

  ipcMain.handle('verify:issue-save', async (_event, input: SaveIssueInput): Promise<Issue> => {
    const requirement = await getRequirement(input.requirementId);
    if (!requirement) throw new Error('需求不存在');
    const existing = input.id ? requirement.issues.find((issue) => issue.id === input.id) : undefined;
    if (!existing) {
      const pair = requirement.pairs.find(item => item.id === input.pairId);
      const snapshot = requirement.appSnapshots.find(item => item.id === pair?.appSnapshotId);
      if (!snapshot?.appName?.trim() || !snapshot.appCarrier || !['android', 'ios'].includes(snapshot.platform)) throw new Error('当前截图缺少应用信息，请通过 SDK 重新上传');
    }
    const issueId = existing?.id ?? createId();
    const oldFiles = existing ? [...(existing.images ?? []), ...(existing.image ? [existing.image] : [])] : [];
    const hadLegacyImage = Boolean(existing?.image);
    if (input.images !== undefined && input.image !== undefined) throw new Error('不能同时设置单张和多张问题图片');
    const decodeImage = (dataUrl: string) => {
      const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!match) throw new Error('问题图片格式无效');
      const bytes = Buffer.from(match[1], 'base64');
      if (bytes.length === 0 || bytes.length > 12 * 1024 * 1024) throw new Error('问题图片大小无效');
      const size = nativeImage.createFromBuffer(bytes).getSize();
      if (size.width <= 0 || size.height <= 0) throw new Error('问题图片尺寸无效');
      return { bytes, size };
    };
    const decodedImages = input.images?.map(item => decodeImage(item.dataUrl));
    const decodedImage = input.image ? decodeImage(input.image.dataUrl) : undefined;
    const writtenPaths: string[] = [];
    let image: Issue['image'] | undefined;
    let images: Issue['images'] | undefined;
    try {
      if (decodedImages) {
        images = [];
        for (const decoded of decodedImages) {
          const fileName = `capture-${createId()}.png`;
          const filePath = issueImagePath(input.requirementId, issueId, fileName);
          await writeBinaryAtomic(filePath, decoded.bytes);
          writtenPaths.push(filePath);
          images.push({ fileName, width: decoded.size.width, height: decoded.size.height });
        }
      } else if (decodedImage) {
        await writeBinaryAtomic(issueImagePath(input.requirementId, issueId), decodedImage.bytes);
        image = { fileName: 'capture.png', width: decodedImage.size.width, height: decodedImage.size.height };
      }
      const issue = await mutateRequirement(input.requirementId, (nextRequirement: RequirementMeta): Issue => {
        if (input.id) {
          const saved = nextRequirement.issues.find((item) => item.id === input.id);
          if (saved) {
            saved.severity = input.severity;
            saved.description = input.description;
            if (input.acceptanceEvidence !== undefined) saved.acceptanceEvidence = input.acceptanceEvidence;
            if (images !== undefined) { saved.images = images; delete saved.image; }
            else if (input.image !== undefined) saved.image = image;
            saved.position = input.position;
            saved.nodeId = input.nodeId;
            if (input.designNodeId !== undefined) saved.designNodeId = input.designNodeId;
            if (input.appNodeId !== undefined) saved.appNodeId = input.appNodeId;
            saved.source = input.source;
            if (nextRequirement.feishu) {
              const previous = saved.feishuSync;
              saved.feishuSync = { linkId: nextRequirement.feishu.id, status: 'pending', revision: (previous?.revision ?? 0) + 1,
                ...(previous?.linkId === nextRequirement.feishu.id && previous.recordId ? { recordId: previous.recordId } : {}),
                ...(previous?.linkId === nextRequirement.feishu.id && previous.createRequest ? { createRequest: previous.createRequest } : {}) };
            }
            return saved;
          }
        }
        const pair = nextRequirement.pairs.find(item => item.id === input.pairId);
        const snapshot = nextRequirement.appSnapshots.find(item => item.id === pair?.appSnapshotId);
        if (!snapshot?.appName?.trim() || !snapshot.appCarrier || !['android', 'ios'].includes(snapshot.platform)) throw new Error('当前截图缺少应用信息，请通过 SDK 重新上传');
        const created: Issue = {
          appIdentityCaptured: true,
          appName: snapshot?.appName,
          platform: snapshot?.platform,
          appCarrier: snapshot?.appCarrier,
          id: issueId,
          requirementId: input.requirementId,
          pairId: input.pairId,
          source: input.source,
          position: input.position,
          nodeId: input.nodeId,
          designNodeId: input.designNodeId ?? null,
          appNodeId: input.appNodeId ?? null,
          severity: input.severity,
          description: input.description,
          ...(input.acceptanceEvidence !== undefined ? { acceptanceEvidence: input.acceptanceEvidence } : {}),
          ...(images?.length ? { images } : {}),
          ...(image ? { image } : {}),
          status: 'open',
          createdAt: timestamp(),
        };
        if (nextRequirement.feishu) created.feishuSync = { linkId: nextRequirement.feishu.id, status: 'pending', revision: 1 };
        nextRequirement.issues.push(created);
        return created;
      });
      if (images !== undefined && existing) {
        await Promise.all(oldFiles.filter(item => /^capture(?:-[a-zA-Z0-9_-]+)?\.png$/.test(item.fileName))
          .map(item => rm(issueImagePath(input.requirementId, issueId, item.fileName), { force: true }).catch(() => {})));
      } else if (input.image === null && hadLegacyImage) {
        await rm(issueImagePath(input.requirementId, issueId), { force: true }).catch(() => {});
      }
      wakeFeishuSync();
      return issue;
    } catch (error) {
      await Promise.all(writtenPaths.map(filePath => rm(filePath, { force: true }).catch(() => {})));
      throw error;
    }
  });

  ipcMain.handle('verify:issue-delete', async (_event, id: string): Promise<void> => {
    const requirements = await listRequirements();
    const owner = requirements.find((requirement) => requirement.issues.some((issue) => issue.id === id));
    await mutateOwningRequirement(id, (requirement, queue) => {
      queueFeishuDeletions(requirement, requirement.issues.filter(issue => issue.id === id), queue);
      requirement.issues = requirement.issues.filter((issue) => issue.id !== id);
    });
    wakeFeishuSync();
    if (owner) await rm(issueDir(owner.id, id), { recursive: true, force: true });
  });

  ipcMain.handle('verify:feishu-deletion-status', async (_event, requirementId: string) => {
    const items = (await listFeishuDeletions()).filter(item => item.requirementId === requirementId);
    return { pending: items.length, error: items.find(item => item.error)?.error };
  });

  ipcMain.handle('verify:pairs', async (_event, requirementId: string): Promise<VerifyPairView[]> => {
    const requirement = await getRequirement(requirementId);
    if (!requirement) return [];
    return buildPairViews(requirement);
  });

  /**
   * 配对调试包导出。刻意**不做成「保存到…」对话框**：排查一个需求时通常要连着导好几页，
   * 每次弹窗都要选一遍目录，反而更容易存丢。固定目录 + 返回路径，由界面把路径亮出来。
   */
  ipcMain.handle(
    'verify:export-pair-debug',
    (_event, input: ExportPairDebugInput): Promise<ExportPairDebugResult> => exportPairDebug(input),
  );

  // ---------- 节点级验收 ----------
  // 这五个通道在 preload 里已经暴露给渲染层，缺一个就是「点了没反应」的静默失败。

  ipcMain.handle('verify:acceptance-readiness', (_event, pairId: string): Promise<AcceptanceReadiness> =>
    acceptance.getReadiness(pairId),
  );

  ipcMain.handle('verify:ai-config-status', (): Promise<AiConfigStatus> => getAiConfigStatus());
  ipcMain.handle('verify:ai-config-save', (_event, input: SaveAiConfigInput): Promise<AiConfigStatus> =>
    saveAiConfig(input));
  ipcMain.handle('verify:ai-config-test', (_event, input: TestAiConfigInput): Promise<AiConnectionTestResult> =>
    testAiConnection(input));

  ipcMain.handle('verify:acceptance-run', (_event, input: RunAcceptanceInput): Promise<AcceptanceRunMeta> =>
    acceptance.runAcceptance(input),
  );

  // ---------- SAMA 引擎（packages/ai-acceptance）----------
  // 与上面的规则引擎**并列**：同一份 workspace 素材、另一套方法论（L0 整形 → L1 锚点保序
  // 拟合 → L2 分区 VLM → L3 分权裁决），结论单独返回、面板单独呈现。
  // 为什么不复用 `acceptance`：两者的结果模型不同，且现有人工映射 / 运行历史 / ground truth
  // 都长在旧模型上。详见 src/main/acceptance/sama.ts 顶部。
  ipcMain.handle('verify:sama-run', (_event, input: SamaRunInput): Promise<SamaRunResult> =>
    // workspace 根与 AI 配置由宿主注入（`sama.ts` 刻意不 import electron，见该文件顶部）。
    runSamaAcceptance(input, { workspaceRoot: workspaceRoot(), loadAiConfig }),
  );

  // 清洗明细（人工核验卡点①）：只跑 L0，不跑验收；不传 AI 配置（用不上）。
  // ⚠️ 与 `verify:sama-run` **并列**而不是它的子集 —— 核验清洗不该触发整条验收链路。
  ipcMain.handle(
    'verify:sama-clean',
    (_event, input: { pairId: string }): ReturnType<typeof loadSamaClean> =>
      loadSamaClean(input, { workspaceRoot: workspaceRoot() }),
  );

  ipcMain.handle(
    'verify:acceptance-run-get',
    (_event, input: { requirementId: string; runId: string }): Promise<AcceptanceRunMeta | null> =>
      acceptance.getRun(input),
  );

  ipcMain.handle(
    'verify:acceptance-run-history',
    (_event, pairId: string): Promise<AcceptanceRunHistoryItem[]> => acceptance.getHistory(pairId),
  );

  ipcMain.handle('verify:node-mapping-get', (_event, pairId: string): Promise<NodeMapping | null> =>
    acceptance.getMapping(pairId),
  );

  ipcMain.handle('verify:node-mapping-save', (_event, input: SaveNodeMappingInput): Promise<NodeMapping> =>
    acceptance.saveMapping(input),
  );

  // ---------- 人工标注（ground truth） ----------
  // 与上面的 mapping 通道**并行存在**、互不读写：mapping 影响匹配结果，
  // 标注只记录「答案」，引擎永远不读它。详见 types/groundTruth.ts 顶部。

  ipcMain.handle('verify:ground-truth-get', (_event, pairId: string): Promise<GroundTruth | null> =>
    acceptance.getGroundTruth(pairId),
  );

  ipcMain.handle('verify:ground-truth-save', (_event, input: SaveGroundTruthInput): Promise<GroundTruth> =>
    acceptance.saveGroundTruth(input),
  );

  ipcMain.handle(
    'verify:ground-truth-export',
    (_event, input: ExportGroundTruthInput): Promise<ExportGroundTruthResult> =>
      exportGroundTruth(input),
  );
}

/**
 * 配对 / 问题 / 快照的 handler 常常只拿到自己的 id，
 * 需要先反查所属需求才能走需求级事务。抽出来避免重复样板。
 */
async function mutateOwningRequirement(
  entityId: string,
  mutator: (requirement: RequirementMeta, queue: import('./store/workspace').FeishuDeletion[]) => void,
): Promise<void> {
  const all = await listRequirements();
  for (const requirement of all) {
    const owns =
      requirement.pairs.some((pair) => pair.id === entityId) ||
      requirement.issues.some((issue) => issue.id === entityId) ||
      requirement.designAssets.some((asset) => asset.id === entityId) ||
      requirement.appSnapshots.some((snapshot) => snapshot.id === entityId);
    if (owns) {
      await mutateRequirement(requirement.id, mutator);
      return;
    }
  }
}
