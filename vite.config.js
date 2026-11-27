import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);
const languagePath = require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
const languageAsset = 'ocr/eng.traineddata.gz';

export default defineConfig({
  base: './',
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
});
