/* Pure Web Crypto AES-GCM-256 + PBKDF2-SHA256 passphrase encryption for local backups (zero dependencies) */

const KDF_ITERATIONS = 150000;

export function supportsCrypto() {
  return typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.getRandomValues === 'function';
}

function bytesToB64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase, salt, iterations) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedBackup(obj) {
  return !!(
    obj
    && typeof obj === 'object'
    && obj.app === 'monthly-budget-planner'
    && obj.encrypted === true
    && typeof obj.salt === 'string'
    && typeof obj.iv === 'string'
    && typeof obj.ct === 'string'
  );
}

export async function encryptBackup(payload, passphrase) {
  if (!supportsCrypto()) throw new Error('Web Crypto is not available in this context.');
  const pass = String(passphrase || '');
  if (!pass) throw new Error('Passphrase is required.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pass, salt, KDF_ITERATIONS);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  return {
    app: 'monthly-budget-planner',
    v: 4,
    encrypted: true,
    kdf: 'PBKDF2-SHA256',
    iter: KDF_ITERATIONS,
    alg: 'AES-GCM-256',
    savedAt: payload?.savedAt || Date.now(),
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    ct: bytesToB64(ct),
  };
}

export async function decryptBackup(envelope, passphrase) {
  if (!supportsCrypto()) throw new Error('Web Crypto is not available in this context.');
  if (!isEncryptedBackup(envelope)) throw new Error('Invalid encrypted backup format.');
  const pass = String(passphrase || '');
  if (!pass) throw new Error('Passphrase is required.');
  const iter = Math.min(2000000, Math.max(10000, Math.round(+envelope.iter || KDF_ITERATIONS)));
  const salt = b64ToBytes(envelope.salt);
  const iv = b64ToBytes(envelope.iv);
  const ct = b64ToBytes(envelope.ct);
  const key = await deriveKey(pass, salt, iter);
  let plainBuf;
  try {
    plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  } catch {
    throw new Error('WRONG_PASSPHRASE');
  }
  const text = new TextDecoder().decode(plainBuf);
  const parsed = JSON.parse(text);
  if (!parsed || parsed.app !== 'monthly-budget-planner' || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('INVALID_PAYLOAD');
  }
  return parsed;
}

async function deriveBits(pin, salt, iterations) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(pin || '')),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    256
  ));
}

export async function hashPin(pin) {
  if (!supportsCrypto()) throw new Error('Web Crypto is not available in this context.');
  const clean = String(pin || '').trim();
  if (clean.length < 4) throw new Error('PIN must be at least 4 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await deriveBits(clean, salt, KDF_ITERATIONS);
  return {
    salt: bytesToB64(salt),
    hash: bytesToB64(bits),
    iter: KDF_ITERATIONS,
    autoLock: true,
  };
}

export async function verifyPin(pin, pinLock) {
  if (!supportsCrypto() || !pinLock?.salt || !pinLock?.hash) return false;
  const iter = Math.min(2000000, Math.max(10000, Math.round(+pinLock.iter || KDF_ITERATIONS)));
  const salt = b64ToBytes(pinLock.salt);
  const expected = b64ToBytes(pinLock.hash);
  const actual = await deriveBits(String(pin || '').trim(), salt, iter);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

