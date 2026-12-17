/** The client-facing pay page, or null when the invoice has no token. */
export function invoicePayUrl(publicToken: string | null | undefined): string | null {
  if (!publicToken) return null;
  return `${process.env.NEXT_PUBLIC_APP_URL ?? "https://app.invoyr.io"}/pay/${publicToken}`;
}
