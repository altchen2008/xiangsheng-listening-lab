import assert from "node:assert/strict";
import test from "node:test";
import { startChallenge } from "../dist/app.js";

// A minimal media/DOM fixture exercises the same event handlers used by the static page.
class FixtureNode extends EventTarget {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.dataset = {};
    this.attributes = {};
    this.children = [];
    this.classes = new Set();
    this.classList = { toggle: (name, include) => include ? this.classes.add(name) : this.classes.delete(name) };
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  set textContent(text) { this.replaceChildren(String(text)); }
  get textContent() { return this.children.map(child => typeof child === "string" ? child : child.textContent).join(""); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  querySelector() { return null; }
  fire(type) { this.dispatchEvent(new Event(type)); }
  findClass(name) {
    if (this.className === name) return this;
    return this.children.filter(child => typeof child !== "string").map(child => child.findClass(name)).find(Boolean);
  }
}

function createFixture() {
  const nodes = new Map();
  for (const id of ["audio", "play", "seek", "mark", "primary", "restart", "message", "marks-count", "review",
    "results", "segments", "clock", "stage-title", "stage-desc"]) nodes.set(id, new FixtureNode(id === "audio" ? "audio" : "div"));
  const audio = nodes.get("audio");
  Object.assign(audio, {paused:true, currentTime:0, duration:10, playbackRate:1});
  audio.play = async () => { audio.paused = false; audio.fire("play"); };
  audio.pause = () => { audio.paused = true; audio.fire("pause"); };
  const body = new FixtureNode("body");
  globalThis.document = { body, createElement: tag => new FixtureNode(tag), getElementById: id => nodes.get(id), querySelectorAll: () => [] };
  return {audio, body, get: id => nodes.get(id)};
}

test("blind marks are reversible, reveal exposes measured errors, replays stop, results and restart reset correctly", () => {
  const {audio, body, get} = createFixture();
  const reference = {segments:[
    {id:"a", start:0, end:4, reference:"它六点啊！", laughter:false},
    {id:"b", start:4, end:10, reference:"相声", laughter:true}
  ]};
  const controls = {segments:[{id:"b", reference:"相声", clean:{text:"相声"}, mixed:{text:"香声"}}]};
  startChallenge(reference, {
    laughterDetector: {model:"YAMNet"},
    segments: [
      {id:"a",text:"他6点呀。",event:"<|Speech|>",laughter:false},
      {id:"b",text:"香声。",event:"<|Speech|>",laughter:true,laughterDetection:{start:6.5,end:7.475}}
    ]
  }, controls);
  assert.equal(body.dataset.stage, "blind");
  assert.equal(get("review").textContent, "");
  assert(!get("segments").textContent.includes("相声"));
  const tile = get("segments").children[1];
  tile.fire("click");
  tile.fire("click");
  assert.equal(get("marks-count").textContent, "0");
  audio.currentTime = 5;
  audio.fire("timeupdate");
  get("mark").fire("click");
  assert.equal(get("marks-count").textContent, "1");
  get("primary").fire("click");
  assert.equal(body.dataset.stage, "reveal");
  assert.equal(audio.currentTime, 0);
  assert.equal(get("review").children[1].findClass("diff-button"), undefined);
  assert.match(get("review").textContent, /模型转写他6点呀。/);
  assert.match(get("review").textContent, /模型转写香声。/);
  const laugh = get("review").findClass("clip-play laugh-window");
  assert.match(laugh.attributes["aria-label"], /6.50/);
  laugh.fire("click");
  assert.equal(audio.currentTime, 6.5);
  audio.currentTime = 7.475;
  audio.fire("timeupdate");
  assert.equal(audio.paused, true);
  const error = get("review").findClass("diff-button");
  assert.equal(error.dataset.kind, "replace");
  error.fire("click");
  assert.equal(audio.currentTime, 4);
  audio.currentTime = 10;
  audio.fire("timeupdate");
  assert.equal(audio.paused, true);
  get("primary").fire("click");
  assert.equal(body.dataset.stage, "scores");
  assert.match(get("results").textContent, /50.0%/);
  assert.match(get("results").textContent, /同句对照.*原始对白0.0%0 个字错 \/ 2 个参考字叠加笑声50.0%1 个字错 \/ 2 个参考字/);
  assert.match(get("results").textContent, /答对 2\/2 段/);
  assert.match(get("results").textContent, /YAMNet 短窗检测100.0%答对 2\/2 段/);
  assert.match(get("results").textContent, /SenseVoice-Small 整段标签50.0%答对 1\/2 段/);
  get("restart").fire("click");
  assert.equal(body.dataset.stage, "blind");
  assert.equal(get("marks-count").textContent, "0");
  assert.equal(get("review").textContent, "");
  assert.equal(get("results").textContent, "");
  delete globalThis.document;
});

test("unavailable inference never becomes an invented clean judgment or zero error rate", () => {
  const {get} = createFixture();
  startChallenge({segments:[{id:"a",start:0,end:10,reference:"相声",laughter:false}]}, null);
  get("primary").fire("click");
  assert.match(get("review").textContent, /暂无判断/);
  get("primary").fire("click");
  assert.match(get("results").textContent, /已计 0\/1 段/);
  assert.match(get("results").textContent, /暂无可核验的事件判断/);
  assert(!get("results").textContent.includes("同句对照"));
  delete globalThis.document;
});
