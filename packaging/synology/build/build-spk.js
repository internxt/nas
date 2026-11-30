// Builds InternxtSync-<version>.spk from ../../app and the sibling packaging/synology
// metadata, following the structure documented at help.synology.com/developer-guide
// (outer container = plain tar; package.tgz = gzip tar of the payload extracted to
// /var/packages/<pkg>/target/).
//
// Written to run on the developer's machine (including Windows), which is why tar
// entries are built by hand with tar-stream instead of relying on the host filesystem's
// permission bits: Windows has no concept of a Unix execute bit, so scripts/start-stop-status
// needs its 0755 mode set explicitly or DSM won't be able to run it after install.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execSync } = require('node:child_process');
const tarStream = require('tar-stream');

const SYNOLOGY_DIR = path.resolve(__dirname, '..');
const APP_DIR = path.resolve(SYNOLOGY_DIR, '..', '..', 'app');
const SYNC_CORE_DIR = path.resolve(APP_DIR, '..', '..', 'sync-core');
const ENV_FILE = path.join(APP_DIR, '.env');
const STAGE_DIR = path.join(SYNOLOGY_DIR, '.stage');
const OUT_DIR = path.join(SYNOLOGY_DIR, 'dist');

// Bundled Node runtime: the package brings its own binary instead of depending
// on Synology's Node.js_v22 package, so installing it is the only step a user
// needs (no separate runtime to find in Package Center first). x64 only for
// now; ARM-based Synology models aren't supported until this is extended with
// a second pinned tarball/checksum for linux-arm64.
const NODE_VERSION = '24.22.3';
const NODE_TARBALL_NAME = `node-v${NODE_VERSION}-linux-x64.tar.gz`;
const NODE_TARBALL_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL_NAME}`;
const NODE_TARBALL_SHA256 = '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2';
const NODE_CACHE_DIR = path.join(__dirname, '.node-cache');

function readInfoField(infoText, field) {
  const match = infoText.match(new RegExp(`^${field}="([^"]*)"`, 'm'));
  if (!match) throw new Error(`INFO is missing required field "${field}"`);
  return match[1];
}

