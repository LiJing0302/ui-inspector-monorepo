import type { FeishuClient, FeishuTarget } from './client';

export const FEISHU_ISSUE_FIELDS = [
      { name: '问题 ID', type: 1, aliases: ['问题 ID', '问题ID', 'issue id'] },
      { name: '问题描述', type: 1, aliases: ['问题描述', '描述', '问题'] },
      { name: '问题图片', type: 17, aliases: ['问题图片', '截图', '图片', '附件'] },
      { name: '问题等级', type: 1, aliases: ['问题等级', '等级', '优先级'] },
      { name: '问题状态', type: 1, aliases: ['问题状态', '状态'] },
      { name: '应用名称', type: 1, aliases: ['应用名称'] },
      { name: '系统平台', type: 1, aliases: ['系统平台'] },
      { name: '应用形态', type: 1, aliases: ['应用形态', '应用载体'] },
      { name: '创建时间', type: 5, aliases: ['创建时间', '日期'] },
    ];

export async function ensureFeishuFields(client: FeishuClient, target: FeishuTarget) {
    const fields = await client.listFields(target);
    for (const spec of FEISHU_ISSUE_FIELDS) {
      if (fields.some(field => field.type === spec.type && spec.aliases.some(alias => alias.toLowerCase() === field.name.toLowerCase()))) continue;
      if (fields.some(field => field.name.toLowerCase() === spec.name.toLowerCase())) {
        throw new Error(`飞书字段“${spec.name}”已存在但类型不匹配，请在飞书中修改字段名称或类型后重试`);
      }
      try { await client.createField(target, spec.name, spec.type); }
      catch (error) { throw new Error(`创建飞书字段“${spec.name}”失败：${error instanceof Error ? error.message : String(error)}。请检查表格编辑权限后重试`); }
      // 重新读取以使用飞书返回的实际字段，部分成功后重试也不会重复创建。
      fields.splice(0, fields.length, ...await client.listFields(target));
      if (!fields.some(field => field.name === spec.name && field.type === spec.type)) throw new Error(`飞书未返回新建字段“${spec.name}”，请稍后重试`);
    }
    return fields;
}
