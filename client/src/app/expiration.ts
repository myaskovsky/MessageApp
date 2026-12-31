export const MAX_TIMER_DELAY = 2_147_483_647;
const CLOCK_SAMPLE_LIFETIME = 30_000;

export class ServerClock {
  private serverTime: number | null = null;
  private synchronizedAt = 0;
  private requestedAt = -Infinity;
  private roundTripTime = Infinity;

  constructor(private readonly elapsedTime = () => performance.now()) {}

  synchronize(serverNow: string, requestedAt: number) {
    const receivedAt = this.elapsedTime();
    const parsedTime = Date.parse(serverNow);

    if (!Number.isFinite(parsedTime)) {
      throw new Error('Invalid server time');
    }

    const roundTripTime = Math.max(0, receivedAt - requestedAt);
    if (
      requestedAt < this.requestedAt ||
      (roundTripTime > this.roundTripTime &&
        receivedAt - this.synchronizedAt < CLOCK_SAMPLE_LIFETIME)
    ) {
      return;
    }

    this.serverTime = parsedTime + roundTripTime / 2;
    this.synchronizedAt = receivedAt;
    this.requestedAt = requestedAt;
    this.roundTripTime = roundTripTime;
  }

  now() {
    return this.serverTime === null
      ? Date.now()
      : this.serverTime + this.elapsedTime() - this.synchronizedAt;
  }
}

export function isActive(message: { expiresAt: string }, now: number) {
  return Date.parse(message.expiresAt) > now;
}

export function getExpirationDelay(
  messages: readonly { expiresAt: string }[],
  now: number,
) {
  let nearest = Infinity;

  for (const message of messages) {
    nearest = Math.min(nearest, Date.parse(message.expiresAt));
  }

  return Number.isFinite(nearest)
    ? Math.min(MAX_TIMER_DELAY, Math.max(0, Math.ceil(nearest - now)))
    : null;
}
