import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  main: { define: { __COLLAPSE_PUBLIC_RELAY__: JSON.stringify(process.env.COLLAPSE_PUBLIC_RELAY ?? '') }, build: { rollupOptions: { input: 'src/main/index.ts' } } },
  preload: {
    build: { rollupOptions: { input: 'src/preload/index.ts', output: { format: 'cjs', entryFileNames: 'index.cjs' } } },
  },
  renderer: { root: 'src/renderer', plugins: [vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'webview' } } })], build: { rollupOptions: { input: 'src/renderer/index.html' } } },
})
