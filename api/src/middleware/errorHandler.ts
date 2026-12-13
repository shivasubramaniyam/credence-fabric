import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { AppError, NotFoundError } from '../utils/errors';
import { logger } from '../utils/logger';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.requestId ?? 'unknown';
  const activeLogger = req.txLogger ?? logger.child({ requestId });

  const appErr =
    err instanceof AppError
      ? err
      : new AppError(
          err instanceof Error ? err.message : 'An unexpected error occurred',
          500,
          'INTERNAL_ERROR',
          undefined,
          false,
        );

  activeLogger.error('Request failed', {
    errorCode: appErr.code,
    statusCode: appErr.statusCode,
    errorMessage: appErr.message,
    isOperational: appErr.isOperational,
    ...(env.nodeEnv !== 'production' && appErr.details !== undefined
      ? { details: appErr.details }
      : {}),
  });

  res.status(appErr.statusCode).json({
    success: false,
    error: {
      code: appErr.code,
      message: appErr.message,
      requestId,
      ...(env.nodeEnv !== 'production' && appErr.details !== undefined
        ? { details: appErr.details }
        : {}),
    },
  });
}
