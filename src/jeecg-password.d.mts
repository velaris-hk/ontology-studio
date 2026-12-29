export class PasswordLoginError extends Error {
  status: number
  constructor(status: number, message: string)
}
export function createPasswordLogin(issuer: string, tenant: number, request?: typeof fetch): {
  captcha(): Promise<{ checkKey: string; image: string }>
  login(input: unknown): Promise<string>
  revoke(token: string): Promise<void>
}
