import type { QueryResultRow } from 'pg';

export interface Database {
  query<T extends QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[] }>;
}

interface Message {
  id: number;
  channelId: number;
  type: 'text' | 'image';
  content: string;
  createdAt: string;
  expiresAt: string;
}

interface Channel {
  id: number;
  name: string;
  latestMessage: Message | null;
  unreadCount: number;
}

interface ChannelsResult extends QueryResultRow {
  serverNow: Date;
  channels: Channel[];
}

interface MessagesResult extends QueryResultRow {
  serverNow: Date;
  messages: Message[];
}

export const channelsQuery = `
  WITH active_messages AS (
    SELECT id, channel_id, type, content, created_at, expires_at
    FROM messages
    WHERE expires_at > CURRENT_TIMESTAMP
  )
  SELECT
    CURRENT_TIMESTAMP AS "serverNow",
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'latestMessage', latest.message,
          'unreadCount', unread.count
        ) ORDER BY c.id
      ),
      '[]'::jsonb
    ) AS channels
  FROM channels c
  LEFT JOIN LATERAL (
    SELECT jsonb_build_object(
      'id', m.id,
      'channelId', m.channel_id,
      'type', m.type,
      'content', m.content,
      'createdAt', m.created_at,
      'expiresAt', m.expires_at
    ) AS message
    FROM active_messages m
    WHERE m.channel_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS count
    FROM active_messages m
    WHERE m.channel_id = c.id
      AND NOT EXISTS (
        SELECT 1
        FROM message_reads r
        WHERE r.message_id = m.id AND r.user_id = $1
      )
  ) unread ON true
`;

export const messagesQuery = `
  SELECT
    CURRENT_TIMESTAMP AS "serverNow",
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'channelId', m.channel_id,
            'type', m.type,
            'content', m.content,
            'createdAt', m.created_at,
            'expiresAt', m.expires_at
          ) ORDER BY m.created_at, m.id
        )
        FROM messages m
        WHERE m.channel_id = c.id AND m.expires_at > CURRENT_TIMESTAMP
      ),
      '[]'::jsonb
    ) AS messages
  FROM channels c
  WHERE c.id = $1
`;

export async function getChannelsForUser(database: Database, userId: number) {
  const { rows } = await database.query<ChannelsResult>(channelsQuery, [
    userId,
  ]);
  const result = rows[0];

  if (!result) {
    throw new Error('Channels query returned no result');
  }

  return result;
}

export async function getChannelMessages(
  database: Database,
  channelId: number,
) {
  const { rows } = await database.query<MessagesResult>(messagesQuery, [
    channelId,
  ]);
  return rows[0];
}
