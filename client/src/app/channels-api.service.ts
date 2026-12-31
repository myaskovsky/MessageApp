import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, tap } from 'rxjs';
import { ServerClock } from './expiration';
import type { ChannelsResponse, MessagesResponse } from './models';

const USER_ID = 1;

@Injectable({ providedIn: 'root' })
export class ChannelsApi {
  private readonly http = inject(HttpClient);
  readonly clock = new ServerClock();

  getChannels() {
    return defer(() => {
      const requestedAt = performance.now();
      return this.http
        .get<ChannelsResponse>('/api/channels', {
          params: { userId: USER_ID },
        })
        .pipe(
          tap((response) =>
            this.clock.synchronize(response.serverNow, requestedAt),
          ),
        );
    });
  }

  getMessages(channelId: number) {
    return defer(() => {
      const requestedAt = performance.now();
      return this.http
        .get<MessagesResponse>(`/api/channels/${channelId}/messages`)
        .pipe(
          tap((response) =>
            this.clock.synchronize(response.serverNow, requestedAt),
          ),
        );
    });
  }
}
