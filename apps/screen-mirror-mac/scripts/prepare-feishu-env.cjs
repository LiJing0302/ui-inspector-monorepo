// Package only the two Feishu values; never print their contents.
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('dotenv');
const root = path.resolve(__dirname, '..');
const source = path.join(root, '.env');
const target = path.join(root, 'resources', 'feishu.env');
try {
  const values = parse(fs.readFileSync(source));
  const keys = ['FEISHU_APP_ID', 'FEISHU_APP_SECRET'];
  if (keys.some(key => !values[key]?.trim())) throw new Error('飞书 App ID 或 App Secret 为空');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, keys.map(key => `${key}=${JSON.stringify(values[key])}`).join('\n') + '\n', { mode: 0o600 });
  fs.chmodSync(target, 0o600);
  console.log('已准备打包飞书应用配置');
} catch (error) {
  // Never leave credentials from an earlier packaging run behind.
  fs.rmSync(target, { force: true });
  console.error(`无法准备飞书应用配置：${error.code === 'ENOENT' ? '缺少 Mac 应用目录下的 .env 文件' : error.message}`);
  process.exitCode = 1;
}
