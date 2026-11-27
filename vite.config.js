import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);
const languagePath = require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
const { version } = require('./package.json');
const languageAsset = 'ocr/eng.traineddata.gz';

function gitRevision() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return process.env.GITHUB_SHA || '';
  }
}

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_REVISION__: JSON.stringify(command === 'build' ? gitRevision() : ''),
    __BUILT_AT__: JSON.stringify(command === 'build' ? new Date().toISOString() : ''),
  },
  plugins: [{
    name: 'local-ocr-language',
    configureServer(server) {
      server.middlewares.use(`/${languageAsset}`, (_request, response) => {
        response.setHeader('Content-Type', 'application/gzip');
        response.end(readFileSync(languagePath));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: languageAsset, source: readFileSync(languagePath) });
    },
  }],
}));
