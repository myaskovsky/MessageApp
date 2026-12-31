import pg from 'pg';
import { createApp } from './app.js';

const port = Number(process.env['PORT'] ?? 3000);
const connectionString = process.env['DATABASE_URL'];

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

if (!connectionString) {
  throw new Error('DATABASE_URL is required. Configure server/.env first.');
}

const pool = new pg.Pool({
  connectionString,
  max: 10,
  connectionTimeoutMillis: 3_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: 5_000,
  query_timeout: 6_000,
});

pool.on('error', () => {
  console.error('An idle database connection failed.');
});

const server = createApp(pool).listen(port, '127.0.0.1', () => {
  console.info(`Server: http://127.0.0.1:${port}`);
  console.info(`API docs: http://127.0.0.1:${port}/api/docs`);
});

server.on('error', async () => {
  console.error('Unable to start HTTP server.');
  await pool.end();
  process.exitCode = 1;
});

let shuttingDown = false;

function shutdown() {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  const deadline = setTimeout(() => {
    server.closeAllConnections();
    process.exit(1);
  }, 10_000);
  deadline.unref();

  server.close(async () => {
    await pool.end();
    clearTimeout(deadline);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
