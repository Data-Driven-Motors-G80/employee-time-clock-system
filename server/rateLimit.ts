import { Request, Response, NextFunction } from "express";

interface Options {
  /** Max attempts allowed per window, per client IP. */
  max: number;
  /** Window length in milliseconds. */
  windowMs: number;
  message: string;
}

/**
 * Minimal in-memory, per-IP rate limiter for sensitive endpoints
 * (passcode lookups, manager login). Good enough for a single-instance
 * deployment; use a shared store (e.g. Redis) if you scale horizontally.
 */
export function rateLimit({ max, windowMs, message }: Options) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || "unknown";
    const now = Date.now();
    const entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    entry.count += 1;
    if (entry.count > max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000).toString());
      return res.status(429).json({ error: message });
    }
    return next();
  };
}
