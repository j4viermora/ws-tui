# ws-tui

WhatsApp en la terminal: chats de texto y audios. Usa [whatsapp-web.js](https://wwebjs.dev).

## Instalación

Solo necesitás una Mac con [Node](https://nodejs.org) 22 o más nuevo. Copiá y pegá esto en la terminal:

```sh
git clone https://github.com/j4viermora/ws-tui.git ~/ws-tui && ~/ws-tui/install.sh
```

Después, desde cualquier carpeta:

```sh
ws-tui
```

El instalador baja todo lo demás (incluido Chrome si no lo tenés) y deja el comando en `~/.local/bin`.

- **Actualizar:** `cd ~/ws-tui && git pull && ./install.sh`
- **Desinstalar:** `rm -rf ~/.local/bin/ws-tui ~/ws-tui` (y `~/.ws-tui` para borrar también la sesión)

## Uso

La primera vez aparece un QR: en el teléfono, WhatsApp › Dispositivos vinculados › Vincular dispositivo.
El QR necesita una ventana de unas 63×35; si no entra, maximizala o achicá la letra con `Cmd -`.

## Parche de whatsapp-web.js

`patches/` arregla el login en la versión 1.34.8, que se colgaba antes del QR o generaba uno que no vinculaba
([#201990](https://github.com/wwebjs/whatsapp-web.js/pull/201990),
[#202000](https://github.com/wwebjs/whatsapp-web.js/issues/202000)). Se aplica solo al hacer `npm install`.
Cuando salga una versión con ambos arreglos, actualizá la dependencia y borrá el parche.

## Teclas

| Dónde | Tecla | Acción |
| --- | --- | --- |
| Lista | `↑` `↓` o `k` `j`, `Enter` | Elegir y abrir un chat |
| Lista | `f` (o `/`) | Buscar chat por nombre o número |
| Chat | `Ctrl+F` | Buscar chat por nombre o número |
| Lista | `d` dos veces | Eliminar el chat elegido (en tus dispositivos) |
| Lista | `r` | Recargar chats |
| Lista | `L` dos veces | Desvincular (borra la sesión) |
| Lista | `q` | Salir |
| Chat | escribir + `Enter` | Enviar |
| Chat | `Ctrl+E` | Elegir un emoji |
| Chat | `↑` `↓` | Elegir un mensaje; arriba de todo carga más viejos |
| Chat | `Enter` (sin texto) | Escuchar o cortar el audio elegido (sin elegir: el último) |
| Chat | `Esc` | Soltar la selección / volver a la lista |
| Cualquiera | `Tab` | Velocidad 1x / 1.5x / 2x (el audio en curso vuelve a empezar) |
| Cualquiera | `Ctrl+S` | Cortar el audio |
| Cualquiera | `Ctrl+C` | Salir |

## Sesión

Se guarda en `~/.ws-tui`, así que sigue iniciada aunque cierres la terminal.
Esa carpeta da acceso a tu cuenta: no la compartas ni la subas a ningún lado.

Mientras ws-tui está cerrado no hay notificaciones; los mensajes se sincronizan al abrirlo.

## Aviso

whatsapp-web.js no es oficial y WhatsApp no permite clientes de terceros. Para uso
personal normal el riesgo suele ser bajo, pero existe la posibilidad de que bloqueen la cuenta.
