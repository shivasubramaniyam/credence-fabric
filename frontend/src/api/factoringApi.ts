import type {
  ApiHealth,
  ApiResponseMeta,
  CollectionName,
  OrgMSP,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmitInvoicePayload,
  TransactionLogEntry,
} from '../types/factoring';

const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string;

  constructor(message: string, status: number, code: string, requestId?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

interface ApiEnvelope<T> {
  success: boolean;
  meta?: ApiResponseMeta;
  data?: T;
  error?: {
    code?: string;
    message?: string;
    requestId?: string;
    details?: unknown;
  };
}

async function requestJson<T>(
  path: string,
  orgMSP: OrgMSP,
  init: RequestInit = {},
): Promise<{ data: T; meta?: ApiResponseMeta }> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      'x-org-msp': orgMSP,
      ...(init.headers ?? {}),
    },
  });

  const payload = (await response.json()) as ApiEnvelope<T>;
  if (!response.ok || !payload.success || payload.data === undefined) {
    throw new ApiClientError(
      payload.error?.message ?? `Request failed (${response.status})`,
      response.status,
      payload.error?.code ?? 'REQUEST_FAILED',
      payload.error?.requestId,
    );
  }

  return { data: payload.data, meta: payload.meta };
}

export const factoringApi = {
  async getHealth(): Promise<ApiHealth> {
    const response = await fetch(`${API_BASE_URL}/health`);
    if (!response.ok) {
      throw new ApiClientError('API health check failed', response.status, 'HEALTH_FAILED');
    }
    return (await response.json()) as ApiHealth;
  },

  getPublicInvoices(orgMSP: OrgMSP) {
    return requestJson<PublicInvoiceRecord[]>('/api/invoices/public', orgMSP);
  },

  getPrivateInvoice(orgMSP: OrgMSP, collection: CollectionName, invoiceHash: string) {
    return requestJson<PrivateInvoiceDetails>(
      `/api/invoices/private/${collection}/${invoiceHash}`,
      orgMSP,
    );
  },

  submitInvoice(orgMSP: OrgMSP, body: SubmitInvoicePayload) {
    return requestJson<{ invoiceHash: string }>('/api/invoices', orgMSP, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  financeInvoice(orgMSP: OrgMSP, invoiceHash: string) {
    return requestJson<{ invoiceHash: string; financedBy: OrgMSP }>(
      `/api/invoices/${invoiceHash}/finance`,
      orgMSP,
      { method: 'POST' },
    );
  },

  rejectInvoice(orgMSP: OrgMSP, invoiceHash: string, reason: string) {
    return requestJson<{ invoiceHash: string; rejectedBy: OrgMSP; reason: string }>(
      `/api/invoices/${invoiceHash}/reject`,
      orgMSP,
      { method: 'POST', body: JSON.stringify({ reason }) },
    );
  },

  settleInvoice(orgMSP: OrgMSP, invoiceHash: string) {
    return requestJson<{ invoiceHash: string; settledBy: OrgMSP }>(
      `/api/invoices/${invoiceHash}/settle`,
      orgMSP,
      { method: 'POST' },
    );
  },

  getTransactionLogs(orgMSP: OrgMSP, limit = 30) {
    return requestJson<TransactionLogEntry[]>(`/api/transactions?limit=${limit}`, orgMSP);
  },
};
