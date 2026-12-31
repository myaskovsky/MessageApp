export interface Message {
  id: number;
  channelId: number;
  type: 'text' | 'image';
  content: string;
  createdAt: string;
  expiresAt: string;
}

export interface Channel {
  id: number;
  name: string;
  latestMessage: Message | null;
  unreadCount: number;
}

export interface ChannelView extends Channel {
  previewUnavailable: boolean;
}

export interface ChannelsResponse {
  serverNow: string;
  channels: Channel[];
}

export interface MessagesResponse {
  serverNow: string;
  messages: Message[];
}

export type LoadState<T> =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: T; stale: boolean };
