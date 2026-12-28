import { generateKeyPairSync, sign } from 'node:crypto';

/**
 * A certificate that a server under test shows, for one name and signed by itself: made as the
 * suite starts, since one that is kept would end some day, and Node.js makes none.
 */

/** The tags of what a certificate is written of (X.690), and those of its own fields (RFC 5280). */
const TAG = {
  bits: 0x03,
  dnsName: 0x82,
  extensions: 0xa3,
  integer: 0x02,
  octets: 0x04,
  sequence: 0x30,
  set: 0x31,
  text: 0x0c,
  time: 0x17,
  version: 0xa0,
};

/** Object identifiers, written as a certificate has them. */
const COMMON_NAME = Buffer.from([0x06, 3, 0x55, 4, 3]);
const SUBJECT_ALTERNATIVE_NAME = Buffer.from([0x06, 3, 0x55, 0x1d, 0x11]);
const ECDSA_WITH_SHA256 = Buffer.from([0x06, 8, 0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2]);

function lengthOf({ length }: Buffer): number[] {
  if (length < 0x80) return [length];
  return length < 0x1_00 ? [0x81, length] : [0x82, Math.floor(length / 0x1_00), length % 0x1_00];
}

function tagged(tag: keyof typeof TAG, ...parts: readonly Buffer[]): Buffer {
  const value = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([TAG[tag], ...lengthOf(value)]), value]);
}

/** The time that many days from now, as a certificate has it: `261227045900Z`. */
function days(fromNow: number): Buffer {
  // eslint-disable-next-line unicorn/prefer-temporal -- This package is typed without Temporal, which Workers do not have.
  const digits = new Date(Date.now() + fromNow * 86_400_000).toISOString().replaceAll(/\D/gu, '');
  return tagged('time', Buffer.from(`${digits.slice(2, 14)}Z`));
}

export interface Certificate {
  readonly cert: string;
  readonly key: string;
}

function pem(encoded: Buffer): string {
  const lines = encoded.toString('base64').replaceAll(/.{64}/gu, '$&\n');
  return `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`;
}

export function selfSigned(name: string): Certificate {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const text = Buffer.from(name);
  const version = tagged('integer', Buffer.from([2]));
  const serialNumber = tagged('integer', Buffer.from([1]));
  const algorithm = tagged('sequence', ECDSA_WITH_SHA256);
  const commonName = tagged('sequence', COMMON_NAME, tagged('text', text));
  const issuer = tagged('sequence', tagged('set', commonName));
  const names = tagged('sequence', tagged('dnsName', text));
  const extension = tagged('sequence', SUBJECT_ALTERNATIVE_NAME, tagged('octets', names));
  const contents = tagged(
    'sequence',
    tagged('version', version),
    serialNumber,
    algorithm,
    issuer,
    tagged('sequence', days(-1), days(2)),
    issuer,
    publicKey.export({ type: 'spki', format: 'der' }),
    tagged('extensions', tagged('sequence', extension)),
  );
  const signature = tagged('bits', Buffer.alloc(1), sign('sha256', contents, privateKey));
  return {
    cert: pem(tagged('sequence', contents, algorithm, signature)),
    key: String(privateKey.export({ type: 'pkcs8', format: 'pem' })),
  };
}
