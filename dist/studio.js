const byId = id => document.getElementById(id);
const audio = byId("studio-audio");
const progress = byId("studio-progress");
const status = byId("studio-message");
const output = byId("output-panel");
let result;
let activeJob;
let playUntil;

const milliseconds = time => Math.max(0, Math.round(time * 1000));
function timecode(time, detailed = false) {
  const ms = milliseconds(time);
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  const timeText = (detailed || fields[0] ? fields : fields.slice(1)).map(value => String(value).padStart(2, "0")).join(":");
  return detailed ? timeText + "," + String(ms % 1000).padStart(3, "0") : timeText;
}

function preciseTime(time) {
  return timecode(time) + "." + String(Math.floor(milliseconds(time) / 10) % 100).padStart(2, "0");
}

async function api(path, options) {
  const response = await fetch(path, { cache: "no-store", ...options });
  if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error("转写工作台未连接。");
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "处理失败。");
  return data;
}

function save(content, filename, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function renderList(id, rows, placeholder, paired = false) {
  const list = byId(id);
  list.replaceChildren();
  if (!rows.length) {
    const item = document.createElement("li");
    item.textContent = placeholder;
    list.append(item);
  }
  for (const row of rows) {
    const item = document.createElement("li");
    const play = document.createElement("button");
    play.type = "button";
    play.className = paired ? "clip-play laugh-time" : "clip-play";
    const format = paired ? preciseTime : timecode;
    play.textContent = format(row.start) + " – " + format(row.end);
    play.setAttribute("aria-label", "播放 " + play.textContent);
    play.addEventListener("click", async () => {
      audio.currentTime = row.start;
      playUntil = row.end;
      try { await audio.play(); } catch { status.textContent = "请点击播放器开始播放。"; }
    });
    item.append(play);
    if (paired || row.text) {
      const text = document.createElement("p");
      text.textContent = row.text || (row.text === "" ? "这段没有识别出台词" : "请重启工作台后重新转写");
      if (!row.text) text.className = "no-transcript";
      item.append(text);
    }
    list.append(item);
  }
}

function render(data) {
  result = data;
  byId("output-title").textContent = data.title;
  const source = byId("source-link");
  source.hidden = !data.sourceUrl;
  if (data.sourceUrl) source.href = data.sourceUrl;
  audio.src = data.audio;
  playUntil = undefined;
  renderList("transcript", data.segments, "这个音轨里没有可展示的台词。");
  byId("laughter-summary").textContent = "共检测到 " + data.laughter.length + " 段。点击时间可回听对应的笑声和台词。";
  renderList("laughter", data.laughter, "没有检测到笑声。", true);
  byId("download-text").disabled = !data.segments.length;
  byId("download-srt").disabled = !data.segments.length;
  output.hidden = false;
  output.scrollIntoView({ block: "start" });
}

async function start(options) {
  if (activeJob) return;
  activeJob = true;
  const buttons = document.querySelectorAll(".studio-form button");
  buttons.forEach(button => { button.disabled = true; });
  audio.pause();
  output.hidden = true;
  progress.value = 0;
  progress.hidden = false;
  status.textContent = "正在提交素材…";
  try {
    const { job } = await api("/api/jobs", { method: "POST", ...options });
    for (;;) {
      const update = await api("/api/jobs/" + job);
      progress.value = update.progress;
      status.textContent = update.stage;
      if (update.state === "error") throw new Error(update.message);
      if (update.state === "done") {
        render(update.result);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    progress.hidden = true;
    activeJob = false;
    buttons.forEach(button => { button.disabled = false; });
  }
}

byId("video-form").addEventListener("submit", event => {
  event.preventDefault();
  void start({
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: byId("video-url").value }),
  });
});

byId("file-form").addEventListener("submit", event => {
  event.preventDefault();
  const [file] = byId("media-file").files;
  if (!file) return;
  if (file.size > 80 * 1024 * 1024) {
    status.textContent = "文件超过 80 MB，请先截取需要分析的片段。";
    return;
  }
  void start({ headers: { "Content-Type": "application/octet-stream" }, body: file });
});

audio.addEventListener("timeupdate", () => {
  if (playUntil !== undefined && audio.currentTime >= playUntil) {
    audio.pause();
    playUntil = undefined;
  }
});

byId("download-text").addEventListener("click", () => {
  save(result.segments.map(row => row.text).join("\n"), "转写.txt", "text/plain;charset=utf-8");
});
byId("download-srt").addEventListener("click", () => {
  const subtitles = result.segments.map((row, index) =>
    (index + 1) + "\n" + timecode(row.start, true) + " --> " + timecode(row.end, true) + "\n" + row.text + "\n");
  save(subtitles.join("\n"), "转写.srt", "application/x-subrip;charset=utf-8");
});

try {
  const capability = await api("/api/status");
  if (!capability.studio) throw new Error("转写工作台未连接。");
  if (location.hash !== "#public-demo") byId("public-demo").hidden = true;
  byId("input-panel").hidden = false;
  if (!capability.laughterTranscript) status.textContent = "请重启本机工作台以启用笑声与台词对照。";
} catch {
  byId("setup").hidden = false;
}
