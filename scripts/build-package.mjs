#!/usr/bin/env node
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 由源 manifest 生成打包变体。
 *
 * - stable：移除 `enabledApiProposals` 与 `scm/inputBox` 菜单 —— 该菜单点属于 Proposed API，
 *   带 proposed 声明的扩展无法上架 Marketplace。
 * - proposed：保留全部，供本地 / VS Code Insiders 使用（`--enable-proposed-api=<ID>`）。
 *
 * 用法：node scripts/build-package.mjs <stable|proposed>
 */
/**
 * @param {object} sourceManifest 源 manifest
 * @param {'stable' | 'proposed'} variant 目标变体
 * @returns {object} 变体后的 manifest
 */
export function buildVariant(sourceManifest, variant) {
  if (variant !== 'stable' && variant !== 'proposed') {
    throw new Error(`未知变体：${variant}（只能是 stable 或 proposed）`);
  }

  const manifest = structuredClone(sourceManifest);

  if (variant === 'stable') {
    delete manifest.enabledApiProposals;
    if (manifest.contributes?.menus) {
      // 整个键删掉：stable 变体里不允许出现任何 proposed 菜单点
      delete manifest.contributes.menus['scm/inputBox'];
    }
  }

  return manifest;
}

function main() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');

  const args = process.argv.slice(2);
  let variant = 'stable';
  let outDir = resolve(repoRoot, 'dist-package');
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out-dir') {
      const value = args[i + 1];
      if (!value) {
        throw new Error('--out-dir 需要一个目录参数');
      }
      outDir = resolve(value);
      i += 1;
    } else {
      variant = args[i];
    }
  }

  const source = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  const manifest = buildVariant(source, variant);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  for (const file of ['README.md', 'LICENSE', 'CHANGELOG.md']) {
    const from = resolve(repoRoot, file);
    if (existsSync(from)) {
      copyFileSync(from, resolve(outDir, file));
    }
  }

  // vsce 在 dist-package 目录里运行，那里也需要一份 .vscodeignore 才不会报警
  writeFileSync(
    resolve(outDir, '.vscodeignore'),
    ['.vscodeignore', '**/*.ts', ''].join('\n'),
  );

  // 打包产物里的 main 指向 ./dist/extension.js，把构建产物一并带过去
  const distDir = resolve(repoRoot, 'dist');
  if (existsSync(distDir)) {
    mkdirSync(resolve(outDir, 'dist'), { recursive: true });
    for (const file of ['extension.js', 'extension.js.map']) {
      const from = resolve(distDir, file);
      if (existsSync(from)) {
        copyFileSync(from, resolve(outDir, 'dist', file));
      }
    }
  }

  // 图标（manifest 的 icon 指向它，缺了 marketplace 页面就没图）
  const mediaDir = resolve(repoRoot, 'media');
  if (existsSync(mediaDir)) {
    mkdirSync(resolve(outDir, 'media'), { recursive: true });
    for (const file of readdirSync(mediaDir)) {
      const from = resolve(mediaDir, file);
      if (statSync(from).isFile()) {
        copyFileSync(from, resolve(outDir, 'media', file));
      }
    }
  }

  console.log(`已生成 ${variant} 变体：${resolve(outDir, 'package.json')}`);
}

const isDirectRun =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main();
}
