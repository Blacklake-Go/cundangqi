export function verificationPath(path: string, passwordOnly: boolean) {
  const entry = passwordOnly ? '/look-login?confirm=1' : '/look-login/mfa?stepUp=1'
  return entry + '&redirect=' + encodeURIComponent(path)
}
