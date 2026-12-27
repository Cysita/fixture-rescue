import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

const previewPath = 'docs/workbench.png'
const previewFile = new URL(previewPath, import.meta.url)
const notices = ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map(fileName => ({
  fileName, source: readFileSync(new URL(fileName, import.meta.url), 'utf8'),
}))

export default defineConfig(({ mode, command }) => ({
  base: './',
  esbuild: command === 'build' ? { drop: ['debugger'], pure: ['console.log', 'console.debug'] } : {},
  define: {
    'window.READ_EXCEL_FILE_CHECKPOINTS': 'false',
    'global.READ_EXCEL_FILE_CHECKPOINTS': 'false',
  },
  plugins: [
    react(),
    mode !== 'offline' && existsSync(previewFile) && {
      name: 'fixture-rescue-preview',
      apply: 'build',
      buildStart() {
        // Ship only the approved, static screenshot. Never render an
        // organizer's schedule or copy the rest of the docs directory.
        this.emitFile({ type: 'asset', fileName: previewPath, source: readFileSync(previewFile) })
      },
      transformIndexHtml() {
        return [
          { tag: 'meta', attrs: { property: 'og:image', content: 'https://cysita.github.io/fixture-rescue/' + previewPath } },
          { tag: 'meta', attrs: { property: 'og:image:type', content: 'image/png' } },
          { tag: 'meta', attrs: { property: 'og:image:alt', content: '赛程应变台的场地时间表、封场时段与改排面板' } },
        ]
      },
    },
    {
      name: 'fixture-rescue-distribution',
      apply: 'build',
      buildStart() {
        if (mode !== 'offline') {
          for (const notice of notices) this.emitFile({ type: 'asset', ...notice })
        }
      },
      transformIndexHtml(html) {
        // The portable edition needs inline scripts, the web edition only
        // static scripts from the site. Neither edition needs network APIs.
        const policy = [
          "default-src 'none'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
          mode === 'offline' ? "script-src 'unsafe-inline'" : "script-src 'self'",
          "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", 'worker-src blob: data:',
        ].join('; ')
        const credits = notices.map(n => n.source).join('\n\n').replaceAll('-->', '-- >')
        // Keep policy tokens literal: the single-file plugin checks them
        // before HTML entity decoding, unlike the browser.
        const meta = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">'
        return html.replace('<head>', '<head>\n    ' + meta) + '\n<!--\n' + credits + '\n-->\n'
      },
    },
    mode === 'offline' && viteSingleFile({ outputFileName: 'Fixture-Rescue.html' }),
  ],
  // The XLSX reader is lazy-loaded inside a blob worker, which cannot resolve
  // relative URLs to sibling chunks (especially when opened via file://).
  worker: { rollupOptions: { output: { inlineDynamicImports: true } } },
  build: {
    target: 'es2022',
    modulePreload: { polyfill: false },
    outDir: mode === 'offline' ? 'offline' : 'dist',
    // Pages can cache React across releases. The portable edition embeds it.
    rollupOptions: mode === 'offline' ? {} : {
      output: { manualChunks: { react: ['react', 'react-dom/client'] } },
    },
  },
}))
