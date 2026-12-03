import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
const read = (file, encoding = "utf8") => readFile(resolve(dist, file), encoding);
const audio = await read("audio/challenge.wav", null);
const audioHash = createHash("sha256").update(audio).digest("hex");

function waveform(wav, count = 512) {
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new Error("Invalid WAV");
  let format, pcm;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const name = wav.toString("ascii", pos, pos + 4);
    const bytes = wav.readUInt32LE(pos + 4);
    const data = wav.subarray(pos + 8, pos + 8 + bytes);
    if (name === "fmt ") format = data;
    if (name === "data") pcm = data;
    pos += 8 + bytes + bytes % 2;
  }
  if (!format || !pcm || format.readUInt16LE(0) !== 1 || format.readUInt16LE(2) !== 1 || format.readUInt16LE(14) !== 16) {
    throw new Error("The waveform generator expects mono 16-bit PCM");
  }
  const n = pcm.length / 2;
  const levels = Array.from({length:count}, (_, index) => {
    const start = Math.floor(n * index / count);
    const end = Math.floor(n * (index + 1) / count);
    let sum = 0;
    for (let i = start; i < end; i++) sum += pcm.readInt16LE(2 * i) ** 2;
    return Math.sqrt(sum / Math.max(1, end - start));
  });
  const max = Math.max(...levels) || 1;
  return {duration:n / format.readUInt32LE(4), audioSha256:audioHash, levels:levels.map(v => Math.round(255 * Math.sqrt(v / max)))};
}
const envelope = waveform(audio);
await writeFile(resolve(dist, "waveform.json"), JSON.stringify(envelope) + "\n");

const [html, css, scoring, app, wave, referenceText, predictionsText, controlsText] = await Promise.all([
  read("index.html"), read("style.css"), read("scoring.mjs"), read("app.js"), read("wave.js"), read("reference.json"), read("predictions.json"),
  read("paired-control.json").catch(error => { if (error.code === "ENOENT") return null; throw error; })
]);
const reference = JSON.parse(referenceText);
const predictions = JSON.parse(predictionsText);
const controls = controlsText && JSON.parse(controlsText);
if (predictions.audioSha256 !== audioHash || predictions.segments.length !== reference.segments.length) {
  throw new Error("The model outputs do not match the packaged audio");
}
if (controls) {
  const cleanHash = createHash("sha256").update(await read("audio/paired-clean.wav", null)).digest("hex");
  if (controls.mixedAudioSha256 !== audioHash || controls.cleanAudioSha256 !== cleanHash) throw new Error("Mismatched paired audio");
}

function replaceRequired(source, needle, value) {
  if (!source.includes(needle)) throw new Error("Offline build lost an entry point: " + needle);
  return source.replace(needle, () => value);
}
// Inline the browser's actual library and controller. Only the static-page data fetch is replaced.
const prefix = 'import { alignCharacters, groupScores, laughterScore, pairedScore, readSegments, segmentAt } from "./scoring.mjs";';
const marker = "async function initialize() {";
if (!app.includes(marker)) throw new Error("Missing web bootstrap");
const standaloneApp = replaceRequired(app.slice(0, app.indexOf(marker)), prefix, "").replace(/^export /gm, "");
const safeJson = data => JSON.stringify(data).replaceAll("<", "\\u003c");
const code = [
  scoring.replace(/^export /gm, ""), standaloneApp,
  "startChallenge(" + [reference, predictions, controls].map(safeJson).join(",") + ");", wave
].join("\n");

let offline = replaceRequired(html, '<link rel="stylesheet" href="./style.css">', "<style>\n" + css + "\n</style>");
offline = replaceRequired(offline, 'src="./audio/challenge.wav"', 'src="data:audio/wav;base64,' + audio.toString("base64") + '"');
offline = replaceRequired(offline, '<script type="module" src="./app.js"></script>',
  '<script type="application/json" id="waveform-data">' + safeJson(envelope) + '</script>\n<script>\n(() => {\n' + code + '\n})();\n</script>');
offline = replaceRequired(offline, '<script type="module" src="./wave.js"></script>', "");
offline = offline.replace(/<a\s+href="\.\/studio\.html"\s+data-online-only>[^<]*<\/a>/, "");
offline = offline.replace('class="brand" href="./"', 'class="brand" href="#challenge"');

// Blob URLs open from a file:// page even in browsers that block a top-level data: navigation.
const assets = new Map();
const mime = new Map([["json","application/json;charset=utf-8"],["mp4","video/mp4"],["wav","audio/wav"]]);
for (const {1:path} of offline.matchAll(/href="\.\/([^"#?]+)"/g)) {
  const type = mime.get(path.split(".").at(-1));
  if (!type || path.includes("..") || path.includes("\\")) throw new Error("Unhandled local link: " + path);
  if (!assets.has(path)) assets.set(path, {type, base64:(await read(path, null)).toString("base64")});
}
offline = offline.replace(/href="\.\/([^"#?]+)"/g, (_, path) => 'href="#" data-embedded-file="' + path + '"');
const bindLinks = `
const assets = ${safeJson(Object.fromEntries(assets))};
const urls = new Map();
for (const link of document.querySelectorAll("[data-embedded-file]")) {
  const file = link.dataset.embeddedFile;
  if (!urls.has(file)) {
    const {base64, type} = assets[file];
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    urls.set(file, URL.createObjectURL(new Blob([bytes], {type})));
  }
  link.href = urls.get(file);
}
`;
offline = replaceRequired(offline, "</body>", "<script>\n(() => {" + bindLinks + "})();\n</script>\n</body>");
const out = resolve(root, "离线演示.html");
await writeFile(out, offline);
console.log("Wrote dist/waveform.json and " + out);
