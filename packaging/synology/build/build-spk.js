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
const { execSync } = require('node:child_process');
const tarStream = require('tar-stream');

const SYNOLOGY_DIR = path.resolve(__dirname, '..');
const APP_DIR = path.resolve(SYNOLOGY_DIR, '..', '..', 'app');
const STAGE_DIR = path.join(SYNOLOGY_DIR, '.stage');
const OUT_DIR = path.join(SYNOLOGY_DIR, 'dist');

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

  console.log('== 1/5: building app (tsc) ==');
  run('npm run build', APP_DIR);

  console.log('\n== 2/5: assembling payload (what gets extracted to target/) ==');
  const payloadDir = path.join(STAGE_DIR, 'payload');
  const payloadAppDir = path.join(payloadDir, 'app');
  const payloadUiDir = path.join(payloadDir, 'ui');
  fs.mkdirSync(payloadAppDir, { recursive: true });

  fs.cpSync(path.join(APP_DIR, 'dist'), path.join(payloadAppDir, 'dist'), { recursive: true });
  fs.cpSync(path.join(APP_DIR, 'public'), path.join(payloadAppDir, 'public'), { recursive: true });
  fs.copyFileSync(path.join(APP_DIR, 'package.json'), path.join(payloadAppDir, 'package.json'));
  const lockfile = path.join(APP_DIR, 'package-lock.json');
  if (fs.existsSync(lockfile)) {
    fs.copyFileSync(lockfile, path.join(payloadAppDir, 'package-lock.json'));
  }
  // Production-only node_modules, installed in isolation so the app/ dev install
  // (which has devDependencies needed to build) is left untouched.
  run('npm ci --omit=dev', payloadAppDir);
  fs.rmSync(path.join(payloadAppDir, 'package-lock.json'), { force: true });

  // Static files DSM serves directly via INFO's dsmuidir="ui". Merge the generic
  // welcome page (app/public, reusable for QNAP) with the DSM-specific App Config
  // + menu icons (dsm-ui) that make Package Center's "Open" button work.
  fs.cpSync(path.join(APP_DIR, 'public'), payloadUiDir, { recursive: true });
  fs.cpSync(path.join(SYNOLOGY_DIR, 'dsm-ui'), payloadUiDir, { recursive: true });

  console.log('\n== 3/5: packing package.tgz ==');
  const outerDir = path.join(STAGE_DIR, 'outer');
  fs.mkdirSync(outerDir, { recursive: true });
  await buildTar({
    outFile: path.join(outerDir, 'package.tgz'),
    baseDir: payloadDir,
    rootEntries: ['app', 'ui'],
    gzip: true,
  });

  console.log('== 4/5: assembling outer package contents ==');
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

  console.log('\n== 5/5: packing the .spk (plain tar, no gzip) ==');
  const pkgName = readInfoField(infoText, 'package');
  const version = readInfoField(infoText, 'version');
  const outFile = path.join(OUT_DIR, `${pkgName}-${version}.spk`);
  await buildTar({
    outFile,
    baseDir: outerDir,
    rootEntries: ['INFO', 'package.tgz', 'scripts', 'conf', 'PACKAGE_ICON.PNG', 'PACKAGE_ICON_256.PNG'],
    modeOverrides: {
      'scripts/start-stop-status': 0o755,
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
