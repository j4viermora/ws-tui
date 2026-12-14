import wrapAnsi from 'wrap-ansi';

// El texto viene de terceros: se quitan caracteres de control para que un
// mensaje no pueda inyectar secuencias de escape en la terminal.
export const clean = (text = '') =>
  String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]/g, '');

export const oneLine = (text) => clean(text).replace(/\n+/g, ' ');

export const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Filtra chats por nombre (sin importar acentos) o por número de teléfono. */
export function searchChats(chats, query, phones) {
  const text = fold(query.trim());
  if (!text) return chats;
  // Si parece un número, se comparan solo los dígitos: "+54 9 11" encuentra "54911…".
  const digits = /^[\d\s()+-]+$/.test(text) ? text.replace(/\D/g, '') : '';
  return chats.filter(
    (c) => fold(c.name).includes(text) || (digits && !c.isGroup && phones(c)?.includes(digits)),
  );
}

const graphemes = new Intl.Segmenter();

/** Borra el último carácter visible: un emoji puede ocupar varios code points. */
export const dropLast = (text) => Array.from(graphemes.segment(text), (g) => g.segment).slice(0, -1).join('');

export const msgKey = (m) => m.id._serialized ?? m.id.id;

export const chatIdOf = (m) => m.id.remote?._serialized ?? m.id.remote ?? (m.fromMe ? m.to : m.from);

export const isAudio = (m) => m.type === 'ptt' || m.type === 'audio';

export const duration = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const LABELS = {
  image: '[imagen]',
  video: '[video]',
  sticker: '[sticker]',
  document: '[documento]',
  location: '[ubicación]',
  vcard: '[contacto]',
  multi_vcard: '[contactos]',
  poll_creation: '[encuesta]',
  revoked: '[mensaje eliminado]',
  call_log: '[llamada]',
};

export const bodyOf = (m) => {
  if (isAudio(m)) return `♪ ${m.type === 'ptt' ? 'nota de voz' : 'audio'} ${duration(m.duration)}`;
  if (m.type === 'chat') return clean(m.body);
  const label = LABELS[m.type] ?? `[${oneLine(m.type)}]`;
  // En imagen/video/documento el body es el epígrafe; en el resto puede ser base64 o datos crudos.
  const caption = ['image', 'video', 'document'].includes(m.type) ? clean(m.body) : '';
  return caption ? `${label} ${caption}` : label;
};

export const clock = (timestamp, now = new Date()) => {
  if (!timestamp) return '';
  const d = new Date(timestamp * 1000);
  const time = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })} ${time}`;
};

const ACKS = { '-1': ' ✗', 0: ' …', 1: ' ✓', 2: ' ✓✓', 3: ' ✓✓ leído', 4: ' ✓✓ escuchado' };

/** Convierte los mensajes en líneas ya cortadas al ancho, para poder hacer scroll. */
export function messageLines(messages, { width, isGroup, chatName, names, selected, playing }) {
  const lines = [];
  for (const m of messages) {
    const key = msgKey(m);
    const author = m.author?._serialized ?? m.author;
    const who = m.fromMe
      ? 'Vos'
      : oneLine(isGroup ? names.get(author) || m._data?.notifyName || author?.split('@')[0] : chatName);
    const marker = key === selected ? '▶ ' : '  ';
    const head = `${marker}${who} · ${clock(m.timestamp)}${m.fromMe ? (ACKS[m.ack] ?? '') : ''}`;
    lines.push({ key, text: head, color: m.fromMe ? 'green' : 'cyan', bold: true, inverse: key === selected });

    let body = bodyOf(m);
    if (playing?.key === key) body += playing.loading ? '  (descargando…)' : '  ▮▮ reproduciendo';
    for (const line of wrapAnsi(body, Math.max(1, width - 2), { hard: true, trim: false }).split('\n')) {
      lines.push({ key, text: `  ${line}`, color: isAudio(m) ? 'yellow' : undefined });
    }
  }
  return lines;
}

/** Recorta las líneas a `height`, manteniendo visible el mensaje seleccionado. */
export function windowLines(lines, height, selected) {
  let end = lines.length;
  const first = selected ? lines.findIndex((l) => l.key === selected) : -1;
  if (first >= 0) {
    const last = lines.findLastIndex((l) => l.key === selected);
    end = Math.min(lines.length, Math.max(height, last + 1 + Math.floor(height / 3)));
    if (first < end - height) end = first + height;
  }
  return lines.slice(Math.max(0, end - height), end);
}
