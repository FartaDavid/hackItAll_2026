import { errorsByStatus } from '@origin/shared'
import type { ErrorCode } from '@origin/shared'

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: number

  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
    this.status = Number(Object.entries(errorsByStatus)
      .find(([, codes]) => codes.some(candidate => candidate === code))?.[0] ?? 500)
  }
}
