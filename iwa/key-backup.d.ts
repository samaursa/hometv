export const keyBackupFileName: string;
export const maxKeyBackupBytes: number;
export const keyBackupProviders: readonly ['watchmode', 'tmdb', 'omdb'];
export type KeyBackupProvider = typeof keyBackupProviders[number];
export type KeyBackup = Partial<Record<KeyBackupProvider, string>>;

export function isValidKeyBackupPassphrase(passphrase: unknown): boolean;
export function encodeKeyBackup(keys: KeyBackup, passphrase: string): Promise<string>;
export function decodeKeyBackup(serialized: string, passphrase: string): Promise<KeyBackup>;
