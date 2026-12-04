import esbuild from 'esbuild'
import process from 'process'
import builtins from 'builtin-modules'

const prod = process.argv[2] === 'production'

const context = await esbuild.context({
  banner: { js: '/* Shipyard for Obsidian. Built from https://github.com/Jishnu-Prasad888/Shipyard */' },
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: [
    'obsidian',
    'electron',
    '@codemirror/autocomplete',
    '@codemirror/collab',
    '@codemirror/commands',
    '@codemirror/language',
    '@codemirror/lint',
    '@codemirror/search',
    '@codemirror/state',
    '@codemirror/view',
    '@lezer/common',
    '@lezer/highlight',
    '@lezer/lr',
    ...builtins
  ],
  format: 'cjs',
  target: 'es2021',
  logLevel: 'info',
  sourcemap: prod ? false : 'inline',
  treeShaking: true,
  outfile: 'main.js',
  minify: prod
})

// The permission-levels skill ships a stand-alone script built from the same code.
const skill = {
  entryPoints: ['src/permissions/cli.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  banner: { js: '#!/usr/bin/env node\n// Built from https://github.com/Jishnu-Prasad888/Shipyard (src/permissions). Do not edit; run npm run build.' },
  outfile: 'skills/permission-levels/scripts/permission_rings.mjs',
  logLevel: 'info'
}

if (prod) {
  await esbuild.build(skill)
  await context.rebuild()
  process.exit(0)
} else {
  await context.watch()
}
