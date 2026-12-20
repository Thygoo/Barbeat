import { test, expect } from '@playwright/test';

import { findActiveSegment, parseCommand, upscaleArtwork } from '../protocol';

test('Accepts valid commands', () => {
  expect(parseCommand('{"type":"command","action":"next","value":0}')).toEqual({
    type: 'command',
    action: 'next',
  });
  expect(
    parseCommand('{"type":"command","action":"seek","value":42.5}'),
  ).toEqual({ type: 'command', action: 'seek', value: 42.5 });
});

test('Rejects invalid commands', () => {
  for (const message of [
    'not json',
    'null',
    '{"type":"state","action":"next"}',
    '{"type":"command","action":"quit"}',
    '{"type":"command","action":"seek"}',
    '{"type":"command","action":"seek","value":-1}',
    '{"type":"command","action":"seek","value":"5"}',
  ]) {
    expect(parseCommand(message)).toBeNull();
  }
});

test('Finds the segment being played', () => {
  const segments = [
    [0, 5],
    [60, 90],
  ];
  expect(findActiveSegment(segments, 0)).toEqual([0, 5]);
  expect(findActiveSegment(segments, 75)).toEqual([60, 90]);
  expect(findActiveSegment(segments, 5)).toBeUndefined();
  expect(findActiveSegment(segments, 90)).toBeUndefined();
});

test('Upscales only Google-hosted covers', () => {
  expect(
    upscaleArtwork('https://lh3.googleusercontent.com/abc=w60-h60-l90-rj'),
  ).toBe('https://lh3.googleusercontent.com/abc=w544-h544-l90-rj');
  expect(upscaleArtwork('https://i.ytimg.com/vi/x/sddefault.jpg')).toBe(
    'https://i.ytimg.com/vi/x/sddefault.jpg',
  );
});
