'use client';

// Browser-only archive format v1. Bytes 0..4 identify MSTO and version 1,
// followed by a 16-byte PBKDF2 salt, a 12-byte GCM nonce and ciphertext/tag.
// The authenticated context is reconstructed by the viewer from the record.
export const MAX_ORIGINAL_BYTES = 3 * 1024 * 1024;
export const MIN_PASSPHRASE_LENGTH = 16;

const PREFIX = Uint8Array.of(0x4d, 0x53, 0x54, 0x4f, 1);
const SALT_BYTES = 16;
const IV_OFFSET = PREFIX.length + SALT_BYTES;
const DATA_OFFSET = IV_OFFSET + 12;
const TAG_BYTES = 16;
const PDF_HEADER = Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d);
const MAX_PACKET_BYTES = DATA_OFFSET + MAX_ORIGINAL_BYTES + TAG_BYTES;
const MIN_PACKET_BYTES = DATA_OFFSET + PDF_HEADER.length + TAG_BYTES;
const OPEN_ERROR = 'This original could not be unlocked. Check the unlock phrase and the selected statement.';

function browserCrypto() {
  if (typeof window === 'undefined' || window.isSecureContext !== true || !window.crypto?.subtle) {
    throw new Error('Open the Hub in a secure browser to lock or unlock an original.');
  }
  return window.crypto;
}

function authenticatedContext(context) {
  const { company, accountId, month, statementVersion } = context || {};
  if (!['ktc', 'nextrade', 'rtm'].includes(company) || typeof accountId !== 'string' ||
      !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(accountId) ||
      typeof month !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) ||
      !Number.isInteger(statementVersion) || statementVersion < 0 || statementVersion > 2147483647) {
    throw new Error('Choose a valid company, account, statement month and version.');
  }
  return new TextEncoder().encode(JSON.stringify(['MSTO', 1, company, accountId.toLowerCase(), month, statementVersion]));
}

function base64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  }
  return btoa(parts.join(''));
}

function readPacket(encoded) {
  if (typeof encoded !== 'string' || encoded.length < 4 * Math.ceil(MIN_PACKET_BYTES / 3) ||
      encoded.length > 4 * Math.ceil(MAX_PACKET_BYTES / 3) || encoded.length % 4 !== 0) throw new Error(OPEN_ERROR);
  let packet;
  try {
    const binary = atob(encoded);
    packet = Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch (_) { throw new Error(OPEN_ERROR); }
  if (packet.length < MIN_PACKET_BYTES || packet.length > MAX_PACKET_BYTES || base64(packet) !== encoded ||
      !PREFIX.every((byte, index) => packet[index] === byte)) throw new Error(OPEN_ERROR);
  return packet;
}

function verifyPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || Array.from(passphrase.trim()).length < MIN_PASSPHRASE_LENGTH ||
      new Set(passphrase.trim()).size < 4) {
    throw new Error('Use a unique unlock phrase of at least 16 characters. A password manager can generate one.');
  }
}

async function deriveKey(crypto, passphrase, salt, usage) {
  const bytes = new TextEncoder().encode(passphrase);
  try {
    const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
      material, { name: 'AES-GCM', length: 256 }, false, [usage]);
  } finally { bytes.fill(0); }
}

function gcm(packet, contextBytes) {
  return { name: 'AES-GCM', iv: packet.subarray(IV_OFFSET, DATA_OFFSET), additionalData: contextBytes, tagLength: 128 };
}

export async function sealStatementOriginal(file, passphrase, context) {
  const crypto = browserCrypto();
  const contextBytes = authenticatedContext(context);
  verifyPassphrase(passphrase);
  if (!file || typeof file.arrayBuffer !== 'function' || !Number.isSafeInteger(file.size) ||
      file.size < PDF_HEADER.length || file.size > MAX_ORIGINAL_BYTES ||
      (file.type && file.type.toLowerCase() !== 'application/pdf')) {
    throw new Error('Choose a PDF original up to 3 MiB.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (bytes.length !== file.size || !PDF_HEADER.every((byte, index) => bytes[index] === byte)) {
      throw new Error('Choose a PDF original up to 3 MiB.');
    }
    const packet = new Uint8Array(DATA_OFFSET + bytes.length + TAG_BYTES);
    packet.set(PREFIX);
    crypto.getRandomValues(packet.subarray(PREFIX.length, IV_OFFSET));
    crypto.getRandomValues(packet.subarray(IV_OFFSET, DATA_OFFSET));
    const key = await deriveKey(crypto, passphrase, packet.subarray(PREFIX.length, IV_OFFSET), 'encrypt');
    const sealed = await crypto.subtle.encrypt(gcm(packet, contextBytes), key, bytes);
    packet.set(new Uint8Array(sealed), DATA_OFFSET);
    return base64(packet);
  } finally { bytes.fill(0); }
}

export async function openStatementOriginal(cipherB64, passphrase, context) {
  const crypto = browserCrypto();
  const contextBytes = authenticatedContext(context);
  verifyPassphrase(passphrase);
  const packet = readPacket(cipherB64);
  const key = await deriveKey(crypto, passphrase, packet.subarray(PREFIX.length, IV_OFFSET), 'decrypt');
  let result;
  try {
    result = new Uint8Array(await crypto.subtle.decrypt(gcm(packet, contextBytes), key, packet.subarray(DATA_OFFSET)));
  } catch (_) { throw new Error(OPEN_ERROR); }
  if (!PDF_HEADER.every((byte, index) => result[index] === byte)) {
    result.fill(0);
    throw new Error(OPEN_ERROR);
  }
  // The caller may construct a download Blob and clear the returned bytes.
  return result;
}
