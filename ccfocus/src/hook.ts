import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parsePayload, buildNotification } from './lib/payload';
import { detectProtocol, buildSequence } from './lib/adapters';
import { findSessionTty } from './lib/tty';
import { isTerminalFrontmost, playSound } from './lib/frontmost';
import { debug } from './lib/log';

function readStdin(timeoutMs = 1000): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    const timer = setTimeout(() => resolve(data), timeoutMs);
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function osascriptFallback(body: string): void {
  execFileSync(
    'osascript',
    ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Claude Code"', '-e', 'end run', body],
    { timeout: 5000 }
  );
}

async function main(): Promise<void> {
  const event = process.argv[2] === 'notification' ? 'notification' : 'stop';
  const payload = parsePayload(await readStdin());
  const note = buildNotification(event, payload);
  const env = process.env;

  let delivered = false;
  const proto = detectProtocol(env);
  const tty = findSessionTty(process.ppid);
  debug('event:', event, 'proto:', proto, 'tty:', tty);

  if (proto && tty) {
    try {
      writeFileSync(tty, buildSequence(proto, note.title, note.body, Boolean(env.TMUX)));
      delivered = true;
    } catch (e) {
      debug('tty write failed:', e);
    }
  }
  if (!delivered) {
    try {
      osascriptFallback(note.body);
    } catch (e) {
      debug('osascript fallback failed:', e);
    }
  }
  try {
    if (!isTerminalFrontmost(env)) playSound(note.sound);
  } catch (e) {
    debug('sound failed:', e);
  }
}

// 铁律:任何情况下 exit 0,绝不影响 Claude Code
main()
  .catch((e) => debug('fatal:', e))
  .finally(() => process.exit(0));
