import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { render } from 'ink-testing-library';
import { App } from '../src/app.jsx';
import { bodyOf, clean, searchChats, windowLines } from '../src/format.js';

const msg = (id, extra) => ({
  id: { _serialized: id, remote: 'ana@c.us' },
  type: 'chat',
  body: id,
  timestamp: 1_800_000_000,
  fromMe: false,
  ...extra,
});

function setup() {
  const calls = { sent: [], played: [], stopped: 0 };
  const history = [msg('hola'), msg('voz', { type: 'ptt', duration: '75' })];
  const chat = {
    id: { _serialized: 'ana@c.us', user: 'ana' },
    name: 'Ana',
    unreadCount: 2,
    timestamp: 1_800_000_000,
    fetchMessages: async () => [...history],
    sendSeen: async () => {},
  };
  const client = Object.assign(new EventEmitter(), {
    initialize: async () => {},
    getChats: async () => [chat],
    sendSeen: async () => {},
    sendMessage: async (id, text) => calls.sent.push([id, text]),
  });
  const player = {
    play: async (m, speed) => calls.played.push([m.id._serialized, speed]),
    stop: () => calls.stopped++,
  };
  const ui = render(<App client={client} player={player} onQuit={() => {}} onLogout={() => {}} />);
  const press = async (keys) => {
    ui.stdin.write(keys);
    await sleep(60);
  };
  return { ui, client, calls, press };
}

test('QR, lista de chats, audio, envío y mensajes entrantes', async () => {
  const { ui, client, calls, press } = setup();
  await sleep(30);
  client.emit('qr', 'codigo-de-prueba');
  await sleep(60);
  assert.match(ui.lastFrame(), /Dispositivos vinculados/);

  client.emit('ready');
  await sleep(60);
  assert.match(ui.lastFrame(), /●2 Ana/);

  await press('\r');
  assert.match(ui.lastFrame(), /nota de voz 1:15/);

  await press('\r'); // sin texto escrito: reproduce el último audio
  assert.deepEqual(calls.played, [['voz', 1]]);
  await press('\t');
  assert.deepEqual(calls.played.at(-1), ['voz', 1.5]);
  await press('\r');
  assert.equal(calls.stopped, 1);

  await press('buenas');
  await press('\x7f');
  await press('\r');
  assert.deepEqual(calls.sent, [['ana@c.us', 'buena']]);

  client.emit('message_create', msg('nuevo mensaje'));
  await sleep(60);
  assert.match(ui.lastFrame(), /nuevo mensaje/);
  ui.unmount();
});

test('f abre el buscador, que encuentra por número y abre el chat', async () => {
  const { ui, client, press } = setup();
  await sleep(30);
  client.emit('ready');
  await sleep(60);

  await press('f');
  assert.match(ui.lastFrame(), /Buscar chat por nombre o número/);
  await press('zzz');
  assert.match(ui.lastFrame(), /Sin resultados/);
  await press('\x15'); // Ctrl+U
  await press('\r');
  assert.match(ui.lastFrame(), /nota de voz/);

  await press('f'); // dentro del chat la f se escribe
  assert.match(ui.lastFrame(), /› f█/);
  await press('\x06'); // Ctrl+F
  assert.match(ui.lastFrame(), /Buscar chat/);
  await press('\x1b');
  assert.match(ui.lastFrame(), /› f█/);
  ui.unmount();
});

test('Ctrl+E abre los emojis, inserta el elegido y Backspace lo borra entero', async () => {
  const { ui, client, calls, press } = setup();
  await sleep(30);
  client.emit('ready');
  await sleep(60);
  await press('\r');

  await press('\x05'); // Ctrl+E
  assert.match(ui.lastFrame(), /Emojis/);
  await press('corazon');
  await press('\r');
  assert.match(ui.lastFrame(), /› 😍█/);

  await press('\x05');
  await press('\x1b[C'); // flecha derecha
  await press('\r');
  await press('\x05');
  await press('corazon rojo');
  await press('\r');
  await press('\x7f'); // ❤️ son dos code points
  await press('\r');
  assert.deepEqual(calls.sent, [['ana@c.us', '😍🤣']]);
  ui.unmount();
});

test('búsqueda por nombre sin acentos y por número', () => {
  const chats = [
    { id: 'a', name: 'José', phone: '5491112345678' },
    { id: 'b', name: 'Familia', isGroup: true, phone: '5491100000000' },
  ];
  const ids = (query) => searchChats(chats, query, (c) => c.phone).map((c) => c.id);
  assert.deepEqual(ids('jose'), ['a']);
  assert.deepEqual(ids('+54 9 11 1234'), ['a']);
  assert.deepEqual(ids('5678'), ['a']);
  assert.deepEqual(ids('nadie'), []);
});

test('los chats fijados van arriba aunque lleguen mensajes a otros', async () => {
  const { ui, client } = setup();
  const make = (id, name, extra) => ({ id: { _serialized: id }, name, unreadCount: 0, timestamp: 1, ...extra });
  client.getChats = async () => [
    make('ana@c.us', 'Ana', { timestamp: 500 }),
    make('beto@c.us', 'Beto', { pinned: true }),
  ];
  await sleep(30);
  client.emit('ready');
  await sleep(60);
  client.emit('message_create', msg('nuevo', { timestamp: 900 }));
  await sleep(60);
  const frame = ui.lastFrame();
  assert.ok(frame.indexOf('📌 Beto') >= 0 && frame.indexOf('📌 Beto') < frame.indexOf('Ana'));
  ui.unmount();
});

