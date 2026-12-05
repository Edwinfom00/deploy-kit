export const EXIT_CODES = {
  success: 0,
  failure: 1,
  invalidInput: 2,
  approvalRequired: 3,
} as const

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES]
