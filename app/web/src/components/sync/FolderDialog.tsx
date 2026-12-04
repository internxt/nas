import { Button, Modal } from '@internxt/ui';
import { CaretRight, Folder } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { AppState, FolderListing } from '../../types';

interface FolderDialogProps {
  isOpen: boolean;
  initialPath: string;
  onClose: () => void;
  onSelected: (state: AppState) => void;
}

export default function FolderDialog({ isOpen, initialPath, onClose, onSelected }: Readonly<FolderDialogProps>) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadFolder = async (folderPath: string) => {
    setError(null);
    try {
      setListing(await api<FolderListing>('GET', `api/folders?path=${encodeURIComponent(folderPath)}`));
    } catch (loadError) {
      setError((loadError as Error).message);
    }
  };

  useEffect(() => {
    if (isOpen) loadFolder(initialPath);
  }, [isOpen, initialPath]);

  const select = async () => {
    if (!listing?.path) return;
    setSaving(true);
    setError(null);
    try {
      onSelected(await api<AppState>('PUT', 'api/settings', { localRootPath: listing.path }));
      onClose();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} maxWidth="max-w-lg">
      <div className="flex flex-col space-y-4">
        <h2 className="text-xl font-medium text-gray-100">Elegir carpeta</h2>
        <p className="break-all rounded-lg bg-gray-5 px-3 py-2 font-mono text-sm text-gray-80">
          {listing?.path || 'Volúmenes del NAS'}
        </p>
        <ul className="max-h-80 divide-y divide-gray-10 overflow-y-auto rounded-lg border border-gray-10">
          {listing?.folders.map((folder) => (
            <li key={folder.path}>
              <button
                type="button"
                onClick={() => loadFolder(folder.path)}
                className="flex w-full items-center space-x-3 px-4 py-3 text-left text-gray-80 hover:bg-gray-5"
              >
                <Folder className="h-5 w-5 shrink-0 text-primary" weight="fill" />
                <span className="flex-1 truncate">{folder.name}</span>
                <CaretRight className="h-4 w-4 shrink-0 text-gray-40" />
              </button>
            </li>
          ))}
          {listing?.folders.length === 0 && <li className="px-4 py-3 text-gray-50">No hay subcarpetas.</li>}
        </ul>
        {error && <p className="rounded-lg bg-red/10 px-3 py-2 text-sm text-red">{error}</p>}
        <div className="flex items-center space-x-2">
          <Button
            variant="secondary"
            disabled={listing?.parent === null || listing === null}
            onClick={() => listing?.parent != null && loadFolder(listing.parent)}
          >
            Subir un nivel
          </Button>
          <span className="flex-1" />
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!listing?.path} loading={saving} onClick={select}>
            Usar esta carpeta
          </Button>
        </div>
      </div>
    </Modal>
  );
}
