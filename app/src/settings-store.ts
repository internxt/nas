import fs from 'node:fs';
import path from 'node:path';
import { SyncMode } from '@internxt/sync-core';

export interface AppSettings {
  localRootPath: string;
  syncMode: SyncMode;
  /** Whether sync was left running, so it resumes after a NAS reboot or package restart. */
  syncEnabled: boolean;
}

const DEFAULTS: AppSettings = { localRootPath: '', syncMode: 'bidirectional', syncEnabled: false };

export interface SettingsStoreConfig {
  filePath: string;
}

export class SettingsStore {
  public static readonly instance: SettingsStore = new SettingsStore();
  private static filePath?: string;

  public static readonly configure = (config: SettingsStoreConfig): void => {
    SettingsStore.filePath = config.filePath;
  };

  private static readonly getFilePath = (): string => {
    if (!SettingsStore.filePath) throw new Error('SettingsStore.configure() must be called before use');
    return SettingsStore.filePath;
  };

  public read = (): AppSettings => {
    try {
      return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SettingsStore.getFilePath(), 'utf8')) };
    } catch {
      return { ...DEFAULTS };
    }
  };

  public update = (patch: Partial<AppSettings>): AppSettings => {
    const filePath = SettingsStore.getFilePath();
    const settings = { ...this.read(), ...patch };
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(`${filePath}.tmp`, JSON.stringify(settings, null, 2));
    fs.renameSync(`${filePath}.tmp`, filePath);
    return settings;
  };
}
