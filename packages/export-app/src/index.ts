import { decodePlayerIcon, preparePlayerAssets, type AppMovie } from './player';
import cargo from '../template/Cargo.toml?raw';
import lock from '../template/Cargo.lock?raw';
import build from '../template/build.rs?raw';
import main from '../template/main.rs?raw';
import instructions from '../template/BUILD.txt?raw';
import ico from '../../../apps/editor/src-tauri/icons/icon.ico?inline';

const version = '1.0.0';

export async function prepareWindowsProjectApp(movie: AppMovie) {
  const { title, filename, identifier, index, script, policy } = await preparePlayerAssets(movie);
  const { width, height } = movie.build.movie, fit = Math.min(1, 1600 / width, 900 / height);
  const productName = title.replace(/[\\/:*?"<>|]/g, ' ').replace(/ +/g, ' ').trim() ||
    'Splash movie';
  const config = {
    productName,
    version,
    identifier: 'com.splashanimator.project-' + identifier,
    build: { frontendDist: ['index.html', 'player.js'] },
    app: {
      withGlobalTauri: false,
      security: { capabilities: [], csp: policy },
      windows: [{ title, width: Math.max(320, Math.round(width * fit)), height: Math.max(240, Math.round(height * fit)) }],
    },
    bundle: { active: false, icon: ['icon.ico', 'icon.png'] },
  };
  const files = new Map<string, Blob>();
  for (const [name, contents] of Object.entries({
    'BUILD.txt': instructions, 'Cargo.toml': cargo, 'Cargo.lock': lock,
    'build.rs': build, 'main.rs': main,
    'tauri.conf.json': JSON.stringify(config, null, 2) + '\n',
    'index.html': index, 'player.js': script,
  })) files.set(name, new Blob([contents]));
  files.set('icon.ico', decodePlayerIcon(ico));
  files.set('icon.png', decodePlayerIcon());
  return { filename: filename + '-windows-app.zip', files };
}
