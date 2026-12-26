// The browser does not send the URL fragment in its initial request.
// Remove it before navigation, copying the page URL or loading media.
export type Entry = { kind: "invite" | "owner"; secret: string };
let entry: Entry | undefined;
export function captureEntry() {
  const m = /^#(invite|owner)\/([a-f0-9]{64})$/.exec(location.hash);
  if (!m) return;
  history.replaceState(history.state, "", location.pathname + location.search);
  return (entry = { kind: m[1] as Entry["kind"], secret: m[2] });
}
export const currentEntry = () => entry;
export function forgetEntry() {
  entry = undefined;
}
captureEntry();

type Waiting = Record<string, any>;
const pendingKey = (node: string) => "xcn:access:" + node;
export function keepRequest(node: string, ticket: Waiting) {
  if (!ticket.durable) return false;
  try {
    localStorage.setItem(
      pendingKey(node),
      JSON.stringify({
        key: ticket.key,
        code: ticket.code,
        attempt: ticket.attempt,
        until: Date.now() + ticket.expiresIn * 1000,
      }),
    );
    return true;
  } catch {
    return false;
  }
}
export function forgetRequest(node: string, key?: string) {
  try {
    const k = pendingKey(node);
    if (!key || JSON.parse(localStorage.getItem(k) || "{}").key === key)
      localStorage.removeItem(k);
  } catch {}
}
export function savedRequest(node: string): Waiting | undefined {
  try {
    const q = JSON.parse(localStorage.getItem(pendingKey(node)) || "null");
    if (
      q &&
      /^[0-9a-f]{64}$/.test(q.key) &&
      /^[A-F0-9]{6}$/.test(q.code) &&
      /^[0-9a-f]{64}$/.test(q.attempt) &&
      Number.isFinite(q.until) &&
      q.until > Date.now()
    )
      return {
        key: q.key,
        code: q.code,
        attempt: q.attempt,
        durable: true,
        saved: true,
        canCancel: true,
        expiresIn: Math.ceil((q.until - Date.now()) / 1000),
      };
    if (q) forgetRequest(node);
  } catch {}
}
