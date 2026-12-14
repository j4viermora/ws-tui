import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pkg from 'whatsapp-web.js';

const { Client, LocalAuth } = pkg;

export const DATA_DIR = process.env.WS_TUI_HOME || path.join(os.homedir(), '.ws-tui');

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// Copia que baja install.sh cuando no hay un Chrome instalado.
const OWN_CHROME = path.join(DATA_DIR, 'chrome/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');

export function createClient() {
  // La carpeta contiene la sesión de WhatsApp: solo tu usuario puede leerla.
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const executablePath = process.env.CHROME_PATH || [MAC_CHROME, OWN_CHROME].find((file) => existsSync(file));

  return new Client({
    authTimeoutMs: 90_000, // el primer arranque puede tardar bastante
    authStrategy: new LocalAuth({ dataPath: path.join(DATA_DIR, 'session') }),
    webVersionCache: { type: 'local', path: path.join(DATA_DIR, 'cache') },
    puppeteer: {
      headless: true,
      executablePath,
      // El cierre lo manejamos nosotros para que Chrome llegue a guardar la sesión.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    },
  });
}
