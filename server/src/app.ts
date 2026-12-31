import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import swaggerUi from 'swagger-ui-express';
import { getChannelMessages, getChannelsForUser } from './messages.js';
import type { Database } from './messages.js';
import openapi from './openapi.json' with { type: 'json' };

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function parseId(value: unknown, name: string) {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) > 2_147_483_647
  ) {
    throw new HttpError(
      400,
      'INVALID_PARAMETER',
      `${name} must be an integer between 1 and 2147483647.`,
    );
  }

  return Number(value);
}

export function createApp(
  database: Database,
  reportError: (error: unknown) => void = (error) => {
    console.error(
      'API request failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  },
) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');

  app.use('/api', (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/openapi.json', (_request, response) => {
    response.json(openapi);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi));

  app.get('/api/channels', async (request, response) => {
    const userId = parseId(request.query['userId'], 'userId');
    response.json(await getChannelsForUser(database, userId));
  });

  app.get('/api/channels/:channelId/messages', async (request, response) => {
    const channelId = parseId(request.params['channelId'], 'channelId');
    const result = await getChannelMessages(database, channelId);

    if (!result) {
      throw new HttpError(404, 'CHANNEL_NOT_FOUND', 'Channel not found.');
    }

    response.json(result);
  });

  app.use('/api', (_request, _response, next) => {
    next(new HttpError(404, 'NOT_FOUND', 'Endpoint not found.'));
  });

  const clientDirectory = fileURLToPath(
    new URL('../../client/dist/browser/', import.meta.url),
  );
  app.use(express.static(clientDirectory));
  app.get('/{*path}', (_request, response, next) => {
    const indexPath = `${clientDirectory}/index.html`;

    if (existsSync(indexPath)) {
      response.sendFile(indexPath);
    } else {
      next(new HttpError(404, 'NOT_FOUND', 'Page not found.'));
    }
  });

  const handleError: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    if (error instanceof HttpError) {
      response
        .status(error.status)
        .json({ error: { code: error.code, message: error.message } });
      return;
    }

    reportError(error);
    response.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Unable to load data. Please try again later.',
      },
    });
  };

  app.use(handleError);
  return app;
}
