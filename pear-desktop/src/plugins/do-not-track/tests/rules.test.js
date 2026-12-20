import { test, expect } from '@playwright/test';

import { DEFAULT_RULES, parseRules } from '../rules';

test('Accepts valid rules and ignores other fields', () => {
  expect(
    parseRules('{"version":2,"playerKeys":["newAds"],"feedRenderers":["x"]}'),
  ).toEqual({ version: 2, playerKeys: ['newAds'] });
  expect(parseRules(JSON.stringify(DEFAULT_RULES))).toEqual(DEFAULT_RULES);
});

test('Rejects invalid rules', () => {
  for (const text of [
    '<html>',
    'null',
    '{"version":2}',
    '{"version":0,"playerKeys":[]}',
    '{"version":"2","playerKeys":["playerAds"]}',
    '{"version":2,"playerKeys":["__proto__"]}',
    '{"version":2,"playerKeys":["a.b"]}',
    '{"version":2,"playerKeys":[5]}',
  ]) {
    expect(parseRules(text)).toBeNull();
  }
});
