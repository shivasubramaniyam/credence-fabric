export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    code = 'INTERNAL_ERROR',
    details?: unknown,
    isOperational = true,
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class UnauthorizedOrgError extends AppError {
  constructor(message: string) {
    super(message, 401, 'UNAUTHORIZED_ORG');
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string) {
    super(message, 403, 'FORBIDDEN');
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = 'CONFLICT') {
    super(message, 409, code);
  }
}

export class FabricNetworkError extends AppError {
  constructor(message: string, code = 'FABRIC_NETWORK_ERROR', details?: unknown) {
    super(message, 502, code, details);
  }
}

interface FabricLikeError {
  message?: string;
  code?: number | string;
  details?: Array<{ message?: string; address?: string; mspId?: string }>;
  cause?: unknown;
}

/**
 * Translates Fabric Gateway / gRPC / chaincode errors into structured AppErrors
 * with accurate HTTP status codes while preserving diagnostic details.
 */
export function mapFabricError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  const fabricErr = err as FabricLikeError;
  const detailMessages = Array.isArray(fabricErr?.details)
    ? fabricErr.details.map((d) => d.message).filter((m): m is string => Boolean(m))
    : [];
  const rawMessage = [fabricErr?.message, ...detailMessages].filter(Boolean).join(' | ') || 'Unknown Fabric error';

  if (rawMessage.includes('DOUBLE_FINANCING_BLOCKED')) {
    return new ConflictError(
      'Double financing blocked: this invoice hash is already registered on the ledger.',
      'DOUBLE_FINANCING_BLOCKED',
    );
  }

  if (rawMessage.includes('OVER_FINANCING_BLOCKED')) {
    return new ConflictError(rawMessage, 'OVER_FINANCING_BLOCKED');
  }

  if (rawMessage.includes('BUYER_CONFIRMATION_REQUIRED')) {
    return new ConflictError(
      'Buyer attestation confirmation is required before financing this invoice.',
      'BUYER_CONFIRMATION_REQUIRED',
    );
  }

  if (
    rawMessage.includes('Only Supplier (Org1MSP)') ||
    rawMessage.includes('locked to winning bank')
  ) {
    return new ForbiddenError(rawMessage);
  }

  if (rawMessage.includes('Unsupported bank MSP')) {
    return new ForbiddenError(rawMessage);
  }

  if (
    rawMessage.includes('already financed') ||
    rawMessage.includes('cannot be financed from status') ||
    rawMessage.includes('cannot be rejected from status') ||
    rawMessage.includes('must be FINANCED before settlement') ||
    rawMessage.includes('Quotes can only be submitted') ||
    rawMessage.includes('Cannot accept quote when')
  ) {
    return new ConflictError(rawMessage, 'INVALID_INVOICE_STATE');
  }

  if (
    rawMessage.includes('Rejection reason is required') ||
    rawMessage.includes('Attestation hash is required') ||
    rawMessage.includes('Invalid quote terms') ||
    rawMessage.includes('sharePercent must be')
  ) {
    return new ValidationError(rawMessage);
  }

  if (
    rawMessage.includes('not found') ||
    rawMessage.includes('No private data found') ||
    rawMessage.includes('No quote found')
  ) {
    return new NotFoundError(rawMessage);
  }

  if (
    rawMessage.includes('tx creator does not have read access permission') ||
    rawMessage.includes('GET_PRIVATE_DATA') ||
    rawMessage.includes('private data matching public hash') ||
    rawMessage.includes('access denied')
  ) {
    return new ForbiddenError(
      'Access denied by Private Data Collection policy (memberOnlyRead). Your organization cannot view this collection.',
    );
  }

  if (rawMessage.includes('Invalid invoice_data')) {
    return new ValidationError(rawMessage);
  }

  if (
    rawMessage.includes('UNAVAILABLE') ||
    rawMessage.includes('ECONNREFUSED') ||
    rawMessage.includes('ENOENT') ||
    rawMessage.includes('Connect')
  ) {
    return new FabricNetworkError(
      'Unable to reach the Hyperledger Fabric peer or read organization credentials.',
      'FABRIC_UNAVAILABLE',
      { originalMessage: rawMessage, details: fabricErr?.details },
    );
  }

  return new FabricNetworkError(rawMessage, 'FABRIC_TRANSACTION_FAILED', {
    details: fabricErr?.details,
  });
}
