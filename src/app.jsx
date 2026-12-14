import { useEffect, useRef, useState } from 'react';
import { Box, Text, useInput, useStdout } from 'ink';
import qrcode from 'qrcode-terminal';
import { searchEmojis } from './emojis.js';
import { bodyOf, chatIdOf, clock, dropLast, messageLines, msgKey, isAudio, oneLine, searchChats, windowLines } from './format.js';

const PAGE = 50;
const SPEEDS = [1, 1.5, 2];
const EMOJI_COLUMNS = 8;

const toItem = (chat) => ({
  id: chat.id._serialized,
  name: oneLine(chat.name || chat.id.user),
  isGroup: chat.isGroup,
  unread: chat.unreadCount,
  pinned: chat.pinned,
  muted: chat.isMuted,
  timestamp: chat.timestamp ?? 0,
  preview: chat.lastMessage ? oneLine(bodyOf(chat.lastMessage)) : '',
  chat,
});

// Los chats "@lid" usan un identificador interno: su teléfono hay que pedirlo aparte.
const phoneFromId = (id) => (id.endsWith('@c.us') ? id.split('@')[0] : undefined);

// Primero los fijados; dentro de cada grupo, el mensaje más nuevo arriba.
const byRecent = (a, b) => Boolean(b.pinned) - Boolean(a.pinned) || b.timestamp - a.timestamp;

function useSize() {
  const { stdout } = useStdout();
  const read = () => ({ columns: stdout.columns || 80, rows: stdout.rows || 24 });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const onResize = () => setSize(read());
    stdout.on('resize', onResize);
    return () => stdout.off('resize', onResize);
  }, [stdout]);
  return size;
}

// Un QR cortado no se puede escanear: si no entra, se avisa en vez de dibujarlo.
function QrScreen({ code, columns, rows }) {
  const lines = code.replace(/\n+$/, '').split('\n');
  const width = Math.max(...lines.map((line) => line.length));
  const needed = lines.length + 3; // título, ayuda y la línea libre del cursor
  if (columns < width || rows < needed) {
    return (
      <>
        <Text color="yellow">
          El QR no entra: hace falta una ventana de {width}×{needed} y esta es de {columns}×{rows}.
        </Text>
        <Text>Maximizá la ventana o achicá la letra con Cmd y «-». El QR aparece solo.</Text>
      </>
    );
  }
  return (
    <>
      <Text bold wrap="truncate">WhatsApp › Dispositivos vinculados › Vincular</Text>
      {lines.map((line, i) => (
        // Colores fijos para que se lea igual en temas claros y oscuros.
        <Text key={i} color="whiteBright" backgroundColor="black">
          {line}
        </Text>
      ))}
    </>
  );
}

function SearchPopup({ query, results, index, phoneOf, width, height }) {
  const boxWidth = Math.max(20, Math.min(64, width - 4));
  const size = Math.max(1, Math.min(10, height - 6));
  const top = Math.max(0, Math.min(index - Math.floor(size / 2), results.length - size));
  return (
    <Box width={width} height={height} alignItems="center" justifyContent="center">
      <Box flexDirection="column" width={boxWidth} borderStyle="double" borderColor="green" paddingX={1}>
        <Text bold>Buscar chat por nombre o número</Text>
        <Text wrap="truncate-start">› {query}█</Text>
        <Text dimColor>{'─'.repeat(boxWidth - 4)}</Text>
        {results.slice(top, top + size).map((c, i) => (
          <Box key={c.id} justifyContent="space-between" gap={1}>
            <Text wrap="truncate" inverse={top + i === index}>
              {c.name}
            </Text>
            <Box flexShrink={0}>
              <Text dimColor>{c.isGroup ? 'grupo' : phoneOf(c) ? `+${phoneOf(c)}` : ''}</Text>
            </Box>
          </Box>
        ))}
        {!results.length && <Text dimColor>Sin resultados</Text>}
      </Box>
    </Box>
  );
}

