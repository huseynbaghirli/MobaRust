import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const xtask = (task) => ['cargo', ['run', '--locked', '--manifest-path', `${root}/xtask/Cargo.toml`, '--', task], root];
// Personal test builds only: stage-helpers removes the experimental RDP helper,
// so it has to be staged again afterwards.
const includeRdp = process.env.MOBARUST_INCLUDE_RDP === '1';
for (const [command, args, cwd] of [
  ['pnpm', ['build'], `${root}/apps/desktop`],
  xtask('stage-helpers'),
  ...(includeRdp ? [xtask('stage-rdp-helper')] : []),
]) {
  const result = spawnSync(command, args, {
    cwd, stdio: 'inherit', shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
