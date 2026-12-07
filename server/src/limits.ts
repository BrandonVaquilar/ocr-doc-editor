/**
 * Keeps one visitor (or everyone together) from tying the server up: a
 * token bucket and a daily cap per visitor, a daily cap for the whole
 * service, and one line read at a time with a short queue. A request is one
 * line (about 3 s of the server's time). Visitors are keys (the address
 * Cloudflare reports) held in memory only.
 */
export interface LimitOptions {
  /** Requests a visitor can make at once… */
  burst: number;
  /** …and per minute after that. */
  perMinute: number;
  perVisitorPerDay: number;
  perDay: number;
  /** Lines waiting while one is read; more are turned away as busy. */
  queue: number;
  /** Visitors remembered at most (the oldest are forgotten). */
  maxVisitors: number;
  now?: () => number;
}

/** A page of a list is 20–40 lines; the server reads about 20 a minute in all. */
export const DEFAULT_LIMITS: LimitOptions = { burst: 40, perMinute: 20, perVisitorPerDay: 400, perDay: 3000, queue: 6, maxVisitors: 10_000 };

export type Verdict = { ok: true } | { ok: false; status: 429 | 503; retryAfter: number; reason: string };

export function createLimits(o: LimitOptions = DEFAULT_LIMITS) {
  const now = o.now ?? Date.now;
  const visitors = new Map<string, { tokens: number; at: number; day: string; today: number }>();
  let day = "", today = 0;
  const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

  /** Whether this visitor may make a request now; counts it if so. */
  function admit(key: string): Verdict {
    const t = now(), d = dayOf(t);
    if (d !== day) (day = d), (today = 0);
    let v = visitors.get(key);
    if (!v) {
      if (visitors.size >= o.maxVisitors) visitors.delete(visitors.keys().next().value!);
      v = { tokens: o.burst, at: t, day: d, today: 0 };
    }
    visitors.delete(key);
    visitors.set(key, v); // most recent last
    if (v.day !== d) (v.day = d), (v.today = 0);
    v.tokens = Math.min(o.burst, v.tokens + ((t - v.at) / 60_000) * o.perMinute);
    v.at = t;
    const untilMidnight = Math.ceil((Date.parse(`${d}T00:00:00Z`) + 86_400_000 - t) / 1000);
    if (today >= o.perDay) return { ok: false, status: 503, retryAfter: untilMidnight, reason: "daily limit" };
    if (v.today >= o.perVisitorPerDay) return { ok: false, status: 429, retryAfter: untilMidnight, reason: "daily limit" };
    if (v.tokens < 1) return { ok: false, status: 429, retryAfter: Math.ceil(((1 - v.tokens) / o.perMinute) * 60), reason: "too many requests" };
    v.tokens -= 1;
    v.today++;
    today++;
    return { ok: true };
  }

  // One job at a time; a few waiting.
  let running = false;
  const waiting: (() => void)[] = [];
  /** Runs `job` when it's its turn, or refuses at once if the queue is full. */
  async function run<T>(job: () => Promise<T>): Promise<T | "busy"> {
    if (running) {
      if (waiting.length >= o.queue) return "busy";
      await new Promise<void>((go) => waiting.push(go));
    }
    running = true;
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running = false;
    }
  }

  return { admit, run, get visitors() { return visitors.size; } };
}