function EmojiPopup({ query, results, index, width, height }) {
  const size = Math.max(1, Math.min(6, height - 5));
  const row = Math.floor(index / EMOJI_COLUMNS);
  const rowCount = Math.ceil(results.length / EMOJI_COLUMNS);
  const top = Math.max(0, Math.min(row - Math.floor(size / 2), rowCount - size));
  return (
    <Box width={width} height={height} alignItems="center" justifyContent="center">
      <Box flexDirection="column" width={EMOJI_COLUMNS * 4 + 4} borderStyle="double" borderColor="green" paddingX={1}>
        <Text bold>Emojis</Text>
        <Text wrap="truncate-start">› {query}█</Text>
        {Array.from({ length: Math.min(size, rowCount) }, (_, r) => (
          <Box key={r}>
            {results.slice((top + r) * EMOJI_COLUMNS, (top + r + 1) * EMOJI_COLUMNS).map((e, c) => (
              <Box key={e.char} width={4}>
                <Text inverse={(top + r) * EMOJI_COLUMNS + c === index}>{e.char}</Text>
              </Box>
            ))}
          </Box>
        ))}
        <Text wrap="truncate" dimColor>
          {results[index]?.words ?? 'Sin resultados'}
        </Text>
      </Box>
    </Box>
  );
}

