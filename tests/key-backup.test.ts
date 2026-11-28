import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import {
  decodeKeyBackup, encodeKeyBackup, isValidKeyBackupPassphrase, maxKeyBackupBytes,
} from "../iwa/key-backup.js";

const passphrase = " purple rain 🎵 ";
const keys = {
  watchmode: "fixture-watchmode-key",
  tmdb: "fixture-tmdb-token",
  omdb: "fixture-omdb-key",
};

test("encrypted backups round-trip and use separate random salt and IV per export", async () => {
  const first = await encodeKeyBackup(keys, passphrase);
  const second = await encodeKeyBackup(keys, passphrase);
  assert.deepEqual(await decodeKeyBackup(first, passphrase), keys);
  for (const plaintext of [...Object.keys(keys), ...Object.values(keys), passphrase]) {
    assert.equal(first.includes(plaintext), false);
  }

  const firstEnvelope = JSON.parse(first);
  const secondEnvelope = JSON.parse(second);
  assert.notEqual(firstEnvelope.salt, secondEnvelope.salt);
  assert.notEqual(firstEnvelope.iv, secondEnvelope.iv);
  assert.notEqual(firstEnvelope.ciphertext, secondEnvelope.ciphertext);
});

test("the wrong passphrase and tampered ciphertext or IV fail authentication", async () => {
  const backup = await encodeKeyBackup({ tmdb: keys.tmdb }, passphrase);
  assert.deepEqual(await decodeKeyBackup(backup, passphrase), { tmdb: keys.tmdb });
  await assert.rejects(decodeKeyBackup(backup, passphrase.trim()), /passphrase is incorrect/);

  const envelope = JSON.parse(backup);
  for (const field of ["ciphertext", "iv", "salt"]) {
    const changedBytes = Buffer.from(envelope[field], "base64");
    changedBytes[0] ^= 1;
    const tampered = JSON.stringify({ ...envelope, [field]: changedBytes.toString("base64") });
    await assert.rejects(decodeKeyBackup(tampered, passphrase), /encrypted backup was damaged/);
  }
});

test("malformed envelopes and unsupported keys are rejected", async () => {
  const envelope = JSON.parse(await encodeKeyBackup(keys, passphrase));
  for (const invalid of [
    "not JSON", "[]", " ".repeat(maxKeyBackupBytes + 1),
    JSON.stringify({ ...envelope, version: 2 }),
    JSON.stringify({ ...envelope, iterations: 1 }),
    JSON.stringify({ ...envelope, iv: "%%%" }),
    JSON.stringify({ ...envelope, salt: "AA==" }),
    JSON.stringify({ ...envelope, ciphertext: `${envelope.ciphertext}\n` }),
  ]) {
    await assert.rejects(decodeKeyBackup(invalid, passphrase), /valid encrypted HomeTV API key backup/);
  }

  for (const invalid of [
    {}, { omdb: "" }, { omdb: "x".repeat(2049) }, { tmdb: "foo\nbar" },
    { omdb: keys.omdb, netflix: "another credential" },
  ]) {
    await assert.rejects(encodeKeyBackup(invalid, passphrase), /valid encrypted HomeTV API key backup/);
  }

  // Independently authenticate a payload with a field the export API would refuse to serialize.
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(passphrase, salt, 600_000, 32, "sha256");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("HomeTV API key backup v1"));
  const body = cipher.update(JSON.stringify({ watchmode: keys.watchmode, netflix: "other" }));
  const ciphertext = Buffer.concat([body, cipher.final(), cipher.getAuthTag()]).toString("base64");
  await assert.rejects(
    decodeKeyBackup(JSON.stringify({
      ...envelope, salt: salt.toString("base64"), iv: iv.toString("base64"), ciphertext,
    }), passphrase),
    /valid encrypted HomeTV API key backup/,
  );
});

test("passphrase length counts Unicode characters and excludes malformed input", () => {
  assert.equal(isValidKeyBackupPassphrase("🎵".repeat(12)), true);
  assert.equal(isValidKeyBackupPassphrase("🎵".repeat(11)), false);
  assert.equal(isValidKeyBackupPassphrase("🎵".repeat(256)), true);
  assert.equal(isValidKeyBackupPassphrase("a".repeat(257)), false);
  assert.equal(isValidKeyBackupPassphrase(" ".repeat(12)), false);
  assert.equal(isValidKeyBackupPassphrase("a".repeat(12) + "\uD800"), false);
});
