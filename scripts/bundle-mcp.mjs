import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const vitePkgPath = require.resolve('vite/package.json');
const viteRequire = createRequire(vitePkgPath);
const esbuild = viteRequire('esbuild');

await esbuild.build({
  entryPoints: [path.resolve('src/mcp/server.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  outfile: path.resolve('dist-mcp/sticker-mcp.js')
});

console.log('Bundled dist-mcp/sticker-mcp.js');
