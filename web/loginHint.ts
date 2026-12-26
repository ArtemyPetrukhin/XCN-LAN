// The fragment is a typing aid. It carries no credential and must never
// submit a request, approve a device, or switch an existing session.
export function loginHint(hash: string) {
  if (!hash.startsWith("#link/") || hash.length > 390) return "";
  try {
    const value = decodeURIComponent(hash.slice(6));
    return /^[\p{L}0-9_.-]{2,32}$/u.test(value) ? value : "";
  } catch {
    return "";
  }
}

export function linking(hash: string) {
  return hash === "#link" || !!loginHint(hash);
}
export function personalLink(origin: string, nick: string) {
  const hint = encodeURIComponent(nick);
  return (
    origin +
    "/#link" +
    (nick && loginHint("#link/" + hint) === nick ? "/" + hint : "")
  );
}