test('un mensaje en otro chat se avisa y se cuenta como sin leer', async () => {
  const { ui, client, press } = setup();
  const make = (id, name, extra) => ({ id: { _serialized: id }, name, unreadCount: 0, timestamp: 1, ...extra });
  client.getChats = async () => [make('ana@c.us', 'Ana'), make('beto@c.us', 'Beto'), make('ruido@c.us', 'Ruido', { isMuted: true })];
  await sleep(30);
  client.emit('ready');
  await sleep(60);

  const from = (chat, body) => msg(body, { id: { _serialized: body, remote: chat } });
  client.emit('message_create', from('ruido@c.us', 'silenciado'));
  await sleep(60);
  assert.doesNotMatch(ui.lastFrame(), /Mensaje nuevo/);
  client.emit('message_create', from('beto@c.us', 'holis'));
  await sleep(60);
  assert.match(ui.lastFrame(), /● Mensaje nuevo de Beto: holis/);
  assert.match(ui.lastFrame(), /1 sin leer/);
  assert.match(ui.lastFrame(), /●1 Beto/);
  ui.unmount();
});

test('una llamada avisa quién llama; una saliente no', async () => {
  const { ui, client } = setup();
  const make = (id, name) => ({ id: { _serialized: id }, name, unreadCount: 0, timestamp: 1 });
  client.getChats = async () => [make('ana@c.us', 'Ana')];
  await sleep(30);
  client.emit('ready');
  await sleep(60);

  client.emit('call', { from: 'ana@c.us', fromMe: true });
  await sleep(60);
  assert.doesNotMatch(ui.lastFrame(), /llamando/);

  client.emit('call', { from: 'ana@c.us', fromMe: false, isVideo: true });
  await sleep(60);
  assert.match(ui.lastFrame(), /● Che, te están llamando por video: Ana/);

  client.emit('call', { from: '5491112345678@c.us', fromMe: false });
  await sleep(60);
  assert.match(ui.lastFrame(), /● Che, te están llamando: \+5491112345678/);
  ui.unmount();
});

test('d dos veces elimina el chat elegido; moverse cancela la confirmación', async () => {
  const { ui, client, press } = setup();
  const deleted = [];
  const make = (id, name) => ({
    id: { _serialized: id },
    name,
    unreadCount: 0,
    timestamp: 1,
    delete: async () => {
      deleted.push(id);
      return true;
    },
    fetchMessages: async () => [],
    sendSeen: async () => {},
  });
  client.getChats = async () => [make('ana@c.us', 'Ana'), make('beto@c.us', 'Beto')];
  await sleep(30);
  client.emit('ready');
  await sleep(60);

  await press('d');
  assert.match(ui.lastFrame(), /eliminar «Ana»/);
  assert.deepEqual(deleted, []);
  await press('j');
  await press('d');
  assert.match(ui.lastFrame(), /eliminar «Beto»/);
  assert.deepEqual(deleted, []);
  await press('d');
  await sleep(30);
  assert.deepEqual(deleted, ['beto@c.us']);
  assert.match(ui.lastFrame(), /Eliminé «Beto»/);
  assert.doesNotMatch(ui.lastFrame(), /│ Beto/);
  assert.match(ui.lastFrame(), /Ana/);

  await press('\r');
  await press('d');
  assert.match(ui.lastFrame(), /› d█/);
  assert.deepEqual(deleted, ['beto@c.us']);
  ui.unmount();
});

test('si WhatsApp no borra el chat, sigue en la lista', async () => {
  const { ui, client, press } = setup();
  client.getChats = async () => [
    {
      id: { _serialized: 'ana@c.us' },
      name: 'Ana',
      unreadCount: 0,
      timestamp: 1,
      delete: async () => false,
    },
  ];
  await sleep(30);
  client.emit('ready');
  await sleep(60);
  await press('d');
  await press('d');
  await sleep(30);
  assert.match(ui.lastFrame(), /No pude eliminar el chat/);
  assert.match(ui.lastFrame(), /Ana/);
  ui.unmount();
});

test('j y k mueven la lista, y dentro del chat se escriben', async () => {
  const { ui, client, press } = setup();
  const make = (id, name) => ({ id: { _serialized: id }, name, unreadCount: 0, timestamp: 1, fetchMessages: async () => [], sendSeen: async () => {} });
  client.getChats = async () => [make('ana@c.us', 'Ana'), make('beto@c.us', 'Beto')];
  await sleep(30);
  client.emit('ready');
  await sleep(60);
  await press('j');
  await press('j'); // en el último se queda
  await press('k');
  await press('j');
  await press('\r');
  await press('jk');
  assert.match(ui.lastFrame(), /│ Beto/);
  assert.match(ui.lastFrame(), /› jk█/);
  ui.unmount();
});

test('el texto ajeno no puede meter secuencias de escape', () => {
  assert.equal(clean('a\x1b[2Jb\x07c'), 'a[2Jbc');
  assert.equal(bodyOf(msg('x', { type: 'sticker', body: 'base64…' })), '[sticker]');
});

test('el scroll mantiene visible el mensaje elegido', () => {
  const lines = Array.from({ length: 30 }, (_, i) => ({ key: `m${i}` }));
  for (const key of ['m0', 'm15', 'm29']) {
    const shown = windowLines(lines, 10, key);
    assert.equal(shown.length, 10);
    assert.ok(shown.some((l) => l.key === key));
  }
});
