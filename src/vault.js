// Sign-ins of connected accounts, encrypted with a key that is not in the database. Each connection has its own key in Cloudflare.
export const strong = key => typeof key === 'string' && key.trim().length >= 32;
export const b64 = bytes => btoa(String.fromCharCode(...bytes)), bytes = s => new TextEncoder().encode(s), sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(s)));
const keyOf = async key => crypto.subtle.importKey('raw', await sha(key.trim()), 'AES-GCM', false, ['encrypt', 'decrypt']);
export async function lock(key, user, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + '.' + b64(new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: bytes(user)}, await keyOf(key), bytes(text))));
}
export async function unlock(key, user, saved) {
  const [iv, data] = saved.split('.').map(s => Uint8Array.from(atob(s), c => c.charCodeAt(0)));
  return new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: bytes(user)}, await keyOf(key), data));
}
