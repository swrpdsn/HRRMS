import { decodeSelfie } from './selfie-storage.service';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);

describe('decodeSelfie', () => {
  it('accepts a JPEG, with or without a data URL prefix', () => {
    expect(decodeSelfie(jpeg.toString('base64')).mime).toBe('image/jpeg');
    expect(decodeSelfie(`data:image/jpeg;base64,${jpeg.toString('base64')}`).ext).toBe('jpg');
  });

  it('refuses something that only claims to be an image', () => {
    const fake = Buffer.concat([Buffer.from('<?php echo 1; ?>'), Buffer.alloc(200, 1)]);
    expect(() => decodeSelfie(`data:image/jpeg;base64,${fake.toString('base64')}`)).toThrow('JPEG, PNG or WebP');
  });

  it('refuses tiny, oversized and malformed input', () => {
    expect(() => decodeSelfie(Buffer.from([0xff, 0xd8, 0xff]).toString('base64'))).toThrow('too small');
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1024 * 1024 + 1)]);
    expect(() => decodeSelfie(big.toString('base64'))).toThrow('over 1 MB');
    expect(() => decodeSelfie('not base64 !!')).toThrow('not a valid image');
  });
});
