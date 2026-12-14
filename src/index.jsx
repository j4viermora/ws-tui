import { render } from 'ink';
import { App } from './app.jsx';
import { createPlayer } from './audio.js';
import { createClient } from './whatsapp.js';

if (!process.stdin.isTTY) {
  console.error('ws-tui necesita una terminal interactiva.');
  process.exit(1);
}

const client = createClient();
const player = createPlayer();
let closing = false;
let ui;

async function shutdown({ logout = false, code = 0 } = {}) {
  if (closing) return;
  closing = true;
  player.dispose();
  ui?.unmount();
  if (process.stdout.isTTY) process.stdout.write('\x1b]0;\x07'); // limpia el título
  if (logout) console.log('Desvinculando el dispositivo…');
  const timeout = new Promise((resolve) => setTimeout(resolve, 8000));
  try {
    await Promise.race([logout ? client.logout() : client.destroy(), timeout]);
  } catch (error) {
    console.error(error.message);
    code = 1;
  }
  process.exit(code);
}

// Al cerrar la ventana la terminal desaparece: ignoramos errores de escritura
// y cerramos Chrome prolijamente para no corromper la sesión.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shutdown());
process.on('unhandledRejection', () => {}); // whatsapp-web.js rechaza promesas sueltas al recargar la página

ui = render(
  <App client={client} player={player} onQuit={() => shutdown()} onLogout={() => shutdown({ logout: true })} />,
  { exitOnCtrlC: false, alternateScreen: true },
);
