// 把 src/engine/*.js 内联回 index.html，生成单文件版（APK 打包用）
// 用法: node scripts/build-single.mjs [输出路径，默认 dist/index.html]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const out = process.argv[2] || 'dist/index.html';
let html = readFileSync('index.html', 'utf8');
for (const name of ['cards', 'pots', 'ai-params', 'ai']) {
  const tag = `<script src="src/engine/${name}.js"></script>`;
  if (!html.includes(tag)) throw new Error(`index.html 里找不到 ${tag}`);
  const code = readFileSync(`src/engine/${name}.js`, 'utf8');
  html = html.replace(tag, `<script>\n${code}\n</script>`);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`已生成单文件版: ${out} (${html.length} bytes)`);
