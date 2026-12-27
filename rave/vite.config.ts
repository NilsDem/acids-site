// Bundles src/ into dist/: rave.js, the inference worker and the anira engine. scripts/build.mjs
// adds the page around it. Workers must stay one file each: the engine loads them itself.
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  worker: { format: 'es', rolldownOptions: { output: { codeSplitting: false } } },
  build: {
    target: 'esnext',
    assetsInlineLimit: 0,
    rolldownOptions: { input: 'src/main.ts', output: { entryFileNames: 'rave.js' } },
  },
})
