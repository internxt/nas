import { constants } from 'node:fs';
import { access, readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface FolderEntry {
  name: string;
  path: string;
}

export interface FolderListing {
  /** '' when listing the roots themselves. */
  path: string;
  parent: string | null;
  folders: FolderEntry[];
}

function isHidden(name: string): boolean {
  // Dotfiles plus Synology's internal @eaDir, @tmp, #recycle, #snapshot...
  return name.startsWith('.') || name.startsWith('@') || name.startsWith('#');
}

function isInside(target: string, root: string): boolean {
  return target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

/**
 * Lets the UI pick a folder on the NAS. Browsing is confined to the
 * storage roots (Synology's /volumeN, or the home directory when running
 * elsewhere), checked on the real path so a symlink can't lead outside.
 */
export class FolderBrowser {
  public static readonly getRoots = async (): Promise<string[]> => {
    const entries = await readdir('/', { withFileTypes: true }).catch(() => []);
    const volumes = entries.filter((e) => e.isDirectory() && /^volume\d+$/.test(e.name)).map((e) => `/${e.name}`);
    return volumes.length > 0 ? volumes : [os.homedir()];
  };

  /** Resolves the real path of an existing directory inside the roots, or undefined. */
  public static readonly resolveAllowed = async (requestedPath: string): Promise<string | undefined> => {
    if (!path.isAbsolute(requestedPath)) return undefined;
    const real = await realpath(requestedPath).catch(() => undefined);
    if (!real || !(await stat(real)).isDirectory()) return undefined;

    const roots = await Promise.all((await FolderBrowser.getRoots()).map((root) => realpath(root).catch(() => root)));
    return roots.some((root) => isInside(real, root)) ? real : undefined;
  };

  public static readonly isWritable = async (folder: string): Promise<boolean> => {
    return access(folder, constants.R_OK | constants.W_OK)
      .then(() => true)
      .catch(() => false);
  };

  public static readonly list = async (requestedPath: string): Promise<FolderListing | undefined> => {
    const roots = await FolderBrowser.getRoots();
    if (!requestedPath) {
      return { path: '', parent: null, folders: roots.map((root) => ({ name: root, path: root })) };
    }

    const current = await FolderBrowser.resolveAllowed(requestedPath);
    if (!current) return undefined;

    const entries = await readdir(current, { withFileTypes: true });
    const folders = entries
      .filter((e) => e.isDirectory() && !e.isSymbolicLink() && !isHidden(e.name))
      .map((e) => ({ name: e.name, path: path.join(current, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const realRoots = await Promise.all(roots.map((root) => realpath(root).catch(() => root)));
    const parent = realRoots.includes(current) ? '' : path.dirname(current);
    return { path: current, parent, folders };
  };
}
