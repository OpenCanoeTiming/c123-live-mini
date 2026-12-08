import { describe, expect, it } from 'vitest';
import { checkImage, IMAGE_LIMIT } from './adminModel';

describe('checkImage (CONTRACTS 8.3: PNG, JPEG or WebP, at most 512 KiB)', () => {
  it('accepts the three types up to the limit', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) expect(checkImage({ type, size: IMAGE_LIMIT })).toBeNull();
    expect(IMAGE_LIMIT).toBe(524_288);
  });
  it('refuses another type, an empty file and one byte too many', () => {
    expect(checkImage({ type: 'image/gif', size: 10 })).toBe('unsupported-type');
    expect(checkImage({ type: '', size: 10 })).toBe('unsupported-type');
    expect(checkImage({ type: 'image/png', size: 0 })).toBe('empty');
    expect(checkImage({ type: 'image/png', size: IMAGE_LIMIT + 1 })).toBe('too-large');
  });
});
