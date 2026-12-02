import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";

/** A named policy. Each policy yields one or more buckets per request; all of them must have room. */
export type RateLimitPolicy = "login" | "checkout";

const POLICY_KEY = "vendelier:rate-limit";
const MAX_TRACKED_BUCKETS = 50_000;

export const RateLimit = (policy: RateLimitPolicy) => SetMetadata(POLICY_KEY, policy);

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Fixed-window counter held in process memory.
 *
 * It is enough for the single-instance demo. Running several API instances needs a shared store
 * (Redis is in the plan), because every instance would keep its own counters.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private lastSweep = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** Counts one hit against `key`. A rejected hit is counted too, so retries cannot shorten the wait. */
  hit(key: string, max: number, windowMs: number): RateLimitDecision {
    const now = this.now();
    this.sweep(now);
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    return {
      allowed: bucket.count <= max,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  get size() {
    return this.buckets.size;
  }

  private sweep(now: number) {
    if (this.buckets.size < MAX_TRACKED_BUCKETS && now - this.lastSweep < 60_000) {
      return;
    }
    this.lastSweep = now;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
    // Under a flood of unique keys expired entries may not be enough: drop the oldest instead of growing.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size < MAX_TRACKED_BUCKETS) {
        break;
      }
      this.buckets.delete(key);
    }
  }
}

interface Limits {
  max: number;
  windowMs: number;
}

function positiveInteger(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** Limits are read on every request so they can be tuned (and tested) through the environment. */
function limitsFor(policy: RateLimitPolicy): { perClient: Limits; perSubject: Limits } {
  if (policy === "login") {
    const windowMs = positiveInteger("RATE_LIMIT_LOGIN_WINDOW_SECONDS", 15 * 60) * 1000;
    return {
      // One account from anywhere: keyed by email alone so rotating addresses (or forged X-Forwarded-For)
      // cannot multiply the guesses. The trade-off is that someone can lock an account for one window.
      perSubject: { max: positiveInteger("RATE_LIMIT_LOGIN_MAX", 10), windowMs },
      // Every account from one client: stops spraying one password across many accounts.
      perClient: { max: positiveInteger("RATE_LIMIT_LOGIN_CLIENT_MAX", 50), windowMs },
    };
  }
  const windowMs = positiveInteger("RATE_LIMIT_CHECKOUT_WINDOW_SECONDS", 10 * 60) * 1000;
  return {
    perSubject: { max: positiveInteger("RATE_LIMIT_CHECKOUT_MAX", 20), windowMs },
    perClient: { max: positiveInteger("RATE_LIMIT_CHECKOUT_CLIENT_MAX", 60), windowMs },
  };
}

/**
 * Address of the caller. Behind the Next.js proxy (or any reverse proxy) the socket address is the proxy's,
 * so set `API_TRUST_PROXY=true` to use the right-most X-Forwarded-For entry. Entries to its left are
 * client-controlled. Next.js only fills the header when it is missing, so in a deployment the edge proxy must
 * overwrite or append it; otherwise per-client buckets can be dodged (the per-account login bucket still holds).
 * Leave it unset when the API is exposed directly.
 */
export function clientAddress(request: IncomingMessage): string {
  if (process.env.API_TRUST_PROXY === "true") {
    const forwarded = request.headers["x-forwarded-for"];
    const last = (Array.isArray(forwarded) ? forwarded.join(",") : forwarded)?.split(",").at(-1)?.trim();
    if (last) {
      return last.slice(0, 64);
    }
  }
  return request.socket.remoteAddress ?? "unknown";
}

function subjectFor(policy: RateLimitPolicy, request: IncomingMessage & { body?: unknown; params?: Record<string, unknown> }) {
  if (policy === "login") {
    const email = (request.body as { email?: unknown } | undefined)?.email;
    return typeof email === "string" ? email.trim().toLowerCase().slice(0, 254) : "";
  }
  const slug = request.params?.slug;
  return typeof slug === "string" ? slug.toLowerCase().slice(0, 63) : "";
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly limiter = new RateLimiter();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.get<RateLimitPolicy | undefined>(POLICY_KEY, context.getHandler());
    if (!policy || process.env.RATE_LIMIT_DISABLED === "true") {
      return true;
    }
    const http = context.switchToHttp();
    const request = http.getRequest<IncomingMessage & { body?: unknown; params?: Record<string, unknown> }>();
    const client = clientAddress(request);
    const subject = subjectFor(policy, request);
    const limits = limitsFor(policy);

    // Evaluate both buckets so a single request is always counted against each of them.
    const decisions = [
      this.limiter.hit(`${policy}:client:${client}`, limits.perClient.max, limits.perClient.windowMs),
      this.limiter.hit(
        policy === "login" ? `login:account:${subject}` : `checkout:store:${client}:${subject}`,
        limits.perSubject.max,
        limits.perSubject.windowMs,
      ),
    ];
    const blocked = decisions.filter((decision) => !decision.allowed);
    if (blocked.length === 0) {
      return true;
    }
    const retryAfter = Math.max(...blocked.map((decision) => decision.retryAfterSeconds));
    http.getResponse<ServerResponse>().setHeader("Retry-After", String(retryAfter));
    throw new HttpException(
      policy === "login"
        ? "Too many sign-in attempts. Try again later."
        : "Too many checkout attempts. Try again later.",
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
