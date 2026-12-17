import { randomInt } from 'node:crypto';

/** No 0/O, 1/I/L — the code is read off paper and typed by hand. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const VERIFY_CODE_RE = /^OTS-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

/** "ລະຫັດກວດສອບ" printed on a certificate, e.g. `OTS-7K4Q-92XM`. */
export function newVerifyCode(pick: (max: number) => number = randomInt): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[pick(ALPHABET.length)]).join('');
  return `OTS-${part()}-${part()}`;
}

/** Spaces / lower case are forgiven: "ots-7k4q-92xm " → "OTS-7K4Q-92XM". */
export const normalizeKey = (key: string): string => {
  const up = key.trim().toUpperCase();
  return VERIFY_CODE_RE.test(up) ? up : key.trim();
};

export const CERTIFICATE_STATUS_LO = { ISSUED: 'ໃຊ້ໄດ້', REVOKED: 'ຖອນແລ້ວ' } as const;
