import { randomBytes } from 'node:crypto';
import { info } from 'node:console';
import { writeFileSync } from 'node:fs';
import { URL } from 'node:url';

const target = new URL('../server/.env', import.meta.url);
const password = randomBytes(24).toString('hex');
const configuration = [
  'DATABASE_URL=postgresql://app@127.0.0.1:5433/channel_messages',
  `PGPASSWORD=${password}`,
  'PORT=3000',
  '',
].join('\n');

try {
  writeFileSync(target, configuration, { flag: 'wx', mode: 0o600 });
  info('Created server/.env with local database credentials.');
} catch (error) {
  if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
    info('server/.env already exists; it was not changed.');
  } else {
    throw error;
  }
}
