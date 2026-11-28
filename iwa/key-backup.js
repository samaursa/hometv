export const keyBackupFileName = 'HomeTV-API-keys.encrypted.json';
export const maxKeyBackupBytes = 32 * 1024;
export const keyBackupProviders = Object.freeze(['watchmode', 'tmdb', 'omdb']);

const format = 'HomeTV API key backup';
const version = 1;
const iterations = 600_000;
const saltBytes = 16;
const ivBytes = 12;
const tagBits = 128;
const maxProviderKeyLength = 2048;
const minPassphraseLength = 12;
const maxPassphraseLength = 256;
const encoder = new TextEncoder();
const authenticatedFormat = encoder.encode(`${format} v${version}`);
const envelopeFields = ['format', 'version', 'salt', 'iv', 'ciphertext'];
const invalidBackup = () => new Error('Choose a valid encrypted HomeTV API key backup.');

export function isValidKeyBackupPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length > maxPassphraseLength * 2
    || !passphrase.trim() || /[\uD800-\uDFFF]/u.test(passphrase)) {
    return false;
  }
  const length = [...passphrase].length;
  return length >= minPassphraseLength && length <= maxPassphraseLength;
}

function validatePassphrase(passphrase) {
  if (!isValidKeyBackupPassphrase(passphrase)) {
    throw new Error('Enter a backup passphrase of 12 to 256 characters.');
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object'
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function readProviderKeys(value) {
  if (!isRecord(value)) throw invalidBackup();
  const entries = Object.entries(value);
  if (entries.length === 0 || !entries.every(([provider, key]) =>
    keyBackupProviders.includes(provider) && typeof key === 'string'
    && key.length > 0 && key.length <= maxProviderKeyLength
    && key === key.trim() && !/[\u0000-\u001F\u007F\uD800-\uDFFF]/u.test(key))) {
    throw invalidBackup();
  }
  return Object.fromEntries(entries);
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(value) {
  if (typeof value !== 'string') throw invalidBackup();
  const binary = atob(value);
  if (btoa(binary) !== value) throw invalidBackup();
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function deriveKey(passphrase, salt, usage) {
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

function encryptionParams(iv) {
  return { name: 'AES-GCM', iv, additionalData: authenticatedFormat, tagLength: tagBits };
}

export async function encodeKeyBackup(keys, passphrase) {
  validatePassphrase(passphrase);
  const providerKeys = readProviderKeys(keys);
  const salt = crypto.getRandomValues(new Uint8Array(saltBytes));
  const iv = crypto.getRandomValues(new Uint8Array(ivBytes));
  const key = await deriveKey(passphrase, salt, 'encrypt');
  const plaintext = encoder.encode(JSON.stringify(providerKeys));
  const ciphertext = await crypto.subtle.encrypt(encryptionParams(iv), key, plaintext);
  return JSON.stringify({ format, version, salt: toBase64(salt), iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)) });
}

function readEnvelope(serialized) {
  if (typeof serialized !== 'string' || serialized.length > maxKeyBackupBytes
    || encoder.encode(serialized).length > maxKeyBackupBytes) {
    throw invalidBackup();
  }
  try {
    const envelope = JSON.parse(serialized);
    if (!isRecord(envelope) || Object.keys(envelope).length !== envelopeFields.length
      || !envelopeFields.every(field => Object.hasOwn(envelope, field))
      || envelope.format !== format || envelope.version !== version) {
      throw invalidBackup();
    }
    const salt = fromBase64(envelope.salt);
    const iv = fromBase64(envelope.iv);
    const ciphertext = fromBase64(envelope.ciphertext);
    if (salt.length !== saltBytes || iv.length !== ivBytes || ciphertext.length <= tagBits / 8) {
      throw invalidBackup();
    }
    return { salt, iv, ciphertext };
  } catch {
    throw invalidBackup();
  }
}

export async function decodeKeyBackup(serialized, passphrase) {
  validatePassphrase(passphrase);
  const { salt, iv, ciphertext } = readEnvelope(serialized);
  const key = await deriveKey(passphrase, salt, 'decrypt');
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt(encryptionParams(iv), key, ciphertext);
  } catch {
    throw new Error('The passphrase is incorrect or the encrypted backup was damaged.');
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
    return readProviderKeys(JSON.parse(decoded));
  } catch {
    throw invalidBackup();
  }
}
