import {
  catchError,
  defer,
  EMPTY,
  exhaustMap,
  map,
  merge,
  of,
  timeout,
  timer,
} from 'rxjs';
import type { Observable } from 'rxjs';

export type PollResult<T> =
  { status: 'success'; data: T } | { status: 'error' };

export function poll<T>(
  load: () => Observable<T>,
  refresh: Observable<unknown> = EMPTY,
): Observable<PollResult<T>> {
  return merge(timer(0, 5_000), refresh).pipe(
    exhaustMap(() =>
      defer(load).pipe(
        timeout(10_000),
        map((data): PollResult<T> => ({ status: 'success', data })),
        catchError(() => of<PollResult<T>>({ status: 'error' })),
      ),
    ),
  );
}
