export class StreamingSecretRedactor {
  push(value: string | Buffer): string;
  finish(): string;
}
export class WithheldOutputStream {
  push(value: string | Buffer): string;
  finish(): string;
}
export class WorkerProtocolSanitizer {
  sanitize<T>(event: T): T;
}
export interface WorkerFailureDiagnostic {
  type: 'provider_transport_failure' | 'provider_response_failure' | 'provider_protocol_failure';
  errorName?: string;
  errorCode?: string;
  httpStatus?: number;
  configuredTransport?: 'auto' | 'sse' | 'websocket';
  fallbackTransport?: 'auto' | 'sse' | 'websocket';
  eventsEmitted?: boolean;
}
/** Observational only: never used to grant or alter retry eligibility. */
export interface CodexTerminalObservation {
  origin: 'setup' | 'request' | 'http' | 'stream';
  errorName?: string;
  errorCode?: string;
  httpStatus?: number;
  actualTransport?: 'sse' | 'websocket';
  requestStartedAtMs?: number;
  /** Absent when no actual response/error/event receipt boundary was observed. */
  failureReceivedAtMs?: number;
}
export interface WorkerFailureDiagnostics {
  schemaVersion: 1;
  stage: 'assistant_terminal';
  structuredMetadata: 'present' | 'unavailable';
  errorName?: string;
  errorCode?: string;
  httpStatus?: number;
  /** Monotonic exclusion retained even when diagnostic display history is bounded. */
  retryExcluded?: true;
  /** Present only when actually supplied; never inferred from host dependencies. */
  sdkVersion?: string;
  diagnostics: WorkerFailureDiagnostic[];
  terminalObservation?: CodexTerminalObservation;
}
export function projectWorkerFailureDiagnostics(message: unknown): WorkerFailureDiagnostics | undefined;
export function sanitizeWorkerFailureDiagnostics(value: unknown): WorkerFailureDiagnostics | undefined;
export function redactCompleteText(value: string): string;
export function sanitizeWorkerValue<T>(value: T): T;
export function sanitizeWorkerText(value: string): string;
