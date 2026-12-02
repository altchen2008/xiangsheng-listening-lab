import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readSegments } from '../dist/scoring.mjs';

const root = new URL('../dist/', import.meta.url);
const read = (name) => readFile(new URL(name, root));
const json = async (name) => JSON.parse(await read(name));
const [reference, predictions, audio, video, page] = await Promise.all([
  json('reference.json'), json('predictions.json'), read('audio/challenge.wav'),
  read('media/challenge.mp4'), read('index.html').then(buffer => buffer.toString())
]);
const clips = readSegments(reference);
const [pair, clean, waveform] = await Promise.all([
  json('paired-control.json'), read('audio/paired-clean.wav'), json('waveform.json')
]);
assert.equal(audio.toString('ascii',0,4),'RIFF');
assert.equal(video.toString('ascii',4,8),'ftyp');
assert.equal(createHash('sha256').update(audio).digest('hex'), predictions.audioSha256);
assert.equal(waveform.audioSha256, predictions.audioSha256);
assert.equal(pair.mixedAudioSha256, predictions.audioSha256);
assert.equal(pair.modelSha256, predictions.modelSha256);
assert.equal(createHash('sha256').update(clean).digest('hex'), pair.cleanAudioSha256);
assert.deepEqual(pair.segments.map(s => s.id), clips.filter(s => s.laughter).map(s => s.id));
for (const row of pair.segments) {
  assert.deepEqual(row.mixed, predictions.segments.find(s => s.id === row.id));
  assert.equal(typeof row.clean.text, 'string');
}
assert.deepEqual(predictions.segments.map(s => s.id), clips.map(s => s.id));
for (const row of predictions.segments) {
  assert.equal(typeof row.text,'string');
  assert.equal(typeof row.laughter,'boolean');
  assert.ok(row.raw.includes(row.event));
}
assert.ok(clips.some(s => s.laughter) && clips.some(s => !s.laughter));
for (const link of page.matchAll(/(?:src|href)="\.\/([^"?#]+)"/g)) {
  await read(link[1]);
}
console.log('Verified ' + clips.length + ' segments and all local page assets in ' + fileURLToPath(root));
