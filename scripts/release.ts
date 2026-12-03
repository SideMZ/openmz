import { execFileSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { versionBump, versionBumpInfo } from 'bumpp';
import type { VersionBumpRelease } from 'bumpp';

const files = [
  'packages/core/package.json',
  'packages/plugin/package.json',
  'packages/cli/package.json',
  ...globSync('plugins/*/package.json').sort(),
];

function readGit(args: Array<string>) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

if (readGit(['status', '--porcelain'])) {
  throw new Error('Commit or stash your changes before releasing.');
}

const { state } = await versionBumpInfo({ files });
const { currentVersion, newVersion } = state;
if (newVersion === currentVersion) {
  console.log(`Version ${currentVersion} is unchanged.`);
  process.exit(0);
}

const tag = `v${newVersion}`;
const ref = `refs/tags/${tag}`;
if (readGit(['tag', '--list', tag]) || readGit(['ls-remote', '--refs', '--tags', 'origin', ref])) {
  throw new Error(`A release tag already exists for ${newVersion}.`);
}

await versionBump({
  files,
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bumpp computed this version above.
  release: newVersion as VersionBumpRelease,
  commit: 'chore(release): release v{version}',
  confirm: true,
  tag: false,
  push: false,
});

execFileSync('git', ['tag', '-a', tag, '-m', `Release ${tag}`], { stdio: 'inherit' });
execFileSync('git', ['push', '--no-follow-tags', 'origin', ref], { stdio: 'inherit' });
