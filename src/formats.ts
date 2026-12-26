import { validateCookie, type Cookie } from './domain';
import { t } from './i18n';
export type Format = 'cookiess' | 'cookie-editor' | 'netscape';
export interface ParseResult {
  cookies: Cookie[];
  errors: string[];
  warnings: string[];
}
const known = new Set([
  'name',
  'value',
  'domain',
  'path',
  'hostOnly',
  'secure',
  'httpOnly',
  'sameSite',
  'session',
  'expirationDate',
  'storeId',
  'partitionKey',
  'id',
]);
// Fields written by Cookie-Editor (Firefox), DevTools and Chrome automation tools.
// They are metadata rather than cookie attributes and are intentionally not carried over.
const ignoredLegacy = new Set([
  'firstPartyDomain',
  'originAttributes',
  'priority',
  'sameParty',
  'sourceScheme',
  'sourcePort',
  'size',
]);
// Timestamps above this are milliseconds (year 33658 in seconds), e.g. from custom exporters.
const MILLISECONDS_THRESHOLD = 1e12;
const aliases: [string, string][] = [
  ['same_site', 'sameSite'],
  ['http_only', 'httpOnly'],
  ['store_id', 'storeId'],
  ['host_only', 'hostOnly'],
  ['expiration_date', 'expirationDate'],
];
// Normalizes known third-party JSON dialects without relaxing Cookiess v1 itself.
function legacyRecord(input: Record<string, unknown>): Record<string, unknown> {
  const data = { ...input };
  // Cookie-Editor exports null storeId and null SameSite for unspecified.
  if (data.storeId === null) data.storeId = '';
  if (data.sameSite === null) data.sameSite = 'unspecified';
  // Cookie-Editor on Firefox writes partitionKey: null and expirationDate: null for sessions.
  if (data.partitionKey === null) delete data.partitionKey;
  if (data.expirationDate === null) delete data.expirationDate;
  for (const [alias, field] of aliases) {
    if (data[field] === undefined && data[alias] !== undefined) data[field] = data[alias];
    delete data[alias];
  }
  // Selenium uses "expiry"; Playwright, Puppeteer and CDP use "expires".
  for (const field of ['expires', 'expiry', 'expiration']) {
    const value = data[field];
    delete data[field];
    if (data.expirationDate !== undefined || value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) data.expirationDate = value;
    else if (value > 0) data.expirationDate = value > MILLISECONDS_THRESHOLD ? value / 1000 : value;
    // Playwright, Puppeteer and CDP use -1 (or 0) for a session cookie.
    else if (data.session === undefined) data.session = true;
  }
  if (
    typeof data.expirationDate === 'number' &&
    Number.isFinite(data.expirationDate) &&
    data.expirationDate > MILLISECONDS_THRESHOLD
  )
    data.expirationDate /= 1000;
  if (data.value === undefined) data.value = '';
  if (data.path === undefined) data.path = '/';
  // EditThisCookie, DevTools and automation tools write "Lax", "Strict", "None" or "unspecified".
  if (typeof data.sameSite === 'string') {
    const value = data.sameSite.toLowerCase();
    data.sameSite = value === '' ? 'unspecified' : value === 'none' ? 'no_restriction' : value;
  }
  return data;
}
function record(input: unknown, index: number, result: ParseResult, legacy = false): void {
  const fail = (reason: string): void => {
    result.errors.push(t('fRecord', { n: index, reason }));
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(t('fObject'));
  const data = legacy
    ? legacyRecord(input as Record<string, unknown>)
    : { ...(input as Record<string, unknown>) };
  for (const field of ['name', 'value', 'domain', 'path'])
    if (typeof data[field] !== 'string') return fail(t('fString', { field }));
  for (const field of ['hostOnly', 'secure', 'httpOnly', 'session'])
    if (data[field] !== undefined && typeof data[field] !== 'boolean')
      return fail(t('fBoolean', { field }));
  if (
    data.expirationDate !== undefined &&
    (typeof data.expirationDate !== 'number' || !Number.isFinite(data.expirationDate))
  )
    return fail(t('fExpiry'));
  if (data.storeId !== undefined && typeof data.storeId !== 'string') return fail(t('fStoreId'));
  if (data.sameSite !== undefined && typeof data.sameSite !== 'string') return fail(t('fSameSite'));
  if (data.partitionKey !== undefined) {
    const key = data.partitionKey as Record<string, unknown>;
    if (
      !key ||
      typeof key !== 'object' ||
      Array.isArray(key) ||
      typeof key.topLevelSite !== 'string' ||
      (key.hasCrossSiteAncestor !== undefined && typeof key.hasCrossSiteAncestor !== 'boolean') ||
      Object.keys(key).some((k) => !['topLevelSite', 'hasCrossSiteAncestor'].includes(k))
    )
      return fail(t('fPartition'));
    try {
      const url = new URL(key.topLevelSite);
      if (!['http:', 'https:'].includes(url.protocol) || url.origin !== key.topLevelSite)
        return fail(t('fTopLevelHttp'));
    } catch {
      return fail(t('fTopLevel'));
    }
  }
  const unknown = Object.keys(data).filter(
    (k) => !known.has(k) && !(legacy && ignoredLegacy.has(k)),
  );
  if (unknown.length) result.warnings.push(t('fUnknown', { n: index, fields: unknown.join(', ') }));
  const cookie: Cookie = {
    name: data.name as string,
    value: data.value as string,
    domain: data.domain as string,
    path: data.path as string,
    hostOnly: (data.hostOnly as boolean) ?? !(data.domain as string).startsWith('.'),
    secure: (data.secure as boolean) ?? false,
    httpOnly: (data.httpOnly as boolean) ?? false,
    sameSite: (data.sameSite as Cookie['sameSite']) ?? 'unspecified',
    session: (data.session as boolean) ?? data.expirationDate === undefined,
    storeId: (data.storeId as string) ?? '',
    ...(data.expirationDate !== undefined ? { expirationDate: data.expirationDate as number } : {}),
    ...(data.partitionKey ? { partitionKey: data.partitionKey as Cookie['partitionKey'] } : {}),
  };
  const errors = validateCookie(cookie);
  if (Object.keys(errors).length) return fail(Object.values(errors).join(' '));
  result.cookies.push(cookie);
}
export function parse(text: string): ParseResult {
  const result: ParseResult = { cookies: [], errors: [], warnings: [] };
  if (text.length > 10_000_000) return { ...result, errors: [t('fileTooLarge')] };
  const trimmed = text.trim();
  if (!trimmed) return { ...result, errors: [t('fEmpty')] };
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return { ...result, errors: [t('fJson')] };
    }
    let entries: unknown[];
    let legacy: boolean;
    if (Array.isArray(data)) {
      entries = data;
      legacy = true;
    } else if (data && typeof data === 'object') {
      const root = data as Record<string, unknown>;
      if (root.format !== undefined || root.version !== undefined) {
        // Legacy Cookiess archives stay strict; their null and case adaptations belong
        // only to foreign arrays/objects, never to Cookiess v1.
        if (root.format !== 'cookiess' || root.version !== 1 || !Array.isArray(root.cookies))
          return { ...result, errors: [t('fRoot')] };
        entries = root.cookies;
        legacy = false;
      } else if (Array.isArray(root.cookies)) {
        // Playwright storage state, DevTools/CDP snapshots and generic {"cookies": [...]} files.
        entries = root.cookies;
        legacy = true;
      } else if ('name' in root && 'domain' in root) {
        // EditThisCookie also imports a single cookie object.
        entries = [root];
        legacy = true;
      } else return { ...result, errors: [t('fRoot')] };
    } else return { ...result, errors: [t('fRoot')] };
    entries.forEach((entry, i) => record(entry, i + 1, result, legacy));
  } else {
    result.warnings.push(t('fTxtWarning'));
    text.split(/\r?\n/).forEach((raw, i) => {
      const line = raw.replace(/^\uFEFF/, '').trimStart();
      const httpOnlyPrefix = line.match(/^#HttpOnly_/i)?.[0];
      if (!line || (line.startsWith('#') && !httpOnlyPrefix)) return;
      const httpOnly = Boolean(httpOnlyPrefix);
      const body = httpOnlyPrefix ? line.slice(httpOnlyPrefix.length) : line;
      const parts = body.split('\t');
      const upper = (value: string | undefined): string => (value ?? '').toUpperCase();
      if (
        parts.length < 6 ||
        parts.length > 7 ||
        !['TRUE', 'FALSE'].includes(upper(parts[1])) ||
        !['TRUE', 'FALSE'].includes(upper(parts[3])) ||
        !/^\d+(\.\d+)?$/.test(parts[4] ?? '')
      ) {
        result.errors.push(t('fTxtLine', { n: i + 1 }));
        return;
      }
      const [domain, subdomains, path, secure, expiration, name] = parts;
      const expiry = Number(expiration);
      record(
        {
          domain,
          hostOnly: upper(subdomains) === 'FALSE',
          path,
          secure: upper(secure) === 'TRUE',
          httpOnly,
          session: expiry === 0,
          ...(expiry !== 0 ? { expirationDate: expiry } : {}),
          name,
          value: parts[6] ?? '',
        },
        i + 1,
        result,
      );
    });
  }
  return result;
}
export function serialize(cookies: Cookie[], format: Format): { text: string; warnings: string[] } {
  if (format !== 'netscape')
    return {
      text: JSON.stringify(
        format === 'cookiess'
          ? { format: 'cookiess', version: 1, cookies }
          : cookies.map((c) => ({
              ...c,
              storeId: null,
              sameSite: c.sameSite === 'unspecified' ? null : c.sameSite,
            })),
        null,
        2,
      ),
      warnings: format === 'cookie-editor' ? [t('fCookieEditor')] : [],
    };
  if (cookies.some((c) => c.partitionKey)) throw new Error(t('fTxtPartition'));
  if (cookies.some((c) => [c.domain, c.path, c.name, c.value].some((s) => /[\t\r\n]/.test(s))))
    throw new Error(t('fTxtTabs'));
  return {
    text:
      [
        '# Netscape HTTP Cookie File',
        '# https://curl.haxx.se/rfc/cookie_spec.html',
        '# This is a generated file! Do not edit.',
        '',
        ...cookies.map((c) =>
          [
            `${c.httpOnly ? '#HttpOnly_' : ''}${c.domain}`,
            c.hostOnly ? 'FALSE' : 'TRUE',
            c.path,
            c.secure ? 'TRUE' : 'FALSE',
            c.session ? 0 : Math.trunc(c.expirationDate!),
            c.name,
            c.value,
          ].join('\t'),
        ),
      ].join('\n') + '\n',
    warnings: [t('fTxtLoss')],
  };
}
