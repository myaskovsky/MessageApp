import { NEVER, of, Subject, switchMap, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { poll } from './polling';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('polling', () => {
  it('loads immediately and retries after request errors', () => {
    const load = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('Offline')))
      .mockReturnValue(of('back online'));
    const receive = vi.fn();
    const subscription = poll(load).subscribe(receive);
    vi.advanceTimersByTime(0);
    expect(receive).toHaveBeenLastCalledWith({ status: 'error' });
    vi.advanceTimersByTime(5000);
    expect(receive).toHaveBeenLastCalledWith({
      status: 'success',
      data: 'back online',
    });
    subscription.unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not overlap requests and recovers from a timeout', () => {
    const load = vi
      .fn()
      .mockReturnValueOnce(NEVER)
      .mockReturnValue(of('recovered'));
    const receive = vi.fn();
    const subscription = poll(load).subscribe(receive);
    vi.advanceTimersByTime(9999);
    expect(load).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(receive).toHaveBeenCalledWith({ status: 'error' });
    vi.advanceTimersByTime(5000);
    expect(load.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(receive).toHaveBeenLastCalledWith({
      status: 'success',
      data: 'recovered',
    });
    subscription.unsubscribe();
  });

  it('supports manual refresh without overlapping an active request', () => {
    const refresh = new Subject<void>();
    const response = new Subject<string>();
    const load = vi.fn(() => response);
    const subscription = poll(load, refresh).subscribe();
    vi.advanceTimersByTime(0);
    refresh.next();
    expect(load).toHaveBeenCalledOnce();
    response.next('done');
    response.complete();
    refresh.next();
    expect(load).toHaveBeenCalledTimes(2);
    subscription.unsubscribe();
  });

  it('cancels the previous channel and ignores its late result', () => {
    const channel = new Subject<number>();
    const firstResponse = new Subject<string>();
    const receive = vi.fn();
    const subscription = channel
      .pipe(
        switchMap((id) =>
          poll(() => (id === 1 ? firstResponse : of('second channel'))),
        ),
      )
      .subscribe(receive);
    channel.next(1);
    vi.advanceTimersByTime(0);
    expect(firstResponse.observed).toBe(true);
    channel.next(2);
    expect(firstResponse.observed).toBe(false);
    vi.advanceTimersByTime(0);
    firstResponse.next('stale first channel');
    expect(receive).toHaveBeenCalledExactlyOnceWith({
      status: 'success',
      data: 'second channel',
    });
    subscription.unsubscribe();
  });
});
