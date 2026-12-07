/**
 * Remove anything that looks like a credential from text before it is logged
 * or returned to a client (DB URLs with passwords, bearer tokens, API keys).
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(postgres(?:ql)?:\/\/)[^\s'"]+/gi, "$1[redacted]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, "$1[redacted]")
    .replace(/\b(sk|pk|pat|npg|key)[-_][A-Za-z0-9_-]{8,}\b/g, "[redacted]");
}
