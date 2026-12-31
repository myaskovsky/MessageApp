import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getExpirationDelay,
  isActive,
  MAX_TIMER_DELAY,
  ServerClock,
} from './expiration';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('message expiration', () => {
  it('treats the exact expiration time as expired', () => {
    const message = { expiresAt: '2026-12-31T10:00:00.000Z' };
    const expiration = Date.parse(message.expiresAt);
    expect(isActive(message, expiration - 1)).toBe(true);
    expect(isActive(message, expiration)).toBe(false);
    expect(isActive(message, expiration + 1)).toBe(false);
  });

  it('chooses the nearest deadline and handles empty lists', () => {
    expect(
      getExpirationDelay(
        [
          { expiresAt: '2026-12-31T10:00:02.000Z' },
          { expiresAt: '2026-12-31T10:00:01.000Z' },
        ],
        Date.parse('2026-12-31T10:00:00.000Z'),
      ),
    ).toBe(1000);
    expect(getExpirationDelay([], Date.now())).toBeNull();
  });

  it('caps long-lived timers instead of overflowing setTimeout', () => {
    const now = Date.parse('2026-12-31T10:00:00.000Z');
    const messages = [
      { expiresAt: new Date(now + 60 * 86_400_000).toISOString() },
    ];
    expect(getExpirationDelay(messages, now)).toBe(MAX_TIMER_DELAY);
    expect(getExpirationDelay(messages, now + MAX_TIMER_DELAY)).toBe(
      MAX_TIMER_DELAY,
    );
    expect(getExpirationDelay(messages, now + 59 * 86_400_000)).toBe(
      86_400_000,
    );
  });

  it('uses server time with half the measured round-trip delay', () => {
    let elapsed = 200;
    const clock = new ServerClock(() => elapsed);
    const serverNow = '2026-12-31T10:00:00.000Z';
    clock.synchronize(serverNow, 100);
    expect(clock.now()).toBe(Date.parse(serverNow) + 50);
    elapsed += 1000;
    expect(clock.now()).toBe(Date.parse(serverNow) + 1050);
  });

  it('ignores local wall-clock changes after synchronizing', () => {
    let elapsed = 0;
    const clock = new ServerClock(() => elapsed);
    clock.synchronize('2026-12-31T10:00:00.000Z', 0);
    vi.spyOn(Date, 'now').mockReturnValue(0);
    elapsed = 5000;
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:05.000Z'));
  });

  it('ignores a response from a request older than the accepted sample', () => {
    let elapsed = 0;
    const clock = new ServerClock(() => elapsed);
    clock.synchronize('2026-12-31T10:00:00.000Z', 0);
    elapsed = 2000;
    clock.synchronize('2026-12-31T10:00:02.000Z', 2000);
    elapsed = 2100;
    clock.synchronize('2026-12-31T10:00:01.000Z', 1000);
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:02.100Z'));
  });

  it('does not replace a recent low-latency sample with a slower one', () => {
    let elapsed = 0;
    const clock = new ServerClock(() => elapsed);
    clock.synchronize('2026-12-31T10:00:00.000Z', 0);
    elapsed = 8000;
    clock.synchronize('2026-12-31T10:00:08.000Z', 1000);
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:08.000Z'));
  });

  it('corrects an overestimated first sample with a newer faster response', () => {
    let elapsed = 8000;
    const clock = new ServerClock(() => elapsed);
    clock.synchronize('2026-12-31T10:00:08.000Z', 0);
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:12.000Z'));
    elapsed = 9000;
    clock.synchronize('2026-12-31T10:00:09.000Z', 9000);
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:09.000Z'));
    expect(
      isActive({ expiresAt: '2026-12-31T10:00:10.000Z' }, clock.now()),
    ).toBe(true);
  });

  it('replaces an aged sample even when the network becomes slower', () => {
    let elapsed = 0;
    const clock = new ServerClock(() => elapsed);
    clock.synchronize('2026-12-31T10:00:00.000Z', 0);
    elapsed = 31_000;
    clock.synchronize('2026-12-31T10:00:40.000Z', 30_800);
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:40.100Z'));
  });

  it('rejects invalid timestamps without changing the accepted sample', () => {
    let elapsed = 0;
    const clock = new ServerClock(() => elapsed);
    clock.synchronize('2026-12-31T10:00:00.000Z', 0);
    elapsed = 2000;
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:02.000Z'));
    expect(() => clock.synchronize('invalid', elapsed)).toThrow(
      'Invalid server time',
    );
    expect(clock.now()).toBe(Date.parse('2026-12-31T10:00:02.000Z'));
  });
});
