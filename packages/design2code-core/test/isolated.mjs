import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
assert.equal(/^import\s+(?!type\b)/m.test(source), false, '核心不得导入运行时平台或第三方依赖');
console.log('PASS: design2code-core 无运行时依赖');