export function App({ client, player, onQuit, onLogout }) {
  const { columns, rows } = useSize();
  const [status, setStatus] = useState({ name: 'starting' });
  const [chats, setChats] = useState([]);
  const [cursor, setCursor] = useState(0);
  const [search, setSearch] = useState(null); // popup: { query, cursor }
  const [picker, setPicker] = useState(null); // popup de emojis: { query, cursor }
  const [, setPhonesLoaded] = useState(0);
  const phones = useRef(new Map());
  const [open, setOpen] = useState(null); // { id, name, isGroup, messages, loading }
  const [selected, setSelected] = useState(null); // mensaje marcado; null = el final
  const [draft, setDraft] = useState('');
  const [playing, setPlaying] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [notice, setNotice] = useState('');
  const [incoming, setIncoming] = useState(null); // aviso de mensaje nuevo en otro chat
  const { stdout } = useStdout();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null); // id del chat a borrar, si falta confirmar
  const openId = useRef(null);
  const limit = useRef(PAGE);
  const names = useRef(new Map());
  const known = useRef(new Set());

  const fail = (what) => (error) => setNotice(`${what}: ${oneLine(error?.message ?? error)}`);

  async function loadChats() {
    const all = await client.getChats();
    const items = all.filter((c) => !c.isChannel && c.id._serialized !== 'status@broadcast').map(toItem);
    known.current = new Set(items.map((c) => c.id));
    setChats(items.sort(byRecent));
  }

  async function resolveNames(messages) {
    const authors = new Set(messages.map((m) => m.author?._serialized ?? m.author).filter(Boolean));
    await Promise.all(
      [...authors]
        .filter((id) => !names.current.has(id))
        .map(async (id) => {
          const contact = await client.getContactById(id).catch(() => null);
          names.current.set(id, contact?.name || contact?.pushname || contact?.number || '');
        }),
    );
  }

  async function loadMessages(item) {
    const messages = await item.chat.fetchMessages({ limit: limit.current });
    if (item.isGroup) await resolveNames(messages);
    if (openId.current !== item.id) return;
    // Conserva lo que haya llegado mientras se cargaba el historial.
    setOpen((o) => {
      const loaded = new Set(messages.map(msgKey));
      const extra = o.messages.filter((m) => !loaded.has(msgKey(m)) && m.timestamp >= (messages.at(-1)?.timestamp ?? 0));
      return { ...o, messages: [...messages, ...extra], loading: false };
    });
  }

  const phoneOf = (item) => phoneFromId(item.id) ?? phones.current.get(item.id);

  // Se resuelven recién al buscar, y de a tandas para no saturar a WhatsApp.
  async function loadPhones() {
    const ids = chats.map((c) => c.id).filter((id) => id.endsWith('@lid') && !phones.current.has(id));
    ids.forEach((id) => phones.current.set(id, undefined));
    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      const found = await client.getContactLidAndPhone(batch).catch(() => []);
      found.forEach((contact, j) => phones.current.set(batch[j], contact.pn?.split('@')[0]));
      setPhonesLoaded((n) => n + 1);
    }
  }

  function openSearch() {
    setConfirmLogout(false);
    setConfirmDelete(null);
    setSearch({ query: '', cursor: 0 });
    loadPhones();
  }

  // Borra el chat en WhatsApp (en todos tus dispositivos). El resto de la conversación lo conserva.
  async function removeChat(item) {
    setConfirmDelete(null);
    try {
      const ok = await item.chat.delete();
      if (ok === false) throw new Error('WhatsApp no confirmó el borrado');
      known.current.delete(item.id);
      setChats((list) => list.filter((c) => c.id !== item.id));
      setNotice(`Eliminé «${item.name}»`);
    } catch (error) {
      fail('No pude eliminar el chat')(error);
    }
  }

  function openChat(item) {
    openId.current = item.id;
    limit.current = PAGE;
    setOpen({ ...item, messages: [], loading: true });
    setSelected(null);
    setDraft('');
    setNotice('');
    setSearch(null);
    setIncoming(null);
    setCursor(chats.findIndex((c) => c.id === item.id));
    setChats((list) => list.map((c) => (c.id === item.id ? { ...c, unread: 0 } : c)));
    loadMessages(item).catch(fail('No pude cargar el chat'));
    item.chat.sendSeen().catch(() => {});
  }

  function closeChat() {
    openId.current = null;
    setOpen(null);
    setSelected(null);
    setNotice('');
  }

  // Suena la campana de la terminal y deja un aviso abajo. Los silenciados no molestan.
  function ring(text, forMs) {
    setIncoming({ text, for: forMs });
    if (stdout.isTTY) stdout.write('\x07');
  }

  function announce(id, m) {
    const item = chats.find((c) => c.id === id);
    if (item?.muted) return;
    const name = item?.name ?? oneLine(m._data?.notifyName || id.split('@')[0]);
    ring(`● Mensaje nuevo de ${name}: ${oneLine(bodyOf(m))}`);
  }

  // Una llamada no aparece en el chat: el aviso queda un rato, mientras suena el teléfono.
  function onCall(call) {
    if (!call || call.fromMe || !call.from) return;
    const item = chats.find((c) => c.id === call.from);
    const name = item?.name || (call.from.endsWith('@c.us') ? `+${call.from.split('@')[0]}` : '');
    const via = call.isVideo ? ' por video' : '';
    ring(name ? `● Che, te están llamando${via}: ${name}` : `● Che, te están llamando${via}`, 20_000);
  }

  function onMessage(m) {
    const id = chatIdOf(m);
    if (!id || id === 'status@broadcast' || id.endsWith('@newsletter')) return;
    const isOpen = openId.current === id;
    if (!isOpen && !m.fromMe) announce(id, m);
    if (isOpen) {
      if (m.author) resolveNames([m]).catch(() => {});
      setOpen((o) =>
        o.messages.some((x) => msgKey(x) === msgKey(m)) ? o : { ...o, messages: [...o.messages, m] },
      );
      if (!m.fromMe) client.sendSeen(id)?.catch(() => {});
    }
    if (!known.current.has(id)) return void loadChats().catch(fail('No pude actualizar los chats'));
    setChats((list) =>
      list
        .map((c) =>
          c.id === id
            ? {
                ...c,
                timestamp: m.timestamp,
                preview: oneLine(bodyOf(m)),
                unread: isOpen || m.fromMe ? 0 : c.unread + 1,
              }
            : c,
        )
        .sort(byRecent),
    );
  }

  // Los handlers se registran una sola vez, así que leen siempre la versión más nueva.
  const handlers = useRef({});
  handlers.current = {
    qr: (qr) => qrcode.generate(qr, { small: true }, (code) => setStatus({ name: 'qr', code })),
    loading_screen: (percent) => setStatus({ name: 'loading', percent }),
    authenticated: () => setStatus((s) => (s.name === 'ready' ? s : { name: 'loading' })),
    auth_failure: (message) => setStatus({ name: 'error', message: `Falló la autenticación: ${message}` }),
    ready: () => {
      setStatus({ name: 'ready' });
      loadChats().catch(fail('No pude cargar los chats (probá con r)'));
    },
    disconnected: (reason) => setStatus({ name: 'error', message: `WhatsApp se desconectó: ${reason}` }),
    message_create: onMessage,
    call: onCall,
    message_ack: (m, ack) =>
      setOpen((o) => {
        const found = o?.messages.find((x) => msgKey(x) === msgKey(m));
        if (!found) return o;
        found.ack = ack;
        return { ...o, messages: [...o.messages] };
      }),
    unread_count: (chat) =>
      setChats((list) =>
        list.map((c) => (c.id === chat.id._serialized ? { ...c, unread: chat.unreadCount } : c)),
      ),
  };

  useEffect(() => {
    const listeners = Object.keys(handlers.current).map((event) => {
      const listener = (...args) => handlers.current[event](...args);
      client.on(event, listener);
      return [event, listener];
    });
    client.initialize().catch((error) => {
      const busy = /already running|SingletonLock|ProcessSingleton/i.test(error.message);
      setStatus({
        name: 'error',
        message: busy
          ? 'La sesión está en uso: hay otra ventana de ws-tui abierta (o quedó un Chrome colgado).'
          : `No pude iniciar WhatsApp: ${error.message ?? error}. Salí y volvé a abrir para reintentar.`,
      });
    });
    return () => listeners.forEach(([event, listener]) => client.off(event, listener));
  }, [client]);

  function toggleAudio(message) {
    const key = msgKey(message);
    if (playing?.key === key) {
      player.stop();
      return setPlaying(null);
    }
    startAudio(message, speed);
  }

  function startAudio(message, rate) {
    const key = msgKey(message);
    setNotice('');
    setPlaying({ key, message, loading: true });
    const finish = (error) => {
      setPlaying((p) => (p?.key === key ? null : p));
      if (error) fail('Audio')(error);
    };
    player
      .play(message, rate, finish)
      .then(() => setPlaying((p) => (p?.key === key ? { ...p, loading: false } : p)))
      .catch(finish);
  }

  function cycleSpeed() {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (playing) startAudio(playing.message, next); // vuelve a empezar a la nueva velocidad
  }

  function send() {
    const text = draft.trim();
    const id = open.id;
    setDraft('');
    setSelected(null);
    client.sendMessage(id, text).catch((error) => {
      setDraft((d) => d || text);
      fail('No se envió')(error);
    });
  }

  function moveSelection(step) {
    const { messages } = open;
    if (!messages.length) return;
    const at = selected ? messages.findIndex((m) => msgKey(m) === selected) : messages.length;
    if (step < 0 && at === 0) {
      if (messages.length < limit.current) return setNotice('No hay mensajes más viejos');
      limit.current += PAGE;
      setNotice('Cargando mensajes anteriores…');
      return void loadMessages(open).then(() => setNotice(''), fail('No pude cargar más'));
    }
    const next = Math.max(0, at + step);
    setSelected(next >= messages.length ? null : msgKey(messages[next]));
  }

  const unread = chats.filter((c) => c.unread !== 0 && !c.muted).length;

  useEffect(() => {
    if (!incoming) return;
    const timer = setTimeout(() => setIncoming(null), incoming.for ?? 8000);
    return () => clearTimeout(timer);
  }, [incoming]);

  // El título de la ventana muestra el contador aunque estés en otra pestaña.
  useEffect(() => {
    if (stdout.isTTY) stdout.write(`\x1b]0;${unread ? `(${unread}) ` : ''}ws-tui\x07`);
  }, [unread, stdout]);

  const index = Math.min(cursor, Math.max(0, chats.length - 1));
  const results = search ? searchChats(chats, search.query, phoneOf) : [];
  const resultIndex = Math.min(search?.cursor ?? 0, Math.max(0, results.length - 1));

  function searchInput(input, key) {
    if (key.escape) return setSearch(null);
    if (key.return) return results[resultIndex] && openChat(results[resultIndex]);
    if (key.upArrow) return setSearch((s) => ({ ...s, cursor: Math.max(0, resultIndex - 1) }));
    if (key.downArrow) {
      return setSearch((s) => ({ ...s, cursor: Math.max(0, Math.min(results.length - 1, resultIndex + 1)) }));
    }
    if (key.backspace || key.delete) {
      return setSearch((s) => ({ query: dropLast(s.query), cursor: 0 }));
    }
    if (key.ctrl && input === 'u') return setSearch({ query: '', cursor: 0 });
    if (input && !key.ctrl && !key.meta && !key.tab) {
      setSearch((s) => ({ query: s.query + oneLine(input), cursor: 0 }));
    }
  }

  const emojis = picker ? searchEmojis(picker.query) : [];
  const emojiIndex = Math.min(picker?.cursor ?? 0, Math.max(0, emojis.length - 1));

  function pickerInput(input, key) {
    if (key.escape) return setPicker(null);
    if (key.return) {
      if (!emojis[emojiIndex]) return;
      setDraft((d) => d + emojis[emojiIndex].char);
      return setPicker(null);
    }
    const step = key.leftArrow ? -1 : key.rightArrow ? 1 : key.upArrow ? -EMOJI_COLUMNS : key.downArrow ? EMOJI_COLUMNS : 0;
    if (step) {
      const next = Math.max(0, Math.min(emojis.length - 1, emojiIndex + step));
      return setPicker((p) => ({ ...p, cursor: next }));
    }
    if (key.backspace || key.delete) return setPicker((p) => ({ query: dropLast(p.query), cursor: 0 }));
    if (key.ctrl && input === 'u') return setPicker({ query: '', cursor: 0 });
    if (input && !key.ctrl && !key.meta && !key.tab) {
      setPicker((p) => ({ query: p.query + oneLine(input), cursor: 0 }));
    }
  }

  useInput((input, key) => {
    if (key.ctrl && input === 'c') return onQuit();
    if (status.name !== 'ready') {
      if (input === 'q') onQuit();
      return;
    }
    if (search) return searchInput(input, key);
    if (picker) return pickerInput(input, key);
    if (key.ctrl && input === 'f') return openSearch();
    if (key.ctrl && input === 's') {
      player.stop();
      return setPlaying(null);
    }
    if (key.tab) return cycleSpeed();

    if (open) {
      if (key.ctrl && input === 'e') return setPicker({ query: '', cursor: 0 });
      if (key.escape) return selected ? setSelected(null) : closeChat();
      if (key.upArrow) return moveSelection(-1);
      if (key.downArrow) return moveSelection(1);
      if (key.return) {
        if (draft.trim()) return send();
        const target = selected
          ? open.messages.find((m) => msgKey(m) === selected)
          : open.messages.findLast(isAudio);
        if (target && isAudio(target)) toggleAudio(target);
        return;
      }
      if (key.backspace || key.delete) return setDraft(dropLast);
      if (key.ctrl && input === 'u') return setDraft('');
      if (input && !key.ctrl && !key.meta) setDraft((d) => d + oneLine(input));
      return;
    }

    if (input !== 'd') setConfirmDelete(null);
    if (key.upArrow || input === 'k') return setCursor(Math.max(0, index - 1));
    if (key.downArrow || input === 'j') return setCursor(Math.min(chats.length - 1, index + 1));
    if (key.return) return chats[index] && openChat(chats[index]);
    if (input !== 'L') setConfirmLogout(false);
    if (input === 'f' || input === '/') return openSearch();
    if (input === 'q') return onQuit();
    if (input === 'r') return void loadChats().catch(fail('No pude cargar los chats'));
    if (input === 'L') {
      if (confirmLogout) return onLogout();
      setConfirmLogout(true);
    }
    if (input === 'd') {
      const item = chats[index];
      if (!item) return;
      if (confirmDelete === item.id) return void removeChat(item);
      setConfirmDelete(item.id);
    }
  });

  if (status.name !== 'ready') {
    return (
      <Box flexDirection="column">
        {status.name === 'starting' && <Text>Iniciando WhatsApp…</Text>}
        {status.name === 'loading' && <Text>Cargando{status.percent != null ? ` ${status.percent}%` : '…'}</Text>}
        {status.name === 'error' && <Text color="red">{status.message}</Text>}
        {status.name === 'qr' && <QrScreen code={status.code} columns={columns} rows={rows} />}
        <Text dimColor>q o Ctrl+C para salir</Text>
      </Box>
    );
  }

  const height = Math.max(8, rows - 1);
  const listWidth = Math.max(22, Math.min(36, Math.floor(columns * 0.3)));
  const chatWidth = Math.max(20, columns - listWidth);
  const bodyHeight = height - 1; // la última fila es la ayuda

  const perPage = Math.max(1, Math.floor((bodyHeight - 3) / 2));
  const top = Math.max(0, Math.min(index - Math.floor(perPage / 2), chats.length - perPage));

  const lines = open
    ? windowLines(
        messageLines(open.messages, {
          width: chatWidth - 4,
          isGroup: open.isGroup,
          chatName: open.name,
          names: names.current,
          selected,
          playing,
        }),
        Math.max(1, bodyHeight - 5),
        selected,
      )
    : [];

  const pendingDelete = confirmDelete ? chats.find((c) => c.id === confirmDelete) : null;
  const help = search
    ? '↑↓ elegir · Enter abrir · Esc cerrar'
    : picker
    ? '←↑↓→ elegir · escribí para buscar · Enter insertar · Esc cerrar'
    : confirmLogout
    ? 'Apretá L otra vez para desvincular este dispositivo (vas a tener que escanear el QR de nuevo)'
    : pendingDelete
      ? `Apretá d otra vez para eliminar «${pendingDelete.name}» (se borra en tus dispositivos; el resto lo conserva)`
    : open
      ? `↑↓ elegir · Enter enviar/escuchar · Tab ${speed}x · Ctrl+E emojis · Ctrl+F buscar · Ctrl+S cortar audio · Esc volver`
      : `↑↓/jk mover · Enter abrir · f buscar · d eliminar · r recargar · Tab ${speed}x · L desvincular · q salir`;

  return (
    <Box flexDirection="column" width={columns} height={height}>
      {search ? (
        <SearchPopup
          query={search.query}
          results={results}
          index={resultIndex}
          phoneOf={phoneOf}
          width={columns}
          height={bodyHeight}
        />
      ) : picker ? (
        <EmojiPopup query={picker.query} results={emojis} index={emojiIndex} width={columns} height={bodyHeight} />
      ) : (
      <Box height={bodyHeight}>
        <Box flexDirection="column" width={listWidth} borderStyle="round" borderColor={open ? 'gray' : 'green'} paddingX={1} overflow="hidden">
          <Text wrap="truncate" bold>
            Chats{unread > 0 && <Text color="green"> · {unread} sin leer</Text>}
          </Text>
          {chats.slice(top, top + perPage).map((c, i) => (
            <Box key={c.id} flexDirection="column" flexShrink={0}>
              <Text wrap="truncate" inverse={top + i === index} bold={c.unread !== 0} color={c.unread !== 0 ? 'green' : undefined}>
                {c.pinned ? '📌 ' : ''}
                {c.unread !== 0 ? `●${c.unread > 0 ? c.unread : ''} ` : ''}
                {c.name}
              </Text>
              <Text wrap="truncate" dimColor>
                {clock(c.timestamp)} {c.preview}
              </Text>
            </Box>
          ))}
          {!chats.length && <Text dimColor>Cargando chats…</Text>}
        </Box>
        <Box flexDirection="column" width={chatWidth} borderStyle="round" borderColor={open ? 'green' : 'gray'} paddingX={1} overflow="hidden">
          {open ? (
            <>
              <Text wrap="truncate" bold>
                {open.name}
              </Text>
              <Box flexDirection="column" flexGrow={1} justifyContent="flex-end" overflow="hidden">
                {open.loading && !lines.length && <Text dimColor>Cargando mensajes…</Text>}
                {lines.map((line, i) => (
                  <Text key={i} wrap="truncate" color={line.color} bold={line.bold} inverse={line.inverse}>
                    {line.text}
                  </Text>
                ))}
              </Box>
              <Text dimColor>{'─'.repeat(Math.max(0, chatWidth - 4))}</Text>
              <Text wrap="truncate-start">
                › {draft}█
              </Text>
            </>
          ) : (
            <Text dimColor>Elegí un chat y apretá Enter.</Text>
          )}
        </Box>
      </Box>
      )}
      {incoming && !notice && !confirmLogout && !pendingDelete ? (
        <Text wrap="truncate" color="black" backgroundColor="green">
          {incoming.text}
        </Text>
      ) : (
        <Text wrap="truncate" color={notice || confirmLogout || pendingDelete ? 'yellow' : undefined} dimColor={!notice && !confirmLogout && !pendingDelete}>
          {notice || help}
        </Text>
      )}
    </Box>
  );
}
