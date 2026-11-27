import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildVariant } from '../../scripts/build-package.mjs';

type Variant = 'stable' | 'proposed';

interface SourceManifest {
  enabledApiProposals?: string[];
  contributes: {
    menus: Record<string, Array<{ command: string; when?: string }>>;
    commands: Array<{ command: string }>;
  };
}

const source = JSON.parse(
  readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'),
) as SourceManifest;

function menusOf(manifest: SourceManifest): Record<string, unknown> {
  return manifest.contributes.menus as unknown as Record<string, unknown>;
}

describe('buildVariant', () => {
  it('stable 变体移除 enabledApiProposals', () => {
    const result = buildVariant(source, 'stable') as SourceManifest;
    expect(result.enabledApiProposals).toBeUndefined();
  });

  it('stable 变体移除 scm/inputBox 菜单', () => {
    const result = buildVariant(source, 'stable') as SourceManifest;
    expect(menusOf(result)['scm/inputBox']).toBeUndefined();
  });

  it('stable 变体保留 scm/title 与 scm/repository 菜单', () => {
    const result = buildVariant(source, 'stable') as SourceManifest;
    const menus = menusOf(result);
    expect(menus['scm/title']).toEqual(source.contributes.menus['scm/title']);
    expect(menus['scm/repository']).toEqual(source.contributes.menus['scm/repository']);
  });

  it('proposed 变体与源 manifest 完全一致', () => {
    const result = buildVariant(source, 'proposed') as SourceManifest;
    expect(result).toEqual(source);
  });

  it('不修改传入的源对象', () => {
    const before = JSON.stringify(source);
    buildVariant(source, 'stable');
    buildVariant(source, 'proposed');
    expect(JSON.stringify(source)).toBe(before);
  });

  it('未知变体名报错', () => {
    expect(() => buildVariant(source, 'unknown' as Variant)).toThrow();
  });
});
