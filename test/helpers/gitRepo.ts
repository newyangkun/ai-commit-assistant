import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** 创建一个临时 git 仓库：初始化、写入文件、全部提交 */
export async function createTempRepo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'gch-repo-'));

  await exec('git', ['init', '-q', dir]);
  await exec('git', ['-C', dir, 'config', 'user.email', 'test@example.com']);
  await exec('git', ['-C', dir, 'config', 'user.name', 'Test']);

  for (const [path, content] of Object.entries(files)) {
    await writeFileInRepo(dir, path, content);
  }

  await exec('git', ['-C', dir, 'add', '-A']);
  await exec('git', ['-C', dir, 'commit', '-q', '-m', 'init']);

  return dir;
}

/** 写入文件（必要时创建父目录），不暂存 */
export async function writeFileInRepo(
  repo: string,
  path: string,
  content: string,
): Promise<void> {
  const full = join(repo, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, 'utf8');
}

/** 写入（可选）并暂存一个文件 */
export async function stageFile(repo: string, path: string, content?: string): Promise<void> {
  if (content !== undefined) {
    await writeFileInRepo(repo, path, content);
  }
  await exec('git', ['-C', repo, 'add', '--', path]);
}
