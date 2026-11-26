import { NativeModules } from 'react-native';
import { parseAcceptanceTarget } from './connection';

/** Optional override. Implementations storing tokens should use secure storage. */
export interface AcceptanceAddressStorage {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
}
interface AddressNativeModule {
  getAcceptanceAddress?: () => Promise<string | null>;
  setAcceptanceAddress?: (address: string) => Promise<unknown>;
}
const native = NativeModules.UiAcceptanceModule as AddressNativeModule | undefined;
/** A token is never persisted in ordinary device preferences. */
export const nativeAddressStorage: AcceptanceAddressStorage = {
  async get() { return native?.getAcceptanceAddress?.() ?? null; },
  async set(value) {
    const trimmed = value.trim();
    if (trimmed && parseAcceptanceTarget(trimmed).token) {
      // Replace any previously stored address, but keep the token for the active session only.
      await native?.setAcceptanceAddress?.('');
      return;
    }
    await native?.setAcceptanceAddress?.(trimmed);
  },
};
