import { alignCharacters, groupScores, laughterScore, pairedScore, readSegments, segmentAt } from "./scoring.mjs";

const stages = [
  { key: "blind", title: "第一遍 · 盲听标记", description: "先听声音。听到笑声时按下标记，也可以点片段补选或取消。", next: "揭晓模型判断" },
  { key: "reveal", title: "第二遍 · 揭晓判断", description: "对照你的标记、真实笑声和模型判断。点击高亮的错字可重听整段。", next: "查看分组成绩" },
  { key: "scores", title: "有笑声时，AI 听得怎么样？", description: "按素材中的真实笑声分组，比较两组的字错率。", next: "" }
];
const timeText = seconds => {
  const t = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
};
const percentage = (numerator, denominator) => denominator ? (100 * numerator / denominator).toFixed(1) + "%" : "—";
const clipName = index => "片段 " + String(index + 1).padStart(2, "0");

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function button(className, text, onClick) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}
function label(node, value) {
  const target = node.querySelector("[data-label]") || node;
  if (target.textContent !== value) target.textContent = value;
}

export function startChallenge(reference, predictions, controls) {
  const segments = readSegments(reference);
  const lookup = new Map((predictions?.segments || []).map(row => [row.id, row]));
  const detector = predictions?.laughterDetector?.model;
  const byId = key => document.getElementById(key);
  const audio = byId("audio");
  const play = byId("play");
  const mark = byId("mark");
  const next = byId("primary");
  const seek = byId("seek");
  const scorePanel = byId("results");
  const review = byId("review");
  const segmentPanel = byId("segments");
  const message = byId("message");
  const marked = new Set();
  const tiles = new Map();
  let currentStage = 0;
  let furthestStage = 0;
  let clipEnd = null;
  let stopTimer;
  let mediaFailed = false;
  let activeRow = null;
  let playbackRequest = 0;
  const duration = () => Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : segments.at(-1).end;
  const say = value => { message.textContent = value; };
  const isBlind = () => currentStage === 0;
  const getActive = () => segmentAt(segments, audio.currentTime);
  const nav = Array.from(document.querySelectorAll("[data-step]"));

  function updateMarks() {
    const active = getActive();
    byId("marks-count").textContent = String(marked.size);
    for (const row of segments) {
      const tile = tiles.get(row.id);
      const selected = marked.has(row.id);
      tile.classList.toggle("is-marked", isBlind() && selected);
      if (isBlind()) tile.setAttribute("aria-pressed", String(selected));
      else tile.removeAttribute("aria-pressed");
      tile.setAttribute("aria-label", tile.dataset.name + (isBlind()
        ? selected ? "，已标记笑声，点击取消" : "，点击标记笑声"
        : "，回放这一段"));
    }
    const isMarked = Boolean(active && marked.has(active.id));
    mark.setAttribute("aria-pressed", String(isMarked));
    mark.disabled = !active || mediaFailed;
    label(mark, isMarked ? "取消本段标记" : "标记本段笑声");
  }

  function updatePosition() {
    const row = getActive();
    if (row?.id !== activeRow) {
      for (const [id, tile] of tiles) tile.classList.toggle("is-current", id === row?.id);
      activeRow = row?.id;
      updateMarks();
    }
    seek.value = String(Math.round(1000 * audio.currentTime / duration()));
    const pos = timeText(audio.currentTime);
    const total = timeText(duration());
    byId("clock").textContent = byId("duration") ? pos : pos + " / " + total;
    if (byId("duration")) byId("duration").textContent = total;
    seek.setAttribute("aria-valuetext", pos + "，共 " + total);
  }
  function updatePlay() {
    const playing = !audio.paused && !audio.ended;
    play.dataset.playing = String(playing);
    label(play, playing ? "暂停" : "播放");
    play.setAttribute("aria-label", playing ? "暂停音频" : "播放音频");
  }
  function stopAtBoundary() {
    if (clipEnd === null || audio.currentTime < clipEnd || audio.paused) return false;
    const end = clipEnd;
    clipEnd = null;
    audio.pause();
    audio.currentTime = end;
    return true;
  }
  function armBoundary() {
    clearTimeout(stopTimer);
    if (clipEnd === null || audio.paused || stopAtBoundary()) return;
    const millis = (clipEnd - audio.currentTime) * 1000 / (audio.playbackRate || 1);
    stopTimer = setTimeout(armBoundary, Math.max(20, millis));
  }
  function resetBoundary() {
    clearTimeout(stopTimer);
    clipEnd = null;
  }
  async function playAudio() {
    const request = ++playbackRequest;
    try {
      await audio.play();
      if (request === playbackRequest) armBoundary();
    } catch (error) {
      if (request === playbackRequest && error?.name !== "AbortError") {
        say("音频暂未播放。请点击播放重试，或刷新后重新载入音频。");
      }
    }
  }
  function rewind() {
    playbackRequest++;
    resetBoundary();
    audio.pause();
    audio.currentTime = 0;
    updatePosition();
  }
  function replay(segment, index, name = clipName(index)) {
    if (mediaFailed) { say("音频载入失败，请刷新后重试。"); return; }
    resetBoundary();
    audio.currentTime = segment.start;
    clipEnd = segment.end;
    updatePosition();
    say("回放" + name + "，" + segment.start.toFixed(2) + " 至 " + segment.end.toFixed(2) + " 秒");
    void playAudio();
  }
  function toggle(segment) {
    if (!isBlind() || !segment) return;
    if (marked.has(segment.id)) marked.delete(segment.id);
    else marked.add(segment.id);
    updateMarks();
    say(tiles.get(segment.id).dataset.name + (marked.has(segment.id) ? "已标记有笑声" : "已取消笑声标记"));
  }

  function transcriptLine(title, value) {
    const line = element("div", "transcript-line");
    const content = element("span", "line-text", value);
    line.append(element("span", "line-label", title), content);
    return { line, content };
  }
  function populateReview() {
    const legend = element("p", "review-legend", "点击高亮字回放所属片段。“漏”表示漏字，“多”表示多字。标点、空格和等价写法（如“六／6”“他／它”“啊／呀”）都不计错。");
    review.replaceChildren(legend);
    segments.forEach((segment, index) => {
      const model = lookup.get(segment.id);
      const row = element("article", "review-row");
      const heading = element("div", "review-heading");
      const clip = button("clip-play", "▶ " + clipName(index) + " · " + timeText(segment.start), () => replay(segment, index));
      const truth = segment.laughter ? "有笑声" : "无笑声";
      const judgment = typeof model?.laughter !== "boolean" ? "暂无判断" : model.laughter ? "有笑声" : "无笑声";
      const flags = element("span", "review-flags");
      flags.append(element("span", "review-flag", "你的标记 · " + (marked.has(segment.id) ? "有" : "无")),
        element("span", "review-flag", "参考 · " + truth), element("span", "review-flag", (detector || "模型") + " · " + judgment));
      const hit = model?.laughterDetection;
      if (model?.laughter && Number.isFinite(hit?.start) && Number.isFinite(hit?.end) && hit.end > hit.start) {
        const listen = button("clip-play laugh-window", "听检测到的笑声", () => replay(hit, index, "检测到的笑声"));
        listen.setAttribute("aria-label", "听检测到的笑声，" + hit.start.toFixed(2) + " 至 " + hit.end.toFixed(2) + " 秒");
        flags.append(listen);
      }
      heading.append(clip, flags);
      const ref = transcriptLine("参考台词", segment.reference);
      const hyp = transcriptLine("模型转写", "");
      if (typeof model?.text === "string") {
        const { edits } = alignCharacters(segment.reference, model.text);
        let cursor = 0;
        for (const edit of edits) {
          if (edit.kind === "equal" || (edit.kind !== "delete" && edit.end <= cursor)) continue;
          if (edit.start > cursor) hyp.content.append(model.text.slice(cursor, edit.start));
          cursor = Math.max(cursor, edit.end);
          const words = edit.kind === "replace" ? "把“" + edit.expected + "”识别为“" + edit.actual + "”"
            : edit.kind === "delete" ? "漏听“" + edit.expected + "”" : "多写“" + edit.actual + "”";
          const glyph = edit.kind === "delete" ? "漏·" + edit.expected : edit.kind === "insert" ? "多·" + edit.actual : edit.actual;
          const diff = button("diff-button", glyph, () => replay(segment, index));
          diff.dataset.kind = edit.kind;
          diff.title = words + "，点击回放这一段";
          diff.setAttribute("aria-label", diff.title);
          hyp.content.append(diff);
        }
        hyp.content.append(model.text.slice(cursor));
        if (!edits.length && !model.text.trim()) hyp.content.textContent = "（无文字）";
      } else hyp.content.textContent = "尚无可核验的识别结果";
      row.append(heading, ref.line, hyp.line);
      review.append(row);
    });
  }

  function populateScores() {
    scorePanel.replaceChildren();
    const groups = groupScores(segments, lookup).reverse();
    const grid = element("div", "score-grid");
    for (const group of groups) {
      const card = element("article", "score-card");
      card.dataset.group = group.laughter ? "laughter" : "clean";
      const detail = group.evaluated ? group.errors + " 个字错 / " + group.length + " 个参考字" : "尚无可核验的识别结果";
      card.append(element("h3", "score-heading", group.laughter ? "有笑声组 · 规范化字错率" : "无笑声组 · 规范化字错率"),
        element("strong", "score-value", percentage(group.errors, group.length)),
        element("p", "score-detail", detail),
        element("p", "score-detail", "已计 " + group.evaluated + "/" + group.total + " 段 · 替换 " + group.substitutions + " · 漏字 " + group.deletions + " · 多字 " + group.insertions));
      grid.append(card);
    }
    scorePanel.append(grid);
    const note = "规范化字错率 =（替换字数 + 漏字数 + 多字数）÷ 参考字数。先统一等价写法并去掉标点、空格，再按整组参考字数计算。";
    scorePanel.append(element("p", "score-note", note));

    const paired = pairedScore(segments, controls);
    if (paired.count && paired.length) {
      const section = element("section", "laughter-metrics");
      section.append(element("h3", "", "同句对照"),
        element("p", "score-note", "同样的 " + paired.count + " 句对白、同样的分段和识别设置，只改变是否叠加笑声。"));
      for (const [name, errors] of [["原始对白", paired.cleanErrors], ["叠加笑声", paired.mixedErrors]]) {
        const line = element("div", "metric-row");
        line.append(element("strong", "", name), element("span", "metric-value", percentage(errors, paired.length)),
          element("span", "metric-detail", errors + " 个字错 / " + paired.length + " 个参考字"));
        section.append(line);
      }
      scorePanel.append(section);
    }

    const metrics = element("div", "laughter-metrics");
    metrics.append(element("h3", "", "笑声判断"));
    const humans = laughterScore(segments, row => marked.has(row.id));
    const machines = laughterScore(segments, row => lookup.get(row.id)?.laughter);
    const comparisons = [["你的标记", humans], [detector ? detector + " 短窗检测" : "模型判断", machines]];
    if (detector) {
      const baseline = laughterScore(segments, row => {
        const event = lookup.get(row.id)?.event;
        return typeof event === "string" ? event === "<|Laughter|>" : undefined;
      });
      comparisons.push(["SenseVoice-Small 整段标签", baseline]);
    }
    for (const [name, score] of comparisons) {
      const totalCorrect = score.hits + score.correctNegatives;
      const detail = score.evaluated ? "答对 " + totalCorrect + "/" + score.evaluated + " 段 · 命中 " + score.hits +
        " · 漏报 " + score.misses + " · 误报 " + score.falseAlarms + " · 正确排除 " + score.correctNegatives : "暂无可核验的事件判断";
      const line = element("div", "metric-row");
      line.append(element("strong", "", name), element("span", "metric-value", percentage(totalCorrect, score.evaluated)),
        element("span", "metric-detail", detail));
      metrics.append(line);
    }
    scorePanel.append(metrics);
  }

  function changeStage(stage, autoplay = false) {
    currentStage = stage;
    furthestStage = Math.max(furthestStage, stage);
    const config = stages[stage];
    document.body.dataset.stage = config.key;
    byId("stage-title").textContent = config.title;
    byId("stage-desc").textContent = config.description;
    if (byId("segment-title")) byId("segment-title").textContent = isBlind() ? "片段标记" : "片段回放";
    review.hidden = stage !== 1;
    scorePanel.hidden = stage !== 2;
    mark.hidden = !isBlind();
    next.hidden = stage === 2;
    next.disabled = false;
    if (config.next) label(next, config.next);
    if (stage === 1) populateReview();
    else review.replaceChildren();
    if (stage === 2) populateScores();
    else scorePanel.replaceChildren();
    for (const item of nav) {
      const index = Number(item.dataset.step) - 1;
      item.classList.toggle("is-active", index === stage);
      item.classList.toggle("is-done", index < stage);
      if (index === stage) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
      if (item.tagName === "BUTTON") item.disabled = index > furthestStage || (index === 0 && stage > 0);
    }
    updateMarks();
    rewind();
    updatePlay();
    if (stage > 0) {
      say(stage === 1 ? "已揭晓。可点击错字回放整段。" : "已汇总两组字错率和你的笑声判断。");
      const target = stage === 1 ? review : scorePanel;
      target.tabIndex = -1;
      target.focus?.({preventScroll: true});
      target.scrollIntoView?.({block: "start"});
    }
    if (autoplay && !mediaFailed) void playAudio();
  }

  segments.forEach((segment, index) => {
    const name = clipName(index);
    const tile = button("segment-cell", "", () => isBlind() ? toggle(segment) : replay(segment, index));
    tile.dataset.name = name;
    tile.append(element("span", "segment-name", name), element("span", "segment-time", timeText(segment.start) + "–" + timeText(segment.end)));
    segmentPanel.append(tile);
    tiles.set(segment.id, tile);
  });
  nav.forEach(item => {
    if (item.tagName !== "BUTTON") return;
    item.addEventListener("click", () => {
      const index = Number(item.dataset.step) - 1;
      if (index > 0 && index <= furthestStage && index !== currentStage) changeStage(index);
    });
  });
  next.addEventListener("click", () => {
    if (currentStage < 2) changeStage(currentStage + 1, currentStage === 0);
  });
  byId("restart").addEventListener("click", () => {
    marked.clear();
    furthestStage = 0;
    changeStage(0);
    say("已重新开始，所有标记已清空。");
  });
  mark.addEventListener("click", () => toggle(getActive()));
  play.addEventListener("click", () => {
    if (!audio.paused) { playbackRequest++; audio.pause(); return; }
    if (audio.ended || audio.currentTime >= duration()) rewind();
    void playAudio();
  });
  byId("replay-full")?.addEventListener("click", () => { rewind(); void playAudio(); });
  seek.min = "0";
  seek.max = "1000";
  seek.step = "1";
  seek.addEventListener("input", () => {
    resetBoundary();
    audio.currentTime = duration() * Number(seek.value) / 1000;
    updatePosition();
  });
  audio.addEventListener("timeupdate", () => { stopAtBoundary(); updatePosition(); });
  audio.addEventListener("loadedmetadata", updatePosition);
  audio.addEventListener("durationchange", updatePosition);
  audio.addEventListener("play", updatePlay);
  audio.addEventListener("playing", armBoundary);
  audio.addEventListener("ratechange", armBoundary);
  audio.addEventListener("waiting", () => clearTimeout(stopTimer));
  audio.addEventListener("pause", () => { clearTimeout(stopTimer); updatePlay(); });
  audio.addEventListener("ended", () => { resetBoundary(); updatePlay(); updatePosition(); });
  function showMediaFailure() {
    mediaFailed = true;
    play.disabled = true;
    seek.disabled = true;
    updateMarks();
    say("练习音频载入失败。请检查网络后刷新页面。");
  }
  audio.addEventListener("error", showMediaFailure);
  play.disabled = false;
  seek.disabled = false;
  if (byId("audio-title") && typeof reference.title === "string") byId("audio-title").textContent = reference.title;
  changeStage(0);
  if (audio.error) showMediaFailure();
}

async function initialize() {
  const getJson = async path => {
    const response = await fetch(path);
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  };
  try {
    const [reference, predictions, controls] = await Promise.all([
      getJson("./reference.json"), getJson("./predictions.json").catch(() => null), getJson("./paired-control.json").catch(() => null)
    ]);
    startChallenge(reference, predictions, controls);
  } catch {
    document.getElementById("message").textContent = "片段清单载入失败。请通过网站链接访问，或刷新页面重试。";
    for (const id of ["play", "seek", "mark", "primary", "restart"]) document.getElementById(id).disabled = true;
  }
}

if (typeof document !== "undefined") void initialize();
