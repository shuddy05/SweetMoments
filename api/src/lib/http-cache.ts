import crypto from "node:crypto";
import type { Request, Response } from "express";

export const CATALOGUE_CACHE_CONTROL =
  "public, s-maxage=60, stale-while-revalidate=300";

export function computeEtag(payload: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(payload)
    .digest("base64url")
    .slice(0, 27);
  return `"${digest}"`;
}

function stripWeakPrefix(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("W/") ? trimmed.slice(2).trim() : trimmed;
}

export function matchesIfNoneMatch(
  ifNoneMatchHeader: string | undefined,
  etag: string,
): boolean {
  if (!ifNoneMatchHeader) {
    return false;
  }

  const normalizedTarget = stripWeakPrefix(etag);
  return ifNoneMatchHeader
    .split(",")
    .map((part) => part.trim())
    .some((candidate) => {
      if (candidate === "*") {
        return true;
      }
      return stripWeakPrefix(candidate) === normalizedTarget;
    });
}

export function sendCachedJson(
  req: Request,
  res: Response,
  body: unknown,
): void {
  const json = JSON.stringify(body);
  const etag = computeEtag(json);

  res.setHeader("Cache-Control", CATALOGUE_CACHE_CONTROL);
  res.setHeader("ETag", etag);

  if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
    res.status(304).end();
    return;
  }

  res.status(200).type("application/json").send(json);
}
