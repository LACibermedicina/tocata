import { build } from 'esbuild';
import fs from 'fs';
const r = await build({ entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: true, target: ['es2021'], write: false, legalComments: 'none', logLevel: 'warning', define: { 'import.meta.url': '"https://tocata.local/app.js"' } });
let js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const tpl = fs.readFileSync('template.html', 'utf8');
const out = tpl.replace('<script>/*APP*/</script>', () => '<script>' + js + '</script>');
const dest = process.argv[2] || '../public/index.html';
fs.writeFileSync(dest, out);
console.log(dest, (out.length / 1024 / 1024).toFixed(2), 'MB');
