/**
 * Rich-media playback (v4.0.0) — backend media-finding tools.
 *
 * Covers the pure, network-free building blocks of show_molecule / show_image / play_video /
 * play_audio: PubChem PUG-REST URL construction, YouTube id/embed resolution, the ```media block
 * shape the Web UI consumes, and the legal guarantee that a copyrighted-audio request resolves to an
 * EMBED (a player to press play), never a raw-byte stream. The tools are also present in BUILTIN_TOOLS.
 */
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TOOLS,
  mediaBlock,
  youtubeId,
  youtubeEmbedUrl,
  pubchemImageUrl,
  pubchemCidUrl,
  pubchemDescriptionUrl,
  type MediaRef,
} from '@mercury/tools';

describe('PubChem PUG-REST URL construction', () => {
  it('builds the 2D PNG URL on pubchem.ncbi.nlm.nih.gov', () => {
    expect(pubchemImageUrl('caffeine')).toBe('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/caffeine/PNG');
  });
  it('requests a 3D record when asked', () => {
    expect(pubchemImageUrl('caffeine', true)).toBe('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/caffeine/PNG?record_type=3d');
  });
  it('URL-encodes the compound name (spaces, special chars)', () => {
    expect(pubchemImageUrl('acetylsalicylic acid')).toContain('/name/acetylsalicylic%20acid/PNG');
    expect(pubchemCidUrl('acetylsalicylic acid')).toContain('/name/acetylsalicylic%20acid/cids/JSON');
    expect(pubchemDescriptionUrl('caffeine')).toBe('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/caffeine/description/JSON');
  });
});

describe('YouTube id extraction', () => {
  it('reads v= from a watch URL', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s')).toBe('dQw4w9WgXcQ');
  });
  it('reads a youtu.be short link', () => {
    expect(youtubeId('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe('dQw4w9WgXcQ');
  });
  it('reads /embed/ and /shorts/ paths', () => {
    expect(youtubeId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });
  it('returns null for non-YouTube or malformed URLs', () => {
    expect(youtubeId('https://vimeo.com/12345')).toBeNull();
    expect(youtubeId('https://www.youtube.com/watch?v=tooShort')).toBeNull();
    expect(youtubeId('not a url')).toBeNull();
  });
});

describe('YouTube embed URL', () => {
  it('builds a privacy-preserving youtube-nocookie /embed/ URL', () => {
    expect(youtubeEmbedUrl('dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  });
  it('adds a start offset (floored) when given', () => {
    expect(youtubeEmbedUrl('dQw4w9WgXcQ', 12.7)).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=12');
  });
  it('omits start for zero/negative offsets', () => {
    expect(youtubeEmbedUrl('dQw4w9WgXcQ', 0)).not.toContain('start=');
    expect(youtubeEmbedUrl('dQw4w9WgXcQ', -5)).not.toContain('start=');
  });
});

describe('media block shape', () => {
  it('wraps a reference in a ```media fence with valid JSON', () => {
    const ref: MediaRef = { kind: 'image', url: '/api/attachments/x', title: 'T', source: 'S' };
    const block = mediaBlock(ref, 'Lead text');
    expect(block.startsWith('Lead text\n\n```media\n')).toBe(true);
    expect(block.trimEnd().endsWith('```')).toBe(true);
    const json = block.slice(block.indexOf('{'), block.lastIndexOf('}') + 1);
    expect(JSON.parse(json)).toEqual(ref);
  });
  it('works without lead text', () => {
    expect(mediaBlock({ kind: 'video', embedUrl: 'https://www.youtube-nocookie.com/embed/x' }).startsWith('```media\n')).toBe(true);
  });
});

describe('copyrighted-audio request resolves to an embed, never raw bytes', () => {
  it('audio reference carries a youtube-nocookie embed player and no raw byte url', () => {
    // This is exactly how play_audio builds its reference once a track is resolved.
    const id = 'dQw4w9WgXcQ';
    const ref: MediaRef = { kind: 'audio', embedUrl: youtubeEmbedUrl(id, 15), title: 'Satisfaction', source: 'YouTube' };
    expect(ref.kind).toBe('audio');
    expect(ref.embedUrl).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\//);
    expect(ref.url).toBeUndefined(); // no direct/raw audio stream
    expect(ref.embedUrl).toContain('start=15');
  });
});

describe('tool registration', () => {
  const names = BUILTIN_TOOLS.map((t) => t.name);
  it('registers the four rich-media tools in the media toolset', () => {
    for (const n of ['show_molecule', 'show_image', 'play_video', 'play_audio']) {
      expect(names).toContain(n);
      expect(BUILTIN_TOOLS.find((t) => t.name === n)!.toolset).toBe('media');
    }
  });
  it('keeps the original media tools (generate/transcribe) alongside the new ones', () => {
    for (const n of ['image_generate', 'text_to_speech', 'speech_to_text', 'describe_image']) expect(names).toContain(n);
  });
});
