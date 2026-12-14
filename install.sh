#!/usr/bin/env bash
# Instala las dependencias y deja el comando `ws-tui` disponible en la terminal.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd -P)"
BIN="${WS_TUI_BIN:-$HOME/.local/bin}"

fail() { echo "✗ $*" >&2; exit 1; }

NODE="$(command -v node)" || fail "Falta Node 22 o más nuevo: brew install node"
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' ||
  fail "Node $("$NODE" -v) es muy viejo; hace falta 22 o más nuevo."
[ "$(uname)" = Darwin ] || fail "Por ahora solo funciona en macOS."

echo "→ Instalando dependencias…"
(cd "$DIR" && PUPPETEER_SKIP_DOWNLOAD=1 npm ci --no-audit --no-fund)

DATA="${WS_TUI_HOME:-$HOME/.ws-tui}"
SYSTEM_CHROME="${WS_TUI_SYSTEM_CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
OWN_CHROME="$DATA/chrome/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"

if [ -z "${CHROME_PATH:-}" ] && [ ! -x "$SYSTEM_CHROME" ] && [ ! -x "$OWN_CHROME" ]; then
  echo "→ No encontré Google Chrome: descargo una copia para ws-tui (unos 150 MB)…"
  VERSION="$(cd "$DIR" && "$NODE" -p "require('puppeteer-core/lib/cjs/puppeteer/revisions.js').PUPPETEER_REVISIONS.chrome")"
  ARCH=x64
  [ "$(uname -m)" = arm64 ] && ARCH=arm64
  TMP="$(mktemp -d)"
  curl -fL --progress-bar -o "$TMP/chrome.zip" \
    "https://storage.googleapis.com/chrome-for-testing-public/$VERSION/mac-$ARCH/chrome-mac-$ARCH.zip"
  # ditto (de macOS) conserva los enlaces internos que la app necesita.
  ditto -x -k "$TMP/chrome.zip" "$TMP"
  (umask 077 && mkdir -p "$DATA")
  rm -rf "$DATA/chrome"
  mv "$TMP/chrome-mac-$ARCH" "$DATA/chrome"
  rm -rf "$TMP"
fi

# Se guarda la ruta de Node usada acá: otro proyecto puede activar una versión vieja.
mkdir -p "$BIN"
{
  echo '#!/usr/bin/env bash'
  printf 'DIR=%q\nNODE=%q\n' "$DIR" "$NODE"
  cat <<'LAUNCHER'
[ -x "$NODE" ] || NODE=node
exec "$NODE" "$DIR/node_modules/tsx/dist/cli.mjs" --tsconfig "$DIR/tsconfig.json" "$DIR/src/index.jsx" "$@"
LAUNCHER
} >"$BIN/ws-tui"
chmod +x "$BIN/ws-tui"

echo "✓ Listo: $BIN/ws-tui"
case ":$PATH:" in
  *":$BIN:"*) echo "  Escribí ws-tui para abrirlo." ;;
  *)
    printf '\nexport PATH="%s:$PATH"\n' "$BIN" >>"$HOME/.zshrc"
    echo "  Agregué $BIN al PATH en ~/.zshrc. Abrí otra terminal y escribí ws-tui."
    ;;
esac
