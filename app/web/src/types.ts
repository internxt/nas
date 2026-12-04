export type SyncMode = 'bidirectional' | 'upload-only' | 'download-only';

export interface AppState {
  account: { email: string } | null;
  settings: { localRootPath: string; syncMode: SyncMode };
  running: boolean;
  status: 'idle' | 'syncing' | 'paused' | 'error';
  progress: { processedItems: number; totalItems: number };
  lastError: { code: string; message: string; at: string } | null;
  recent: { path: string; direction: 'upload' | 'download'; at: string }[];
}

export interface FolderListing {
  path: string;
  parent: string | null;
  folders: { name: string; path: string }[];
}
