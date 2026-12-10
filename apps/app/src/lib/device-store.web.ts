/** Web: localStorage, guarded for server rendering and private modes. */
export const deviceStore = {
  get(key: string): string | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    } catch {
      // Quota or privacy mode: keep the in-memory value.
    }
  },
};
