import { BrowserWindow, ipcMain } from 'electron';
import type { DesignBridge } from '../bridge/designBridge';
import { developmentService } from './baseline';

/** 门禁在 service 中执行，renderer 不能直接写状态或基线。 */
export function registerDesign2CodeIpc(bridge: DesignBridge): void {
  developmentService.onState = state => BrowserWindow.getAllWindows().forEach(win => win.webContents.send('design2code:state', state));
  ipcMain.handle('design2code:get-flow', () => developmentService.getFlowState());
  ipcMain.handle('design2code:process', (_event, input) => developmentService.processDesign(input));
  ipcMain.handle('design2code:correct', (_event, input) => developmentService.applyCorrection(input));
  ipcMain.handle('design2code:freeze', (_event, input) => developmentService.freezeBaseline(input));
  ipcMain.handle('design2code:revise', (_event, input) => developmentService.reviseBaseline(input));
  ipcMain.handle('design2code:advance', (_event, input) => developmentService.advanceFlow(input));
  ipcMain.handle('design2code:target', (_event, target: 'develop' | 'verify') => {
    if (target !== 'develop' && target !== 'verify') throw new Error('导入目标无效');
    bridge.setImportTarget(target);
  });
}
