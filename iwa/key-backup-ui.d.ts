type Keys = Partial<Record<'watchmode' | 'tmdb' | 'omdb', string>>;

export function mountKeyBackup(container: HTMLElement, actions: {
  readKeys: () => Keys;
  restoreKeys?: (keys: Keys) => Promise<void>;
}): { passphrase: HTMLInputElement; reset: () => void };
