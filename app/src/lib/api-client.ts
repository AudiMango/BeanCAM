/** Browser calls to the BeanCAM API with plain failure messages. */
export const OFFLINE = "Can't reach BeanCAM. Check the connection.";
const unexpected = (status: number) => `BeanCAM returned an unexpected response (HTTP ${status}).`;
const aborted = (e: unknown) => (e as Error)?.name === 'AbortError';
/** The response when it is OK; otherwise the server's {error}, or a plain message for a network failure or an error page. */
export async function request(url: string, init?: RequestInit) {
  let r: Response;
  try {
    r = await fetch(url, init);
  } catch (e) {
    if (aborted(e)) throw e;
    throw Error(OFFLINE);
  }
  if (r.ok) return r;
  const body = await r.json().catch(() => null);
  throw Error(typeof body?.error === 'string' && body.error ? body.error : unexpected(r.status));
}
/** JSON from an API route. With a body it POSTs: FormData as is, anything else as JSON. */
export async function api<T = any>(
  url: string,
  body?: unknown,
  init: RequestInit = {},
): Promise<T> {
  const r = await request(
    url,
    body === undefined
      ? init
      : {
          ...init,
          method: 'POST',
          ...(body instanceof FormData
            ? { body }
            : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
        },
  );
  try {
    return await r.json();
  } catch (e) {
    if (aborted(e)) throw e;
    throw Error(unexpected(r.status));
  }
}
