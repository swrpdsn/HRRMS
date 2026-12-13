import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';

/**
 * Punch-in selfies in a private Supabase Storage bucket. Only the API, with
 * the service-role key, reads or writes the bucket; anyone viewing a selfie
 * gets a signed URL that expires.
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. SELFIE_BUCKET defaults to
 * "attendance-selfies", which the 20261213000001 migration creates.
 */

const MAX_BYTES = 1024 * 1024;
const SIGNED_URL_SECONDS = 15 * 60;

const TYPES: Array<{ mime: string; ext: string; magic: number[] }> = [
  { mime: 'image/jpeg', ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/webp', ext: 'webp', magic: [0x52, 0x49, 0x46, 0x46] }, // RIFF....WEBP
];

const PDF = { mime: 'application/pdf', ext: 'pdf', magic: [0x25, 0x50, 0x44, 0x46] }; // %PDF

/**
 * Decodes a base64 file and checks what it really is by its first bytes,
 * never by its name or the type the browser claims.
 */
export function decodeFile(
  input: string,
  opts: { maxBytes: number; allowPdf: boolean },
): { bytes: Buffer; mime: string; ext: string } {
  const base64 = input.replace(/^data:[a-z/+.-]+;base64,/i, '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new BadRequestException('That file could not be read.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 100) throw new BadRequestException('That file is empty or too small.');
  if (bytes.length > opts.maxBytes) {
    throw new BadRequestException(`That file is over ${Math.round(opts.maxBytes / 1024 / 1024 * 10) / 10} MB. Take a photo instead, or a smaller scan.`);
  }
  const types = opts.allowPdf ? [...TYPES, PDF] : TYPES;
  const type = types.find((t) => t.magic.every((b, i) => bytes[i] === b));
  if (!type || (type.ext === 'webp' && bytes.subarray(8, 12).toString('ascii') !== 'WEBP')) {
    throw new BadRequestException(opts.allowPdf ? 'Upload a photo (JPEG, PNG, WebP) or a PDF.' : 'Upload a JPEG, PNG or WebP photo.');
  }
  return { bytes, mime: type.mime, ext: type.ext };
}

/** Decodes a base64 image (with or without a data: prefix) and checks what it really is. */
export function decodeSelfie(input: string): { bytes: Buffer; mime: string; ext: string } {
  const base64 = input.replace(/^data:image\/[a-z]+;base64,/i, '').replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new BadRequestException('The selfie is not a valid image.');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 100) throw new BadRequestException('The selfie is empty or too small.');
  if (bytes.length > MAX_BYTES) throw new BadRequestException('The selfie is over 1 MB. Retake it at a lower quality.');
  const type = TYPES.find((t) => t.magic.every((b, i) => bytes[i] === b));
  if (!type || (type.ext === 'webp' && bytes.subarray(8, 12).toString('ascii') !== 'WEBP')) {
    throw new BadRequestException('The selfie must be a JPEG, PNG or WebP photo.');
  }
  return { bytes, ...type };
}

@Injectable()
export class SelfieStorageService {
  private readonly log = new Logger(SelfieStorageService.name);

  private config() {
    const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const bucket = process.env.SELFIE_BUCKET ?? 'attendance-selfies';
    if (!url || !key) return null;
    return { url, key, bucket };
  }

  get enabled(): boolean {
    return this.config() !== null;
  }

  /** Stores bytes at a path in a private bucket. */
  async put(bucket: string, path: string, bytes: Buffer, mime: string): Promise<void> {
    const cfg = this.config();
    if (!cfg) throw new ServiceUnavailableException('File storage is not set up on the server.');
    const res = await fetch(`${cfg.url}/storage/v1/object/${bucket}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.key}`, apikey: cfg.key, 'Content-Type': mime, 'x-upsert': 'false' },
      body: bytes,
    });
    if (!res.ok) {
      this.log.error(`Upload to ${bucket} failed: ${res.status} ${await res.text().catch(() => '')}`);
      throw new ServiceUnavailableException('The file could not be saved. Try again.');
    }
  }

  async removeFrom(bucket: string, paths: string[]): Promise<void> {
    const cfg = this.config();
    if (!cfg || paths.length === 0) return;
    await fetch(`${cfg.url}/storage/v1/object/${bucket}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.key}`, apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: paths }),
    }).catch(() => undefined);
  }

  async signedUrlsIn(bucket: string, paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const cfg = this.config();
    if (!cfg || paths.length === 0) return out;
    try {
      const res = await fetch(`${cfg.url}/storage/v1/object/sign/${bucket}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.key}`, apikey: cfg.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS, paths }),
      });
      if (!res.ok) return out;
      const rows = (await res.json()) as Array<{ path: string; signedURL?: string; error?: string | null }>;
      for (const r of rows) if (r.signedURL && !r.error) out.set(r.path, `${cfg.url}/storage/v1${r.signedURL}`);
    } catch (e) {
      this.log.warn(`Could not sign URLs in ${bucket}: ${(e as Error).message}`);
    }
    return out;
  }

  /** Stores the selfie and returns its object path. */
  async upload(tenantId: string, employeeId: string, at: Date, input: string): Promise<string> {
    const cfg = this.config();
    if (!cfg) throw new ServiceUnavailableException('Selfie storage is not set up on the server.');
    const { bytes, mime, ext } = decodeSelfie(input);
    const day = at.toISOString().slice(0, 10);
    const path = `${tenantId}/${employeeId}/${day}/${randomUUID()}.${ext}`;
    const res = await fetch(`${cfg.url}/storage/v1/object/${cfg.bucket}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.key}`, apikey: cfg.key, 'Content-Type': mime, 'x-upsert': 'false' },
      body: bytes,
    });
    if (!res.ok) {
      this.log.error(`Selfie upload failed: ${res.status} ${await res.text().catch(() => '')}`);
      throw new ServiceUnavailableException('The selfie could not be saved. Try again.');
    }
    return path;
  }

  /** Best-effort removal, used when the punch that carried the selfie is refused. */
  async remove(path: string): Promise<void> {
    const cfg = this.config();
    if (!cfg) return;
    await fetch(`${cfg.url}/storage/v1/object/${cfg.bucket}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.key}`, apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: [path] }),
    }).catch(() => undefined);
  }

  /** Short-lived viewing links for several selfies at once. Missing ones are left out. */
  async signedUrls(paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const cfg = this.config();
    if (!cfg || paths.length === 0) return out;
    try {
      const res = await fetch(`${cfg.url}/storage/v1/object/sign/${cfg.bucket}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.key}`, apikey: cfg.key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS, paths }),
      });
      if (!res.ok) return out;
      const rows = (await res.json()) as Array<{ path: string; signedURL?: string; error?: string | null }>;
      for (const r of rows) if (r.signedURL && !r.error) out.set(r.path, `${cfg.url}/storage/v1${r.signedURL}`);
    } catch (e) {
      this.log.warn(`Could not sign selfie URLs: ${(e as Error).message}`);
    }
    return out;
  }
}
