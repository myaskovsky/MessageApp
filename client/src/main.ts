import { provideHttpClient } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';

bootstrapApplication(AppComponent, {
  providers: [provideHttpClient()],
}).catch(() => {
  const root = document.querySelector('app-root');
  if (root) {
    root.textContent =
      'Unable to start the application. Please reload the page.';
  }
});
