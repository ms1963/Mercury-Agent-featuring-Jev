/**
 * Media reconciliation (v4.0.3): the tool loop guarantees that media produced by a media tool
 * (show_molecule / show_image / play_*) actually renders in the reply, even when the model emits its
 * own `![alt](sandbox:/api/attachments/…)` markdown with a hallucinated/malformed id (which the
 * browser cannot resolve → silent blank). captureMedia records produced refs; reconcileMedia appends
 * the correct ```media block only when the real reference is missing from the final text.
 */
import { describe, expect, it } from 'vitest';
import { captureMedia, reconcileMedia, type ProducedMedia } from '@mercury/core';

const moleculeRef = {
  kind: 'image',
  url: '/api/attachments/att_real123',
  title: 'water (2D structure)',
  source: 'PubChem',
};

describe('captureMedia', () => {
  it('captures a renderable image media ref with its attachment URL as marker', () => {
    const into: ProducedMedia[] = [];
    captureMedia(moleculeRef, into);
    expect(into).toEqual([{ marker: '/api/attachments/att_real123', ref: moleculeRef }]);
  });

  it('captures an embed (video/audio) ref by its embedUrl', () => {
    const into: ProducedMedia[] = [];
    captureMedia({ kind: 'video', embedUrl: 'https://www.youtube-nocookie.com/embed/abc', title: 'x' }, into);
    expect(into[0]?.marker).toBe('https://www.youtube-nocookie.com/embed/abc');
  });

  it('ignores non-media tool data (no kind, unknown kind, or no url)', () => {
    const into: ProducedMedia[] = [];
    captureMedia({ foo: 'bar' }, into);
    captureMedia({ kind: 'table', url: '/api/attachments/x' }, into);
    captureMedia({ kind: 'image' }, into); // no url/embedUrl
    captureMedia(undefined, into);
    captureMedia('string', into);
    expect(into).toEqual([]);
  });

  it('does not record the same marker twice', () => {
    const into: ProducedMedia[] = [];
    captureMedia(moleculeRef, into);
    captureMedia({ ...moleculeRef, title: 'dup' }, into);
    expect(into).toHaveLength(1);
  });
});

describe('reconcileMedia', () => {
  const produced: ProducedMedia[] = [{ marker: '/api/attachments/att_real123', ref: moleculeRef }];

  it('appends the correct media block when the model used a WRONG/hallucinated id', () => {
    const modelText = 'Here is the 2D structure of a water molecule (H₂O):\n\n' +
      '![Water](sandbox:/api/attachments/att_HALLUCINATED)\n\nWater consists of one oxygen atom...';
    const out = reconcileMedia(modelText, produced);
    expect(out).toContain('```media');
    expect(out).toContain('/api/attachments/att_real123'); // the real, renderable reference
    expect(out.startsWith(modelText.trimEnd())).toBe(true); // original prose preserved
  });

  it('appends the media block when the model omitted the reference entirely', () => {
    const out = reconcileMedia('Here is the water molecule.', produced);
    expect(out).toContain('```media');
    expect(out).toContain('/api/attachments/att_real123');
  });

  it('leaves the reply untouched when the real reference is already present', () => {
    const good = 'Here is water:\n\n```media\n' + JSON.stringify(moleculeRef) + '\n```';
    expect(reconcileMedia(good, produced)).toBe(good);
  });

  it('leaves the reply untouched when the model wrote the real id as plain markdown', () => {
    const good = 'Here:\n\n![Water](sandbox:/api/attachments/att_real123)';
    expect(reconcileMedia(good, produced)).toBe(good);
  });

  it('is a no-op when no media was produced this turn', () => {
    expect(reconcileMedia('plain answer', [])).toBe('plain answer');
  });

  it('returns only the block when the model produced no text at all', () => {
    const out = reconcileMedia('', produced);
    expect(out.startsWith('```media')).toBe(true);
  });
});
