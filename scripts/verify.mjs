import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { laughterScore, readSegments } from '../dist/scoring.mjs';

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
assert.equal(predictions.laughterDetector.model, 'YAMNet');
assert.deepEqual(pair.laughterDetector, predictions.laughterDetector);
const threshold = predictions.laughterDetector.threshold;
assert.equal(createHash('sha256').update(clean).digest('hex'), pair.cleanAudioSha256);
assert.deepEqual(pair.segments.map(s => s.id), clips.filter(s => s.laughter).map(s => s.id));
for (const row of pair.segments) {
  assert.deepEqual(row.mixed, predictions.segments.find(s => s.id === row.id));
  assert.equal(typeof row.clean.text, 'string');
  assert.ok(row.clean.laughterDetection.score < threshold);
  assert.equal(row.clean.laughter, false);
}
assert.deepEqual(predictions.segments.map(s => s.id), clips.map(s => s.id));
const byId = new Map(predictions.segments.map(row => [row.id, row]));
for (const clip of clips) {
  const row = byId.get(clip.id);
  assert.equal(typeof row.text,'string');
  assert.equal(typeof row.laughter,'boolean');
  assert.ok(row.raw.includes(row.event));
  const window = row.laughterDetection;
  assert.ok(window.score >= 0 && window.score <= 1);
  assert.ok(window.start >= clip.start - 0.000001 && window.end <= clip.end + 0.000001);
  assert.equal(row.laughter, window.score >= threshold);
  if (clip.laughter) {
    const { laughterStart, laughterEnd } = reference.segments.find(row => row.id === clip.id);
    assert.ok(window.start < laughterEnd && window.end > laughterStart, 'Positive peak should overlap the recorded laughter');
  }
}
const scores = laughterScore(clips, clip => byId.get(clip.id).laughter);
assert.deepEqual(scores, { hits: 4, misses: 0, falseAlarms: 0, correctNegatives: 4, evaluated: 8 });
for (const link of page.matchAll(/(?:src|href)="\.\/([^"?#]+)"/g)) {
  await read(link[1]);
}
console.log('Verified ' + clips.length + ' segments and all local page assets in ' + fileURLToPath(root));
