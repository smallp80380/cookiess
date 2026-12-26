import { describe, it, expect } from 'vitest';
import { parse, serialize } from '../src/formats';
import { type Cookie } from '../src/domain';
const cookie: Cookie = {
  name: 'synthetic',
  value: 'test-only=α',
  domain: '.example.com',
  path: '/account',
  hostOnly: false,
  secure: true,
  httpOnly: true,
  sameSite: 'unspecified',
  session: true,
  storeId: 'synthetic-store',
};
describe('file contracts', () => {
  it('Cookiess and Cookie-Editor round trips preserve all attributes and complete partition', () => {
    const cookies = [
      cookie,
      {
        ...cookie,
        name: 'persistent',
        session: false,
        expirationDate: Date.now() / 1000 + 86400,
        partitionKey: { topLevelSite: 'https://example.com', hasCrossSiteAncestor: false },
      },
    ];
    for (const format of ['cookiess', 'cookie-editor'] as const)
      expect(parse(serialize(cookies, format).text)).toEqual({
        cookies: format === 'cookiess' ? cookies : cookies.map((c) => ({ ...c, storeId: '' })),
        errors: [],
        warnings: [],
      });
  });
  it('adapts actual Cookie-Editor null store/unspecified only for legacy arrays', () => {
    const legacy = { ...cookie, storeId: null, sameSite: null };
    expect(parse(JSON.stringify([legacy])).cookies[0]).toEqual({ ...cookie, storeId: '' });
    expect(
      parse(JSON.stringify({ format: 'cookiess', version: 1, cookies: [legacy] })).errors,
    ).toHaveLength(1);
  });
  it('Netscape preserves empty value, HttpOnly, CRLF and boolean host semantics', () => {
    const parsed = parse('# comment\r\n#HttpOnly_example.com\tTRUE\t/\tTRUE\t0\tname\t\r\n');
    expect(parsed.errors).toEqual([]);
    expect(parsed.cookies[0]).toMatchObject({
      hostOnly: false,
      httpOnly: true,
      session: true,
      sameSite: 'unspecified',
      value: '',
    });
    expect(parse(serialize([cookie], 'netscape').text).cookies[0]).toMatchObject({
      ...cookie,
      storeId: '',
    });
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });
  it('never silently flattens partitions or tab/newline fields for Netscape', () => {
    expect(() =>
      serialize([{ ...cookie, partitionKey: { topLevelSite: 'https://example.com' } }], 'netscape'),
    ).toThrow();
    expect(() => serialize([{ ...cookie, value: 'test\tdata' }], 'netscape')).toThrow();
  });
  it('rejects wrong roots, versions, types, expiry and incomplete partitions without echoing values', () => {
    for (const text of [
      '{',
      'null',
      '{"format":"cookiess","version":2,"cookies":[]}',
      JSON.stringify([{ ...cookie, value: { secret: 'DO_NOT_ECHO' } }]),
      JSON.stringify([{ ...cookie, expirationDate: 'abc' }]),
      JSON.stringify([{ ...cookie, partitionKey: { bad: 'DO_NOT_ECHO' } }]),
    ]) {
      const result = parse(text);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors.join()).not.toContain('DO_NOT_ECHO');
    }
  });
  it('keeps XSS-like text as data and warns for unknown fields', () => {
    const result = parse(
      JSON.stringify([{ ...cookie, value: '<script>alert(1)</script>', unknown: true }]),
    );
    expect(result.cookies[0].value).toBe('<script>alert(1)</script>');
    expect(result.warnings).toHaveLength(1);
  });
  it('re-imports every name Chrome stores, so an export is never refused by its own import', () => {
    const names = [
      'a b',
      'a(b)',
      'a"b',
      'a,b',
      'a:b',
      'a/b',
      'a[b]',
      'a{b}',
      'a?b',
      'a@b',
      'a<b>',
      'a\\b',
      'имя',
    ];
    const cookies = names.map((name) => ({ ...cookie, name }));
    for (const format of ['cookiess', 'cookie-editor'] as const) {
      const parsed = parse(serialize(cookies, format).text);
      expect(parsed.errors).toEqual([]);
      expect(parsed.cookies.map((c) => c.name)).toEqual(names);
    }
  });
  it("refuses records over Chrome's size limits at parse time, counting UTF-8 bytes", () => {
    const fits = { ...cookie, name: 'n', value: 'x'.repeat(4095) };
    expect(parse(JSON.stringify([fits])).errors).toEqual([]);
    for (const bad of [
      { ...cookie, name: 'n', value: 'x'.repeat(4096) },
      { ...cookie, name: 'n', value: 'я'.repeat(2048) },
      { ...cookie, path: '/' + 'p'.repeat(1024) },
    ])
      expect(parse(JSON.stringify([bad])).errors[0]).toMatch(/лимит Chrome/);
  });
  it('normalizes foreign SameSite spellings only in legacy arrays', () => {
    const spellings = {
      Lax: 'lax',
      STRICT: 'strict',
      None: 'no_restriction',
      no_restriction: 'no_restriction',
    };
    for (const [input, expected] of Object.entries(spellings))
      expect(parse(JSON.stringify([{ ...cookie, sameSite: input }])).cookies[0].sameSite).toBe(
        expected,
      );
    expect(
      parse(
        JSON.stringify({
          format: 'cookiess',
          version: 1,
          cookies: [{ ...cookie, sameSite: 'Lax' }],
        }),
      ).errors,
    ).toHaveLength(1);
  });
  it('still refuses names Chrome refuses (control chars, =, ;, outer spaces)', () => {
    for (const name of ['a=b', 'a;b', 'a\u0001b', ' lead', 'trail ', 'a\tb']) {
      expect(parse(JSON.stringify([{ ...cookie, name }])).errors).toHaveLength(1);
    }
  });

  it('exports the default universal JSON array expected by Cookie-Editor and EditThisCookie', () => {
    const cookies: Cookie[] = [
      cookie,
      {
        ...cookie,
        name: 'persistent',
        sameSite: 'lax',
        session: false,
        expirationDate: Date.now() / 1000 + 86400,
        partitionKey: { topLevelSite: 'https://example.com', hasCrossSiteAncestor: false },
      },
    ];
    const result = serialize(cookies, 'cookie-editor');
    const exported = JSON.parse(result.text) as Record<string, unknown>[];
    expect(Array.isArray(exported)).toBe(true);
    expect(exported).toHaveLength(2);
    // Cookie-Editor conventions: null store, null SameSite for unspecified, a plain array.
    expect(exported[0]).toMatchObject({
      name: 'synthetic',
      value: 'test-only=α',
      domain: '.example.com',
      hostOnly: false,
      secure: true,
      httpOnly: true,
      sameSite: null,
      session: true,
      storeId: null,
    });
    expect(exported[0]).not.toHaveProperty('expirationDate');
    expect(exported[1]).toMatchObject({
      sameSite: 'lax',
      session: false,
      storeId: null,
      partitionKey: { topLevelSite: 'https://example.com', hasCrossSiteAncestor: false },
    });
    expect(exported[1]).toHaveProperty('expirationDate');
    expect(result.warnings).toHaveLength(1);
    expect(parse(result.text)).toEqual({
      cookies: cookies.map((c) => ({ ...c, storeId: '' })),
      errors: [],
      warnings: [],
    });
  });

  it('reads Cookie-Editor Chrome and Firefox exports, including null partition and expiry fields', () => {
    const now = Date.now() / 1000 + 86400;
    const firefoxExport = [
      {
        name: 'session',
        value: 'v1',
        domain: '.example.com',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: null,
        session: true,
        firstPartyDomain: '',
        partitionKey: null,
        storeId: null,
        expirationDate: null,
      },
      {
        name: 'persistent',
        value: 'v2',
        domain: 'app.example.com',
        hostOnly: true,
        path: '/account',
        secure: true,
        httpOnly: false,
        sameSite: 'no_restriction',
        session: false,
        firstPartyDomain: '',
        partitionKey: null,
        storeId: null,
        expirationDate: now,
      },
    ];
    const result = parse(JSON.stringify(firefoxExport));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.cookies).toHaveLength(2);
    expect(result.cookies[0]).toMatchObject({
      sameSite: 'unspecified',
      session: true,
      storeId: '',
      hostOnly: false,
    });
    expect(result.cookies[0]).not.toHaveProperty('partitionKey');
    expect(result.cookies[1]).toMatchObject({
      sameSite: 'no_restriction',
      session: false,
      expirationDate: now,
    });
    // Cookiess v1 itself stays strict and still rejects those nulls.
    expect(
      parse(JSON.stringify({ format: 'cookiess', version: 1, cookies: firefoxExport })).errors,
    ).toHaveLength(2);
  });

  it('reads EditThisCookie, raw Chrome and Get cookies.txt LOCALLY arrays', () => {
    const expiry = Date.now() / 1000 + 3600;
    const etc = [
      {
        ...cookie,
        id: 1,
        sameSite: null,
        storeId: '0',
        expirationDate: expiry,
        session: false,
      },
      { ...cookie, id: 2, name: 'strict', sameSite: 'Strict', storeId: '0', session: true },
    ];
    expect(parse(JSON.stringify(etc))).toMatchObject({
      errors: [],
      warnings: [],
      cookies: [
        { sameSite: 'unspecified', storeId: '0', session: false, expirationDate: expiry },
        { sameSite: 'strict', storeId: '0', session: true },
      ],
    });
    const rawChrome = [
      { ...cookie, sameSite: 'no_restriction', secure: true, storeId: '0' },
      { ...cookie, name: 'unspecified', sameSite: 'unspecified', storeId: '0' },
    ];
    expect(parse(JSON.stringify(rawChrome)).cookies.map((c) => c.sameSite)).toEqual([
      'no_restriction',
      'unspecified',
    ]);
    // EditThisCookie also accepts a single cookie object instead of an array.
    expect(parse(JSON.stringify(etc[0])).cookies).toHaveLength(1);
  });

  it('reads Playwright/CDP wrappers, expires, snake_case aliases and generic snapshots', () => {
    const expiry = Date.now() / 1000 + 7200;
    const future = Date.now() / 1000 + 86400;
    const playwright = {
      cookies: [
        {
          name: 'session',
          value: 'v1',
          domain: 'app.example.com',
          path: '/',
          expires: -1,
          httpOnly: false,
          secure: true,
          sameSite: 'Lax',
        },
        {
          name: 'persistent',
          value: 'v2',
          domain: '.example.com',
          path: '/',
          expires: future,
          httpOnly: true,
          secure: true,
          sameSite: 'None',
        },
      ],
      origins: [{ origin: 'https://app.example.com', localStorage: [] }],
    };
    const playwrightResult = parse(JSON.stringify(playwright));
    expect(playwrightResult.errors).toEqual([]);
    expect(playwrightResult.warnings).toEqual([]);
    expect(playwrightResult.cookies).toEqual([
      expect.objectContaining({
        name: 'session',
        hostOnly: true,
        session: true,
        sameSite: 'lax',
        storeId: '',
      }),
      expect.objectContaining({
        name: 'persistent',
        hostOnly: false,
        session: false,
        expirationDate: future,
        sameSite: 'no_restriction',
      }),
    ]);
    expect(playwrightResult.cookies[0]).not.toHaveProperty('expirationDate');

    // Chrome DevTools Storage.getCookies snapshot: extra CDP metadata and milliseconds/seconds.
    const cdp = {
      cookies: [
        {
          name: 'cdp',
          value: 'v',
          domain: 'app.example.com',
          path: '/',
          expires: -1,
          session: true,
          sameSite: 'Strict',
          priority: 'Medium',
          sameParty: false,
          sourceScheme: 'Secure',
          sourcePort: 443,
          size: 10,
        },
        {
          name: 'cdp-ms',
          value: 'v',
          domain: 'app.example.com',
          path: '/',
          expires: expiry * 1000,
          sameSite: 'Lax',
        },
      ],
    };
    const cdpResult = parse(JSON.stringify(cdp));
    expect(cdpResult.errors).toEqual([]);
    expect(cdpResult.warnings).toEqual([]);
    expect(cdpResult.cookies[0]).toMatchObject({ sameSite: 'strict', session: true });
    expect(cdpResult.cookies[1].expirationDate).toBeCloseTo(expiry, 5);
    expect(cdpResult.cookies[1].session).toBe(false);

    // Some Chrome forks and helper libraries use snake_case and omit optional defaults.
    const aliasesInput = [
      {
        name: 'aliases',
        domain: 'app.example.com',
        path: '/',
        same_site: 'None',
        http_only: true,
        host_only: true,
        secure: true,
        store_id: '0',
        expiration_date: expiry,
        value: 'v',
      },
    ];
    const aliasesResult = parse(JSON.stringify(aliasesInput));
    expect(aliasesResult.errors).toEqual([]);
    expect(aliasesResult.warnings).toEqual([]);
    expect(aliasesResult.cookies[0]).toMatchObject({
      sameSite: 'no_restriction',
      httpOnly: true,
      hostOnly: true,
      secure: true,
      storeId: '0',
      expirationDate: expiry,
    });
    // SameSite=None without Secure is still rejected after normalization.
    expect(
      parse(JSON.stringify([{ ...aliasesInput[0], secure: false, name: 'insecure' }])).errors,
    ).toHaveLength(1);

    // Selenium get_cookies() dictionaries use "expiry" instead of "expirationDate".
    const selenium = parse(
      JSON.stringify([
        {
          name: 'selenium',
          value: 'v',
          domain: 'app.example.com',
          path: '/',
          expiry: expiry,
          secure: true,
          httpOnly: false,
          sameSite: 'Lax',
        },
      ]),
    );
    expect(selenium.errors).toEqual([]);
    expect(selenium.cookies[0]).toMatchObject({
      sameSite: 'lax',
      expirationDate: expiry,
      session: false,
    });
  });

  it('accepts Netscape variants: comments, six fields, lowercase flags and fractional expiry', () => {
    const text = [
      '\uFEFF# Netscape HTTP Cookie File',
      '# generated by a third-party exporter',
      '',
      '.example.com\tTRUE\t/\tTRUE\t0\thost\tvalue with spaces',
      '#HttpOnly_.example.com\tfalse\t/account\ttrue\t0\tempty\t',
      '#httponly_.example.com\tfalse\t/\ttrue\t0\tmixed-case\tv',
      '.example.com\tFALSE\t/\tTRUE\t' + (Date.now() / 1000 + 86400).toFixed(3) + '\tdecimal\tv',
      '#HttpOnly_app.example.com\tFALSE\t/\tTRUE\t0\tno-trailing-tab',
    ].join('\r\n');
    const result = parse(text);
    expect(result.errors).toEqual([]);
    expect(result.cookies).toHaveLength(5);
    expect(result.cookies[0]).toMatchObject({
      domain: '.example.com',
      hostOnly: false,
      secure: true,
      httpOnly: false,
      session: true,
      value: 'value with spaces',
    });
    expect(result.cookies[1]).toMatchObject({
      domain: '.example.com',
      hostOnly: true,
      secure: true,
      httpOnly: true,
      path: '/account',
      session: true,
      value: '',
    });
    expect(result.cookies[2]).toMatchObject({ name: 'mixed-case', httpOnly: true, value: 'v' });
    expect(result.cookies[3]).toMatchObject({ name: 'decimal', session: false });
    expect(result.cookies[3].expirationDate).toBeGreaterThan(Date.now() / 1000);
    expect(result.cookies[4]).toMatchObject({
      name: 'no-trailing-tab',
      httpOnly: true,
      session: true,
      value: '',
    });
  });

  it('writes a standard Netscape header and keeps unknown/broken variants as errors', () => {
    const result = serialize([{ ...cookie, name: 'fresh', session: true }], 'netscape');
    const lines = result.text.split('\n');
    expect(lines[0]).toBe('# Netscape HTTP Cookie File');
    expect(result.text).toContain('# https://curl.haxx.se/rfc/cookie_spec.html');
    expect(lines.some((line) => /^#HttpOnly_\.example\.com\t/.test(line))).toBe(true);
    expect(lines.at(-1)).toBe('');
    expect(parse(result.text).cookies).toHaveLength(1);
    // Wrong field counts, negative expiry and non-boolean flags are rejected with line numbers.
    const broken = [
      '# comment',
      'example.com\tTRUE\t/\tTRUE\t-1\tbad\tvalue',
      'example.com\tMAYBE\t/\tTRUE\t0\tbad\tvalue',
      'example.com\tTRUE\t/\tTRUE\t0',
    ].join('\n');
    const errors = parse(broken).errors;
    expect(errors).toHaveLength(3);
    expect(errors.join(' ')).toMatch(/Строка 2.*Строка 3.*Строка 4/);
  });
});
