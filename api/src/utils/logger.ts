import type { OrgMSP, TransactionLogEntry } from '../types/invoice';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const MAX_RECENT_LOGS = 200;

export interface LogContext {
  requestId?: string | undefined;
  orgMSP?: OrgMSP | undefined;
  action?: string | undefined;
  fabricTxId?: string | undefined;
  durationMs?: number | undefined;
  statusCode?: number | undefined;
  [key: string]: unknown;
}

class StructuredLogger {
  private readonly minLevel: LogLevel;
  private readonly baseContext: LogContext;
  private readonly recentTxLogs: TransactionLogEntry[];

  constructor(
    minLevel: LogLevel = 'info',
    baseContext: LogContext = {},
    sharedBuffer?: TransactionLogEntry[],
  ) {
    this.minLevel = minLevel;
    this.baseContext = baseContext;
    this.recentTxLogs = sharedBuffer ?? [];
  }

  public child(context: LogContext): StructuredLogger {
    return new StructuredLogger(
      this.minLevel,
      { ...this.baseContext, ...context },
      this.recentTxLogs,
    );
  }

  public debug(message: string, meta?: Record<string, unknown>): void {
    this.write('debug', message, meta);
  }

  public info(message: string, meta?: Record<string, unknown>): void {
    this.write('info', message, meta);
  }

  public warn(message: string, meta?: Record<string, unknown>): void {
    this.write('warn', message, meta);
  }

  public error(message: string, meta?: Record<string, unknown>): void {
    this.write('error', message, meta);
  }

  public getRecentTransactionLogs(limit = 50): TransactionLogEntry[] {
    return this.recentTxLogs.slice(-limit).reverse();
  }

  private write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.minLevel]) {
      return;
    }

    const merged = { ...this.baseContext, ...meta };
    const timestamp = new Date().toISOString();
    const record = {
      timestamp,
      level,
      message,
      ...merged,
    };

    if (merged.requestId && (level === 'info' || level === 'warn' || level === 'error')) {
      const entry: TransactionLogEntry = {
        timestamp,
        level,
        requestId: String(merged.requestId),
        orgMSP: merged.orgMSP,
        action: typeof merged.action === 'string' ? merged.action : undefined,
        fabricTxId: typeof merged.fabricTxId === 'string' ? merged.fabricTxId : undefined,
        durationMs: typeof merged.durationMs === 'number' ? merged.durationMs : undefined,
        statusCode: typeof merged.statusCode === 'number' ? merged.statusCode : undefined,
        message,
        meta,
      };
      this.recentTxLogs.push(entry);
      if (this.recentTxLogs.length > MAX_RECENT_LOGS) {
        this.recentTxLogs.shift();
      }
    }

    const line = JSON.stringify(record);
    if (level === 'error') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  }
}

export const logger = new StructuredLogger(
  (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info',
);

export type Logger = StructuredLogger;
