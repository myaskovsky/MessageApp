import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { Injector } from '@angular/core';
import type { DestroyableInjector } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelsApi } from './channels-api.service';
import { ChannelsStore } from './channels.store';
import { ServerClock } from './expiration';
import type { Channel, Message, MessagesResponse } from './models';

let injector: DestroyableInjector | undefined;

function createStore() {
  const now = Date.now();
  const message: Message = {
    id: 1,
    channelId: 1,
    type: 'text',
    content: 'Short lived',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 2000).toISOString(),
  };
  const channels: Channel[] = [1, 2].map((id) => ({
    id,
    name: `Channel ${id}`,
    latestMessage: id === 1 ? message : null,
    unreadCount: id === 1 ? 1 : 0,
  }));
  const api = {
    clock: new ServerClock(),
    getChannels: vi.fn(() =>
      of({ serverNow: new Date(now).toISOString(), channels }),
    ),
    getMessages: vi.fn(() =>
      of({ serverNow: new Date(now).toISOString(), messages: [message] }),
    ),
  };
  injector = Injector.create({
    providers: [
      ChannelsStore,
      { provide: ChannelsApi, useValue: api },
      { provide: DOCUMENT, useValue: { defaultView: null } },
    ],
  });
  return { store: injector.get(ChannelsStore), api, message };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T10:00:00.000Z'));
});

afterEach(() => {
  injector?.destroy();
  injector = undefined;
  vi.useRealTimers();
});

