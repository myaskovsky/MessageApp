import { Component, inject } from '@angular/core';
import { ChannelsStore } from './channels.store';
import { MessageComponent } from './message.component';

@Component({
  selector: 'app-root',
  imports: [MessageComponent],
  providers: [ChannelsStore],
  templateUrl: './app.component.html',
})
export class AppComponent {
  readonly store = inject(ChannelsStore);
}
