import { DatePipe } from '@angular/common';
import { Component, effect, input, signal } from '@angular/core';
import type { Message } from './models';

@Component({
  selector: 'app-message',
  imports: [DatePipe],
  template: `
    <article class="message">
      <header class="message-meta">
        <time [attr.datetime]="message().createdAt">
          {{ message().createdAt | date: 'MMM d, HH:mm:ss' }}
        </time>
        <span>
          Expires
          <time [attr.datetime]="message().expiresAt">
            {{ message().expiresAt | date: 'MMM d, HH:mm:ss' }}
          </time>
        </span>
      </header>
      @if (message().type === 'text') {
        <p class="message-text">{{ message().content }}</p>
      } @else if (imageFailed()) {
        <p class="image-fallback" role="status">
          Image could not be displayed.
        </p>
      } @else {
        <img
          class="message-image"
          [src]="message().content"
          [alt]="'Image in message ' + message().id"
          (error)="imageFailed.set(true)"
        />
      }
    </article>
  `,
})
export class MessageComponent {
  readonly message = input.required<Message>();
  readonly imageFailed = signal(false);
  private imageContent: string | undefined;

  constructor() {
    effect(() => {
      const content = this.message().content;
      if (content !== this.imageContent) {
        this.imageContent = content;
        this.imageFailed.set(false);
      }
    });
  }
}