describe('channel state', () => {
  it('expires cached messages without waiting for a successful HTTP request', () => {
    const { store, api } = createStore();
    vi.advanceTimersByTime(1);
    expect(store.messagesState()).toMatchObject({
      status: 'ready',
      data: [{ id: 1 }],
    });
    api.getMessages.mockImplementation(() =>
      throwError(() => new Error('Offline')),
    );
    api.getChannels.mockImplementation(() =>
      throwError(() => new Error('Offline')),
    );
    store.refresh();
    expect(store.messagesState()).toMatchObject({ stale: true });
    vi.advanceTimersByTime(2000);
    expect(store.messagesState()).toEqual({
      status: 'ready',
      data: [],
      stale: true,
    });
    expect(store.selectedChannel()?.latestMessage).toBeNull();
  });

  it('does not reintroduce expired messages from a later response', () => {
    const { store } = createStore();
    vi.advanceTimersByTime(5000);
    expect(store.messagesState()).toMatchObject({
      status: 'ready',
      data: [],
    });
  });

  it('clears the previous channel immediately and cancels its request', () => {
    const { store, api } = createStore();
    vi.advanceTimersByTime(0);
    const response = new Subject<MessagesResponse>();
    api.getMessages.mockReturnValue(response);
    store.refresh();
    expect(response.observed).toBe(true);
    store.selectChannel(2);
    expect(store.messagesState()).toEqual({ status: 'loading' });
    expect(response.observed).toBe(false);
  });

  it('distinguishes initial errors from stale cached data', () => {
    const { store, api } = createStore();
    api.getChannels.mockImplementation(() =>
      throwError(() => new Error('Offline')),
    );
    vi.advanceTimersByTime(0);
    expect(store.channelsState()).toEqual({ status: 'error' });
    api.getChannels.mockReturnValue(
      of({
        serverNow: new Date().toISOString(),
        channels: [],
      }),
    );
    store.refresh();
    expect(store.channelsState()).toEqual({
      status: 'ready',
      data: [],
      stale: false,
    });
  });
  it('restores the selected channel cache immediately and refreshes it in the background', () => {
    const { store, api, message } = createStore();
    vi.advanceTimersByTime(1);
    const secondMessage = {
      ...message,
      id: 2,
      channelId: 2,
      content: 'Second channel',
    };
    api.getMessages.mockReturnValueOnce(
      of({ serverNow: new Date().toISOString(), messages: [secondMessage] }),
    );
    store.selectChannel(2);
    vi.advanceTimersByTime(1);
    expect(store.messagesState()).toMatchObject({ data: [secondMessage] });

    const response = new Subject<MessagesResponse>();
    api.getMessages.mockReturnValue(response);
    store.selectChannel(1);
    expect(store.messagesState()).toEqual({
      status: 'ready',
      data: [message],
      stale: false,
    });
    vi.advanceTimersByTime(1);
    expect(response.observed).toBe(true);
    expect(store.messagesState()).toMatchObject({ data: [message] });

    response.next({ serverNow: new Date().toISOString(), messages: [] });
    expect(store.messagesState()).toMatchObject({ status: 'ready', data: [] });
  });

  it('restores an empty channel without returning to the loading state', () => {
    const { store, api } = createStore();
    vi.advanceTimersByTime(1);
    api.getMessages.mockReturnValue(
      of({ serverNow: new Date().toISOString(), messages: [] }),
    );
    store.selectChannel(2);
    vi.advanceTimersByTime(1);
    store.selectChannel(1);
    store.selectChannel(2);
    expect(store.messagesState()).toEqual({
      status: 'ready',
      data: [],
      stale: false,
    });
  });

  it('keeps the restored cache visible when its background refresh fails', () => {
    const { store, api, message } = createStore();
    vi.advanceTimersByTime(1);
    store.selectChannel(2);
    api.getMessages.mockImplementation(() =>
      throwError(() => new Error('Offline')),
    );
    store.selectChannel(1);
    vi.advanceTimersByTime(1);
    expect(store.messagesState()).toEqual({
      status: 'ready',
      data: [message],
      stale: true,
    });
  });

  it('does not restore messages that expired while another channel was selected', () => {
    const { store, api } = createStore();
    vi.advanceTimersByTime(1);
    api.getMessages.mockReturnValue(new Subject<MessagesResponse>());
    store.selectChannel(2);
    vi.advanceTimersByTime(2500);
    store.selectChannel(1);
    expect(store.messagesState()).toEqual({
      status: 'ready',
      data: [],
      stale: false,
    });
  });

  it('discards cached messages when their channel is removed', () => {
    const { store, api } = createStore();
    vi.advanceTimersByTime(1);
    api.getChannels.mockReturnValue(
      of({ serverNow: new Date().toISOString(), channels: [] }),
    );
    store.refresh();
    expect(store.selectedChannelId()).toBeNull();
    api.getMessages.mockReturnValue(new Subject<MessagesResponse>());
    store.selectChannel(1);
    expect(store.messagesState()).toEqual({ status: 'loading' });
  });

  it('replaces an expired preview with the latest remaining active cached message', () => {
    const { store, api, message } = createStore();
    const older = {
      ...message,
      id: 2,
      content: 'Older active message',
      createdAt: new Date(Date.now() - 10_000).toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    api.getMessages.mockReturnValue(
      of({ serverNow: new Date().toISOString(), messages: [older, message] }),
    );
    vi.advanceTimersByTime(2001);
    expect(store.selectedChannel()).toMatchObject({
      latestMessage: older,
      previewUnavailable: false,
    });
    expect(store.messagesState()).toMatchObject({ data: [older] });
  });

  it('shows an unknown preview instead of declaring an unvisited channel empty', () => {
    const { store, api, message } = createStore();
    api.getChannels.mockReturnValue(
      of({
        serverNow: new Date().toISOString(),
        channels: [
          { id: 1, name: 'First', latestMessage: null, unreadCount: 0 },
          {
            id: 2,
            name: 'Unvisited',
            latestMessage: { ...message, channelId: 2 },
            unreadCount: 1,
          },
        ],
      }),
    );
    api.getMessages.mockReturnValue(
      of({ serverNow: new Date().toISOString(), messages: [] }),
    );
    vi.advanceTimersByTime(2001);
    const state = store.channelsState();
    expect(state.status === 'ready' && state.data[1]).toMatchObject({
      latestMessage: null,
      previewUnavailable: true,
    });
    expect(store.selectedChannelId()).toBe(1);
  });

  it('confirms an empty preview when all known cached messages have expired', () => {
    const { store } = createStore();
    vi.advanceTimersByTime(2001);
    expect(store.selectedChannel()).toMatchObject({
      latestMessage: null,
      previewUnavailable: false,
    });
  });

  it('updates the preview of a cached channel while another channel is selected', () => {
    const { store, api, message } = createStore();
    const older = {
      ...message,
      id: 2,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    api.getMessages.mockReturnValueOnce(
      of({ serverNow: new Date().toISOString(), messages: [older, message] }),
    );
    vi.advanceTimersByTime(1);
    store.selectChannel(2);
    vi.advanceTimersByTime(2000);
    const state = store.channelsState();
    expect(state.status === 'ready' && state.data[0]).toMatchObject({
      latestMessage: older,
      previewUnavailable: false,
    });
  });

  it('does not restore removed cached messages after a backwards clock correction', () => {
    const { store, api } = createStore();
    const start = Date.now();
    api.clock = new ServerClock(() => Date.now() - start);
    api.clock.synchronize(new Date(start).toISOString(), 0);
    vi.advanceTimersByTime(2001);
    expect(store.messagesState()).toMatchObject({ data: [] });
    api.getMessages.mockReturnValue(new Subject<MessagesResponse>());
    store.selectChannel(2);
    api.clock.synchronize(new Date(start + 1000).toISOString(), 2001);
    store.selectChannel(1);
    expect(store.messagesState()).toMatchObject({
      status: 'ready',
      data: [],
    });
  });

  it('releases polling and expiration timers on destroy', () => {
    createStore();
    vi.advanceTimersByTime(1);
    injector?.destroy();
    injector = undefined;
    expect(vi.getTimerCount()).toBe(0);
  });
});
