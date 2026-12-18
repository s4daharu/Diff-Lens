import { parseComparisonSession, SESSION_FORMAT, SESSION_VERSION, type ComparisonSession } from './session';

// Some clients and clipboard handoffs reject long URLs. Never truncate either source.
export const MAX_SHARE_URL_LENGTH = 4096;
const PREFIX = '#diff=';
const VERSION = `${PREFIX}1.`;
const LINK_DATE = '1970-01-01T00:00:00.000Z';

function encodeBase64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64url(encoded: string): string {
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true })
    .decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}

function compactSession(session: ComparisonSession): string {
  // No local storage keys, timestamps, or saved-comparison IDs are portable.
  return JSON.stringify({ name: session.name, sources: session.sources, preferences: session.preferences },
    (_key, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, (value as Record<string, unknown>)[key]]))
      : value);
}

function mayShare(session: ComparisonSession): boolean {
  return session.sources.original.ready && session.sources.changed.ready;
}

export function createShareLink(address: string, session: ComparisonSession): string {
  let url: URL;
  try {
    url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch {
    throw new Error('This page address cannot be shared. Export a session file instead.');
  }
  // Check the length before encoding large strings to UTF-8.
  if (session.sources.original.text.length + session.sources.changed.text.length > MAX_SHARE_URL_LENGTH) {
    throw new Error('This comparison is too large for a link. Export a session file instead.');
  }
  url.search = '';
  const payload = compactSession(session);
  if (payload.length > MAX_SHARE_URL_LENGTH) {
    throw new Error('This comparison is too large for a link. Export a session file instead.');
  }
  url.hash = VERSION + encodeBase64url(payload);
  if (url.href.length > MAX_SHARE_URL_LENGTH) {
    throw new Error('This comparison is too large for a link. Export a session file instead.');
  }
  try {
    // If local options cannot be represented losslessly, use the normal export.
    parseShareFragment(url.hash);
  } catch {
    throw new Error('This comparison cannot be shared as a link. Export a session file instead.');
  }
  return url.href;
}

export function parseShareFragment(hash: string): ComparisonSession | null {
  if (!hash.startsWith(PREFIX)) return null;
  try {
    if (hash.length > MAX_SHARE_URL_LENGTH || !hash.startsWith(VERSION)) throw new Error();
    const encoded = hash.slice(VERSION.length);
    if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error();
    const raw: unknown = JSON.parse(decodeBase64url(encoded));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error();
    const { name, sources, preferences } = raw as Partial<ComparisonSession>;
    const imported = parseComparisonSession(JSON.stringify({
      format: SESSION_FORMAT, version: SESSION_VERSION, savedAt: LINK_DATE,
      name, sources, preferences,
    }));
    // Comparing the exact re-encoded projection rejects extra keys, duplicate
    // properties, invalid UTF-8, silent coercion and normalization/truncation.
    if (!mayShare(imported) || encodeBase64url(compactSession(imported)) !== encoded) throw new Error();
    return imported;
  } catch {
    // Never put decoded sender-provided content in an error or console message.
    throw new Error('Could not open this comparison link. It may be invalid or unsupported.');
  }
}
