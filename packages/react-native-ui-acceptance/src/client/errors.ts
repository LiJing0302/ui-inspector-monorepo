/** Stable codes for the optional, development-only client. */
export type AcceptanceErrorCode = 'INVALID_CONFIG' | 'DISABLED_IN_RELEASE' | 'BUSY' | 'RECEIVER_UNREACHABLE' | 'ADDRESS_REQUIRED' | 'RECEIVER_NOT_READY' | 'INCOMPATIBLE_RECEIVER' | 'CAPTURE_FAILED' | 'UPLOAD_FAILED' | 'UI_HOOK_FAILED';
export class AcceptanceError extends Error {
  constructor(readonly code: AcceptanceErrorCode, message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'AcceptanceError';
  }
}
export const errorMessage = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);
