/**
 * Prepare the complete, verified Scripture Threads corpus without a network
 * request or Python in the production build environment.
 *
 * The canonical build commits dist/scripture-threads. Vite empties dist,
 * so copy those shards to public before building. A deliberate corpus refresh
 * may be run with npm run refresh:scripture-threads in a Python-enabled
 * development environment; the next build validates and publishes that copy.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIBLE_BOOKS } from '../src/lib/bibleBooks.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const published = path.join(root, 'dist', 'scripture-threads');
const prepared = path.join(root, 'public', 'scripture-threads');
const source = fs.existsSync(prepared) ? prepared : published;
const manifest = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'));
assert.equal(manifest.license, 'CC BY 4.0', 'Preserve corpus license');
assert.equal(manifest.source, 'OpenBible.info / Treasury of Scripture Knowledge', 'Preserve source attribution');
assert.ok(Number.isSafeInteger(manifest.directedSourceRows) && manifest.directedSourceRows > 250000, 'Incomplete reference corpus');
let chapters = 0;
let verses = 0;
for (const book of BIBLE_BOOKS) {
  for (let chapter = 1; chapter <= book.chapters; chapter++) {
    const file = path.join(source, book.slug, chapter + '.json');
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(data && typeof data === 'object' && !Array.isArray(data), 'Malformed chapter: ' + file);
    const entries = Object.entries(data);
    assert.ok(entries.length > 0, 'Empty chapter: ' + file);
    for (const [verse, links] of entries) {
      assert.match(verse, /^[1-9][0-9]*$/, 'Invalid verse: ' + file);
      assert.ok(Array.isArray(links) && links.length > 0, 'Missing verse references: ' + file);
      for (const link of links) {
        assert.ok(Array.isArray(link) && link.length === 3 && typeof link[0] === 'string' && link[0].length > 0 && typeof link[1] === 'string' && Number.isInteger(link[2]), 'Malformed thread reference: ' + file);
      }
      verses++;
    }
    chapters++;
  }
}
assert.equal(chapters, 1189);
assert.equal(chapters, manifest.chapters, 'Manifest chapter count differs from corpus');
assert.equal(verses, manifest.indexedVerses, 'Manifest verse count differs from corpus');
if (source !== prepared) {
  fs.cpSync(source, prepared, { recursive: true, errorOnExist: true });
}
console.log(`Prepared verified Scripture Threads: ${manifest.directedSourceRows} source references, ${verses} indexed verses, ${chapters} chapters. No Python or network required.`);
