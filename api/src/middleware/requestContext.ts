import * as crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { OrgMSP } from '../types/invoice';
import { UnauthorizedOrgError } from '../utils/errors';
import { logger, type Logger } from '../utils/logger';

const VALID_ORGS = new Set<OrgMSP>(['Org1MSP', 'Org2MSP', 'Org3MSP']);

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      orgMSP: OrgMSP;
      txLogger: Logger;
    }
  }
}

export function resolveOrgMSP(rawHeader: string | string[] | undefined): OrgMSP {
  const candidate = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const normalized = (candidate ?? 'Org1MSP').trim() as OrgMSP;
  if (!VALID_ORGS.has(normalized)) {
    throw new UnauthorizedOrgError(
      `Unsupported x-org-msp header "${normalized}". Expected Org1MSP, Org2MSP, or Org3MSP.`,
    );
  }
  return normalized;
}

export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const startTime = Date.now();
  const incomingId = req.header('x-request-id');
  const requestId = incomingId && incomingId.trim().length > 0
    ? incomingId.trim()
    : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  let orgMSP: OrgMSP = 'Org1MSP';
  try {
    orgMSP = resolveOrgMSP(req.headers['x-org-msp']);
  } catch (err) {
    req.txLogger = logger.child({ requestId, method: req.method, path: req.originalUrl });
    next(err);
    return;
  }

  req.orgMSP = orgMSP;
  req.txLogger = logger.child({
    requestId,
    orgMSP,
    method: req.method,
    path: req.originalUrl,
  });

  req.txLogger.debug('Incoming API request');

  res.on('finish', () => {
    const durationMs = Date.now() - startTime;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    req.txLogger[level]('HTTP transaction completed', {
      statusCode: res.statusCode,
      durationMs,
    });
  });

  next();
}
