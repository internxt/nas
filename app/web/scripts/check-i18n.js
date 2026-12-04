// Fails the build when a locale drifts from en.json: missing or extra keys, empty
// texts or different {{placeholders}}. Unknown keys used in code are caught by tsc.
import fs from 'node:fs';
import path from 'node:path';

const LOCALES_DIR = path.join(import.meta.dirname, '..', 'src', 'i18n', 'locales');
const BASE_LOCALE = 'en';

const readLocale = (locale) => JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'));

const flatten = (object, prefix = '') =>
  Object.entries(object).flatMap(([key, value]) =>
    typeof value === 'object' && value !== null ? flatten(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]],
  );

const placeholders = (text) => [...text.matchAll(/{{\s*(\w+)/g)].map((match) => match[1]).sort().join(', ');

const base = new Map(flatten(readLocale(BASE_LOCALE)));
const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => path.basename(file, '.json'));

const problems = [];
for (const locale of locales) {
  const texts = new Map(flatten(readLocale(locale)));
  for (const [key, text] of texts) {
    if (typeof text !== 'string' || !text.trim()) problems.push(`${locale}: "${key}" must be a non-empty string`);
    else if (!base.has(key)) problems.push(`${locale}: "${key}" doesn't exist in ${BASE_LOCALE}.json`);
    else if (placeholders(text) !== placeholders(base.get(key)))
      problems.push(`${locale}: "${key}" uses {{${placeholders(text)}}} but ${BASE_LOCALE}.json uses {{${placeholders(base.get(key))}}}`);
  }
  for (const key of base.keys()) {
    if (!texts.has(key)) problems.push(`${locale}: missing "${key}"`);
  }
}

if (problems.length > 0) {
  console.error(`i18n check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  process.exit(1);
}
console.log(`i18n check passed: ${locales.join(', ')} have the same ${base.size} keys.`);
