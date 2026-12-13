import { CUSTOM_ELEMENTS_SCHEMA, Component, signal } from '@angular/core';
import { hasHist } from './charts';
import { histogramSpec, lineSpec } from './spec';

@Component({
  selector: 'app-root',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './app.html',
})
export class App {
  readonly hasHist = hasHist;
  readonly histogramSpec = histogramSpec;
  readonly spec = signal<object>(lineSpec);
  readonly shown = signal(true);
  readonly last = signal('-');

  onHover(event: Event): void {
    this.last.set(String((event as CustomEvent<{ index: number }>).detail.index));
  }

  updateTitle(): void {
    this.spec.set({ ...lineSpec, title: 'Updated' });
  }

  toggle(): void {
    this.shown.update((s) => !s);
  }
}