function run(cmd, cwd) {
  console.log(`\n> ${cmd}  (cwd: ${cwd})`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}

function addFileEntry(pack, name, absPath, mode) {
  pack.entry({ name, mode }, fs.readFileSync(absPath));
}

function addDirEntries(pack, baseDir, relDir, modeOverrides) {
  const absDir = path.join(baseDir, relDir);
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      pack.entry({ name: `${relPath}/`, type: 'directory', mode: 0o755 });
      addDirEntries(pack, baseDir, relPath, modeOverrides);
    } else {
      addFileEntry(pack, relPath, absPath, modeOverrides[relPath] ?? 0o644);
    }
  }
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function getNodeTarball() {
  const cachedPath = path.join(NODE_CACHE_DIR, NODE_TARBALL_NAME);
  if (fs.existsSync(cachedPath)) {
    const cached = fs.readFileSync(cachedPath);
    if (sha256(cached) === NODE_TARBALL_SHA256) return cached;
    console.log('Cached Node tarball failed checksum, re-downloading...');
  }

  console.log(`Downloading Node.js v${NODE_VERSION} (linux-x64) from nodejs.org...`);
  const res = await fetch(NODE_TARBALL_URL);
  if (!res.ok) throw new Error(`Failed to download Node tarball: HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());

  const digest = sha256(buffer);
  if (digest !== NODE_TARBALL_SHA256) {
    throw new Error(`Node tarball checksum mismatch: expected ${NODE_TARBALL_SHA256}, got ${digest}`);
  }

  fs.mkdirSync(NODE_CACHE_DIR, { recursive: true });
  fs.writeFileSync(cachedPath, buffer);
  return buffer;
}

function extractNodeBinary(tarballBuffer, destPath) {
  return new Promise((resolve, reject) => {
    const extract = tarStream.extract();
    let found = false;

    extract.on('entry', (header, stream, next) => {
      if (!found && header.type === 'file' && header.name.endsWith('/bin/node')) {
        found = true;
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        const out = fs.createWriteStream(destPath);
        stream.pipe(out);
        out.on('close', next);
        out.on('error', reject);
      } else {
        stream.resume();
        next();
      }
    });
    extract.on('finish', () => {
      if (!found) return reject(new Error('bin/node not found inside the Node tarball'));
      fs.chmodSync(destPath, 0o755);
      resolve();
    });
    extract.on('error', reject);

    const gunzip = zlib.createGunzip();
    gunzip.on('error', reject);
    gunzip.pipe(extract);
    gunzip.end(tarballBuffer);
  });
}

function buildTar({ outFile, baseDir, rootEntries, modeOverrides = {}, gzip }) {
  return new Promise((resolve, reject) => {
    const pack = tarStream.pack();
    const outStream = fs.createWriteStream(outFile);
    outStream.on('close', resolve);
    outStream.on('error', reject);
    pack.on('error', reject);

    const destination = gzip ? zlib.createGzip() : outStream;
    if (gzip) {
      pack.pipe(destination).pipe(outStream);
    } else {
      pack.pipe(outStream);
    }

    for (const rel of rootEntries) {
      const abs = path.join(baseDir, rel);
      const stat = fs.statSync(abs);
      if (stat.isDirectory()) {
        pack.entry({ name: `${rel}/`, type: 'directory', mode: 0o755 });
        addDirEntries(pack, baseDir, rel, modeOverrides);
      } else {
        addFileEntry(pack, rel, abs, modeOverrides[rel] ?? 0o644);
      }
    }
    pack.finalize();
  });
}

async function main() {
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  if (!fs.existsSync(ENV_FILE)) {
    throw new Error(`${ENV_FILE} is missing. Copy app/.env.example to app/.env and fill it in.`);
  }

  console.log('== 1/6: building sync-core and app (tsc) ==');
  run('npm run build', SYNC_CORE_DIR);
  run('npm run build', APP_DIR);

  console.log('\n== 2/6: assembling payload (what gets extracted to target/) ==');
  const payloadDir = path.join(STAGE_DIR, 'payload');
  const payloadAppDir = path.join(payloadDir, 'app');
  const payloadUiDir = path.join(payloadDir, 'ui');
  fs.mkdirSync(payloadAppDir, { recursive: true });

  fs.cpSync(path.join(APP_DIR, 'dist'), path.join(payloadAppDir, 'dist'), { recursive: true });
  fs.cpSync(path.join(APP_DIR, 'public'), path.join(payloadAppDir, 'public'), { recursive: true });
  fs.copyFileSync(ENV_FILE, path.join(payloadAppDir, '.env'));
  fs.copyFileSync(path.join(APP_DIR, 'package-lock.json'), path.join(payloadAppDir, 'package-lock.json'));

  // app/ depends on the sibling sync-core through a relative file: path, which
  // doesn't resolve from here. Point it at the absolute path and install with
  // --install-links so the package gets a real copy instead of a symlink.
  const appPackage = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
  appPackage.dependencies['@internxt/sync-core'] = `file:${SYNC_CORE_DIR.split(path.sep).join('/')}`;
  fs.writeFileSync(path.join(payloadAppDir, 'package.json'), JSON.stringify(appPackage, null, 2));
  run('npm install --omit=dev --install-links', payloadAppDir);
  fs.rmSync(path.join(payloadAppDir, 'package-lock.json'), { force: true });

  // DSM serves this directory itself (INFO's dsmuidir="ui"): the App Config and
  // menu icons behind Package Center's "Open" button, plus index.cgi, which
  // checks the DSM session and proxies to the app.
  fs.cpSync(path.join(SYNOLOGY_DIR, 'dsm-ui'), payloadUiDir, { recursive: true });

  console.log('\n== 3/6: bundling Node.js runtime ==');
  const nodeTarball = await getNodeTarball();
  await extractNodeBinary(nodeTarball, path.join(payloadAppDir, 'bin', 'node'));

  console.log('\n== 4/6: packing package.tgz ==');
  const outerDir = path.join(STAGE_DIR, 'outer');
  fs.mkdirSync(outerDir, { recursive: true });
  await buildTar({
    outFile: path.join(outerDir, 'package.tgz'),
    baseDir: payloadDir,
    rootEntries: ['app', 'ui'],
    modeOverrides: {
      'app/bin/node': 0o755,
      'app/.env': 0o600,
      'ui/index.cgi': 0o755,
    },
    gzip: true,
  });

  console.log('== 5/6: assembling outer package contents ==');
  const infoText = fs.readFileSync(path.join(SYNOLOGY_DIR, 'INFO'), 'utf8');
  fs.copyFileSync(path.join(SYNOLOGY_DIR, 'INFO'), path.join(outerDir, 'INFO'));
  fs.cpSync(path.join(SYNOLOGY_DIR, 'scripts'), path.join(outerDir, 'scripts'), { recursive: true });
  fs.cpSync(path.join(SYNOLOGY_DIR, 'conf'), path.join(outerDir, 'conf'), { recursive: true });
  fs.copyFileSync(
    path.join(SYNOLOGY_DIR, 'PACKAGE_ICON.PNG'),
    path.join(outerDir, 'PACKAGE_ICON.PNG'),
  );
  fs.copyFileSync(
    path.join(SYNOLOGY_DIR, 'PACKAGE_ICON_256.PNG'),
    path.join(outerDir, 'PACKAGE_ICON_256.PNG'),
  );

  console.log('\n== 6/6: packing the .spk (plain tar, no gzip) ==');
  const pkgName = readInfoField(infoText, 'package');
  const version = readInfoField(infoText, 'version');
  const outFile = path.join(OUT_DIR, `${pkgName}-${version}.spk`);
  await buildTar({
    outFile,
    baseDir: outerDir,
    rootEntries: ['INFO', 'package.tgz', 'scripts', 'conf', 'PACKAGE_ICON.PNG', 'PACKAGE_ICON_256.PNG'],
    modeOverrides: {
      'scripts/start-stop-status': 0o755,
      'scripts/preuninst': 0o755,
    },
    gzip: false,
  });

  console.log(`\nBuilt ${outFile}`);
  return outFile;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
