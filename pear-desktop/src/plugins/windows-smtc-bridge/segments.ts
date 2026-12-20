import { createHash } from 'node:crypto';

import { net } from 'electron';

import { sortSegments } from '../sponsorblock/segments';

import type { Segment } from './types';

const API_URL = 'https://sponsor.ajay.app';
const CATEGORIES = [
  'sponsor',
  'intro',
  'outro',
  'interaction',
  'selfpromo',
  'music_offtopic',
];

type HashedResponse = {
  videoID: string;
  segments: { segment: Segment }[];
}[];

/**
 * Only the first characters of the video ID's hash are sent,
 * so SponsorBlock can't tell which video is being played.
 */
export const fetchSegments = async (videoId: string): Promise<Segment[]> => {
  const prefix = createHash('sha256').update(videoId).digest('hex').slice(0, 4);
  const params = new URLSearchParams({
    categories: JSON.stringify(CATEGORIES),
    actionTypes: JSON.stringify(['skip']),
  });

  const response = await net.fetch(
    `${API_URL}/api/skipSegments/${prefix}?${params}`,
    { signal: AbortSignal.timeout(10_000) },
  );
  if (response.status === 404) return []; // No segments for this prefix
  if (!response.ok) throw new Error(`SponsorBlock: HTTP ${response.status}`);

  const videos = (await response.json()) as HashedResponse;
  const video = videos.find(({ videoID }) => videoID === videoId);

  return sortSegments(video?.segments.map(({ segment }) => segment) ?? []);
};
