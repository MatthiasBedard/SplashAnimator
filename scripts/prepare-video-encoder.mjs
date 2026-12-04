import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./prepare-video-encoder.py', import.meta.url));
const windows = process.platform === 'win32';
let result = spawnSync(windows ? 'py' : 'python3', windows ? ['-3', script] : [script], { stdio: 'inherit' });
if (result.error?.code === 'ENOENT')
  result = spawnSync('python', [script], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
