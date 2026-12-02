// This envelope is computed from the PCM samples of the exact challenge WAV.
async function drawWaveform() {
  const canvas = document.getElementById("wave");
  const audio = document.getElementById("audio");
  const context = canvas?.getContext("2d");
  if (!context || !audio) return;
  const inline = document.getElementById("waveform-data");
  const envelope = inline ? JSON.parse(inline.textContent) : await fetch("./waveform.json").then(response => {
    if (!response.ok) throw new Error("waveform unavailable");
    return response.json();
  });
  const {levels, duration} = envelope;
  let frame = 0;
  let dirty = true;
  let bars = [];

  function draw() {
    frame = 0;
    const width = Math.round(canvas.clientWidth);
    const height = Math.round(canvas.clientHeight);
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    if (dirty || canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.max(1, Math.min(levels.length, Math.round(width / 5)));
      bars = Array.from({length:count}, (_, index) => {
        const from = Math.floor(index * levels.length / count);
        const to = Math.max(from + 1, Math.floor((index + 1) * levels.length / count));
        let max = 0;
        for (let n = from; n < to; n++) max = Math.max(max, levels[n]);
        return max / 255;
      });
      dirty = false;
    }
    context.clearRect(0, 0, width, height);
    const progress = Math.max(0, Math.min(1, audio.currentTime / duration)) * width;
    const slot = width / bars.length;
    bars.forEach((amplitude, index) => {
      const h = Math.max(1.5, amplitude * (height - 5));
      const x = (index + 0.5) * slot;
      context.fillStyle = x < progress ? "#ffbd9a" : "#919b90";
      context.fillRect(x - slot * 0.30, (height - h) / 2, slot * 0.60, h);
    });
    context.fillStyle = "#ffe4cd";
    context.fillRect(Math.min(width - 2, progress), 1, 2, height - 2);
    if (!audio.paused && !audio.ended && document.visibilityState === "visible") requestDraw();
  }
  function requestDraw() { if (!frame) frame = requestAnimationFrame(draw); }

  for (const event of ["play", "pause", "ended", "seeked", "timeupdate"]) audio.addEventListener(event, requestDraw);
  document.addEventListener("visibilitychange", requestDraw);
  const onResize = () => { dirty = true; requestDraw(); };
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(onResize).observe(canvas);
  else window.addEventListener("resize", onResize);
  requestDraw();
}

void drawWaveform().catch(() => {
  // Keep the standard seek control visible if its enhancement failed to load.
  const seek = document.getElementById("seek");
  if (seek) seek.style.opacity = "1";
});
