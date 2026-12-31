import { PGlite } from '@electric-sql/pglite';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { readFile } from 'node:fs/promises';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from './app.js';
import {
  getChannelMessages,
  getChannelsForUser,
  messagesQuery,
} from './messages.js';
import type { Database } from './messages.js';
import openapi from './openapi.json' with { type: 'json' };

const database = new PGlite();
const adapter: Database = {
  query: (text, values) => database.query(text, values),
};
const app = createApp(adapter);
const validator = new Ajv2020({ strict: false, allErrors: true });
addFormats(validator);
const validateChannels = validator.compile({
  components: openapi.components,
  ...openapi.paths['/api/channels'].get.responses['200'].content[
    'application/json'
  ].schema,
});
const validateMessages = validator.compile({
  components: openapi.components,
  ...openapi.paths['/api/channels/{channelId}/messages'].get.responses['200']
    .content['application/json'].schema,
});
let seed: string;

beforeAll(async () => {
  seed = await readFile(new URL('../../seed.sql', import.meta.url), 'utf8');
});

describe('OpenAPI response contracts', () => {
  it.each([1, 2, 3, 999])(
    'accepts channel responses for user %s, including null latest messages',
    async (userId) => {
      const response = await request(app)
        .get(`/api/channels?userId=${userId}`)
        .expect(200);
      expect(
        validateChannels(response.body),
        JSON.stringify(validateChannels.errors),
      ).toBe(true);
      expect(response.body.channels).toContainEqual({
        id: 5,
        name: 'Random',
        latestMessage: null,
        unreadCount: 0,
      });
    },
  );

  it.each([1, 2, 3, 4, 5])(
    'accepts the message response for channel %s',
    async (channelId) => {
      const response = await request(app)
        .get(`/api/channels/${channelId}/messages`)
        .expect(200);
      expect(
        validateMessages(response.body),
        JSON.stringify(validateMessages.errors),
      ).toBe(true);
    },
  );

  it('rejects malformed latest messages rather than treating them as nullable', () => {
    const response = {
      serverNow: new Date().toISOString(),
      channels: [{ id: 1, name: 'General', latestMessage: {}, unreadCount: 0 }],
    };
    expect(validateChannels(response)).toBe(false);
  });

  it('rejects null messages in the message list', () => {
    expect(
      validateMessages({
        serverNow: new Date().toISOString(),
        messages: [null],
      }),
    ).toBe(false);
  });
});

beforeEach(async () => {
  await database.exec(seed);
});

afterAll(async () => {
  await database.close();
});

describe('channel queries', () => {
  it.each([
    [1, [3, 3, 2, 0, 0]],
    [2, [2, 3, 2, 0, 0]],
    [3, [2, 3, 3, 0, 0]],
    [999, [4, 4, 3, 0, 0]],
  ])('counts active unread messages for user %s', async (userId, counts) => {
    const result = await getChannelsForUser(adapter, userId);
    expect(result.channels.map((channel) => channel.unreadCount)).toEqual(
      counts,
    );
    expect(
      result.channels.every(
        (channel) => typeof channel.unreadCount === 'number',
      ),
    ).toBe(true);
  });

  it('keeps empty channels and uses ID to break latest-message ties', async () => {
    const { channels } = await getChannelsForUser(adapter, 1);
    expect(
      channels.map((channel) => channel.latestMessage?.id ?? null),
    ).toEqual([4, 9, 10, null, null]);
    expect(channels[2]?.latestMessage?.content).toMatch(
      /^data:image\/png;base64,/,
    );
  });

  it('orders messages chronologically rather than by ID', async () => {
    const result = await getChannelMessages(adapter, 3);
    expect(result?.messages.map((message) => message.id)).toEqual([12, 11, 10]);
    expect(result?.messages[0]?.content).toContain('<b>bold</b>');
  });

  it('orders messages with identical timestamps by ID', async () => {
    const result = await getChannelMessages(adapter, 2);
    expect(result?.messages.map((message) => message.id)).toEqual([6, 7, 8, 9]);
  });

  it('distinguishes an empty channel from a missing channel', async () => {
    expect((await getChannelMessages(adapter, 4))?.messages).toEqual([]);
    expect(await getChannelMessages(adapter, 999)).toBeUndefined();
  });

  it('returns an empty list when no channels exist', async () => {
    await database.exec(
      'TRUNCATE message_reads, messages, channels RESTART IDENTITY',
    );
    expect((await getChannelsForUser(adapter, 1)).channels).toEqual([]);
  });

  it('excludes messages expiring exactly at the query timestamp', async () => {
    await database.transaction(async (transaction) => {
      await transaction.query(
        `INSERT INTO messages (channel_id, type, content, expires_at)
         VALUES (5, 'text', 'Already expired', CURRENT_TIMESTAMP)`,
      );
      const result = await transaction.query<{ messages: unknown[] }>(
        messagesQuery,
        [5],
      );
      expect(result.rows[0]?.messages).toEqual([]);
    });
  });

  it('returns directly inserted messages without restarting the app', async () => {
    await database.query(
      `INSERT INTO messages (channel_id, type, content, expires_at)
       VALUES ($1, 'text', $2, now() + interval '2 minutes')`,
      [5, 'New message'],
    );
    const result = await getChannelMessages(adapter, 5);
    expect(result?.messages.map((message) => message.content)).toEqual([
      'New message',
    ]);
    expect(
      (await getChannelsForUser(adapter, 1)).channels[4]?.unreadCount,
    ).toBe(1);
  });
});

describe('HTTP API', () => {
  it('serves channels with a server timestamp and disables caching', async () => {
    const response = await request(app)
      .get('/api/channels?userId=1')
      .expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      serverNow: expect.any(String),
      channels: expect.any(Array),
    });
    expect(Date.parse(response.body.serverNow)).not.toBeNaN();
  });

  it.each([
    '',
    '?userId=0',
    '?userId=-1',
    '?userId=1.2',
    '?userId=1e2',
    '?userId=2147483648',
    '?userId=1&userId=2',
    '?userId=1%20OR%201=1',
  ])('rejects invalid user parameters: %s', async (query) => {
    const response = await request(app)
      .get(`/api/channels${query}`)
      .expect(400);
    expect(response.body.error.code).toBe('INVALID_PARAMETER');
  });

  it('returns 404 for a missing channel and 200 for an empty one', async () => {
    await request(app).get('/api/channels/999/messages').expect(404);
    const response = await request(app)
      .get('/api/channels/5/messages')
      .expect(200);
    expect(response.body.messages).toEqual([]);
    await request(app).get('/api/channels/no/messages').expect(400);
  });

  it('does not expose database error details', async () => {
    const reportError = vi.fn();
    const unavailable: Database = {
      query: async () => {
        throw new Error('Private database connection details');
      },
    };
    const response = await request(createApp(unavailable, reportError))
      .get('/api/channels?userId=1')
      .expect(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Unable to load data. Please try again later.',
      },
    });
    expect(reportError).toHaveBeenCalledOnce();
  });

  it('serves Swagger and OpenAPI without a database call', async () => {
    const response = await request(app).get('/api/openapi.json').expect(200);
    expect(response.body.openapi).toBe('3.1.0');
    expect(Object.keys(response.body.paths)).toHaveLength(2);
    await request(app)
      .get('/api/docs/')
      .expect(200)
      .expect(/Swagger UI/);
    await request(app)
      .get('/api/docs/swagger-ui-bundle.js')
      .expect(200)
      .expect('Content-Type', /javascript/);
  });

  it('returns a JSON 404 for an unknown API route', async () => {
    const response = await request(app).get('/api/missing').expect(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});
