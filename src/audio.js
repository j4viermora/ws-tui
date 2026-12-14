import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { msgKey } from './format.js';

export function createPlayer() {
  const files = new Map();
  let dir;
  let child;
  let token = 0;

  async function fileFor(message) {
    const key = msgKey(message);
    if (files.has(key)) return files.get(key);
    const media = await message.downloadMedia();
    if (!media) throw new Error('El audio ya no está disponible (abrilo en el teléfono y reintentá)');
    dir ??= await mkdtemp(path.join(os.tmpdir(), 'ws-tui-'));
    const file = path.join(dir, `${files.size}.audio`);
    await writeFile(file, Buffer.from(media.data, 'base64'), { mode: 0o600 });
    files.set(key, file);
    return file;
  }

  function stop() {
    token++;
    child?.kill('SIGKILL');
    child = undefined;
  }

  // Corre un proceso cortable con stop(). Resuelve false si lo cortaron.
  function run(command, args, mine) {
    return new Promise((resolve, reject) => {
      const proc = spawn(command, args, { stdio: 'ignore' });
      child = proc;
      proc.on('error', () => reject(new Error(`No pude ejecutar ${path.basename(command)}`)));
      proc.on('exit', (code) => {
        if (mine !== token) resolve(false);
        else if (code) reject(new Error('No se pudo reproducir el audio'));
        else resolve(true);
      });
    });
  }

  /** Resuelve cuando empieza a sonar; `onEnd` se llama solo si termina sin que lo corten. */
  async function play(message, speed, onEnd) {
    stop();
    const mine = token;
    const file = await fileFor(message);
    if (mine !== token) return;
    // afplay (de macOS) no entiende las notas de voz, así que primero se pasan a WAV.
    const wav = `${file}-${speed}.wav`;
    const ok = await run(ffmpeg.path, ['-y', '-loglevel', 'error', '-i', file, '-af', `atempo=${speed}`, wav], mine);
    if (!ok) return;
    const done = (error) => {
      if (mine !== token) return;
      token++;
      child = undefined;
      onEnd(error);
    };
    run('afplay', [wav], mine).then((finished) => finished && done(), done);
  }

  function dispose() {
    stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }

  return { play, stop, dispose };
}
