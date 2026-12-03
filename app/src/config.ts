import fs from 'node:fs';
import path from 'node:path';

const APP_DIR = path.join(__dirname, '..');
const ENV_FILE = path.join(APP_DIR, '.env');

if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

function required(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not set. Copy app/.env.example to app/.env and fill it in.`);
  return value;
}

const packageJson = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')) as {
  clientName: string;
  version: string;
};

export const config = {
  port: Number(process.env.PORT ?? 8080),
  dataDir: process.env.INTERNXT_DATA_DIR ?? path.join(APP_DIR, '.data'),
  publicDir: path.join(APP_DIR, 'dist', 'public'),
  driveApiUrl: required('DRIVE_NEW_API_URL'),
  networkUrl: required('NETWORK_URL'),
  appCryptoSecret: required('APP_CRYPTO_SECRET'),
  appDetails: {
    clientName: packageJson.clientName,
    clientVersion: packageJson.version,
    desktopHeader: required('DESKTOP_HEADER'),
  },
};
