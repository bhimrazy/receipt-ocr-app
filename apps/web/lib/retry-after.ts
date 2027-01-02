/**
 * Copies a 429's wait into its JSON body as `retryAfterSeconds`. Servers send it only as a header
 * (Better Auth's own is `X-Retry-After`), which the auth client drops from the error it gives.
 */
export async function withRetryAfter(response: Response): Promise<Response> {
  if (response.status !== 429) return response;
  const { headers, status, statusText } = response;
  const retryAfterSeconds = Number(headers.get("retry-after") ?? headers.get("x-retry-after"));
  if (!(retryAfterSeconds > 0)) return response;
  const body = (await response.json().catch(() => null)) as object | null;
  // Not `Response.json`, which Safari has only since 17.
  return new Response(JSON.stringify({ ...body, retryAfterSeconds }), {
    status,
    statusText,
    headers: { "content-type": "application/json" },
  });
}
