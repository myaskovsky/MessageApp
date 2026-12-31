import { DOCUMENT } from '@angular/common';
import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, filter, fromEvent, merge, Subject, switchMap } from 'rxjs';
import { ChannelsApi } from './channels-api.service';
import { getExpirationDelay, isActive } from './expiration';
import type { ChannelView, LoadState, Message } from './models';
import { poll } from './polling';
import type { PollResult } from './polling';

function applyResult<T>(previous: LoadState<T>, result: PollResult<T>) {
  if (result.status === 'success') {
    return { status: 'ready', data: result.data, stale: false } as const;
  }

  return previous.status === 'ready'
    ? { ...previous, stale: true }
    : ({ status: 'error' } as const);
}

@Injectable()
export class ChannelsStore {
  private readonly api = inject(ChannelsApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly channelSelection = new Subject<number | null>();
  private readonly refreshRequests = new Subject<void>();
  private readonly messagesCache = new Map<number, Message[]>();
  private expirationTimer: ReturnType<typeof setTimeout> | undefined;

  readonly channelsState = signal<LoadState<ChannelView[]>>({
    status: 'loading',
  });
  readonly messagesState = signal<LoadState<Message[]>>({ status: 'loading' });
  readonly selectedChannelId = signal<number | null>(null);
  readonly selectedChannel = computed(() => {
    const state = this.channelsState();
    return state.status === 'ready'
      ? state.data.find((channel) => channel.id === this.selectedChannelId())
      : undefined;
  });

  constructor() {
    this.channelSelection
      .pipe(
        switchMap((channelId) =>
          channelId === null
            ? EMPTY
            : poll(() => this.api.getMessages(channelId), this.refreshRequests),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        const messagesResult: PollResult<Message[]> =
          result.status === 'success'
            ? { status: 'success', data: result.data.messages }
            : result;
        const channelId = this.selectedChannelId();
        if (channelId !== null && messagesResult.status === 'success') {
          this.messagesCache.set(channelId, messagesResult.data);
        }
        this.messagesState.update((state) =>
          applyResult(state, messagesResult),
        );
        this.updateExpiration();
      });

    poll(() => this.api.getChannels(), this.refreshRequests)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        const channelsResult: PollResult<ChannelView[]> =
          result.status === 'success'
            ? {
                status: 'success',
                data: result.data.channels.map((channel) => ({
                  ...channel,
                  previewUnavailable: false,
                })),
              }
            : result;
        this.channelsState.update((state) =>
          applyResult(state, channelsResult),
        );
        this.updateExpiration();

        if (
          result.status === 'success' &&
          !result.data.channels.some(
            (channel) => channel.id === this.selectedChannelId(),
          )
        ) {
          this.selectChannel(result.data.channels[0]?.id ?? null);
        }

        if (result.status === 'success') {
          const channelIds = new Set(
            result.data.channels.map((channel) => channel.id),
          );
          for (const channelId of this.messagesCache.keys()) {
            if (!channelIds.has(channelId)) {
              this.messagesCache.delete(channelId);
            }
          }
        }
      });

    const window = this.document.defaultView;

    if (window) {
      merge(
        fromEvent(this.document, 'visibilitychange').pipe(
          filter(() => this.document.visibilityState === 'visible'),
        ),
        fromEvent(window, 'pageshow'),
      )
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.refresh());
    }

    this.destroyRef.onDestroy(() => {
      clearTimeout(this.expirationTimer);
      this.channelSelection.complete();
      this.refreshRequests.complete();
    });
  }

  selectChannel(channelId: number | null) {
    if (channelId === this.selectedChannelId()) {
      return;
    }

    this.selectedChannelId.set(channelId);
    const cached =
      channelId === null ? undefined : this.messagesCache.get(channelId);
    const now = this.api.clock.now();
    this.messagesState.set(
      cached
        ? {
            status: 'ready',
            data: cached.filter((message) => isActive(message, now)),
            stale: false,
          }
        : { status: 'loading' },
    );
    this.channelSelection.next(channelId);
    this.updateExpiration();
  }

  refresh() {
    this.updateExpiration();
    this.refreshRequests.next();
  }

  private updateExpiration() {
    clearTimeout(this.expirationTimer);
    const now = this.api.clock.now();
    const expirations: Message[] = [];
    for (const [channelId, messages] of this.messagesCache) {
      this.messagesCache.set(
        channelId,
        messages.filter((message) => isActive(message, now)),
      );
    }

    this.messagesState.update((state) => {
      if (state.status !== 'ready') {
        return state;
      }

      const messages = state.data.filter((message) => isActive(message, now));
      expirations.push(...messages);
      return { ...state, data: messages };
    });

    this.channelsState.update((state) => {
      if (state.status !== 'ready') {
        return state;
      }

      const channels = state.data.map((channel) => {
        if (!channel.latestMessage && !channel.previewUnavailable) {
          return channel;
        }
        if (channel.latestMessage && isActive(channel.latestMessage, now)) {
          expirations.push(channel.latestMessage);
          return channel;
        }

        const cached = this.messagesCache.get(channel.id);
        const latestMessage = cached?.at(-1) ?? null;
        if (latestMessage) {
          expirations.push(latestMessage);
        }
        return {
          ...channel,
          latestMessage,
          previewUnavailable: cached === undefined,
        };
      });
      return { ...state, data: channels };
    });

    const delay = getExpirationDelay(expirations, now);
    if (delay !== null) {
      this.expirationTimer = setTimeout(() => this.updateExpiration(), delay);
    }
  }
}
