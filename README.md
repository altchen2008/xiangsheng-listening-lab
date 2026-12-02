# 相声听力挑战

32 秒的原创对口短剧《智能闹钟》。观众先盲听并标记笑声，随后与真实混音记录和 SenseVoice-Small 逐段对照。点高亮错字可回放所属片段，最后比较有笑声和无笑声两组的中文字符错误率。

## 运行与发布

从仓库根目录运行 `python -m http.server 8000 --directory dist`，在浏览器打开 `http://localhost:8000/`。运行 `node --test` 和 `node scripts/verify.mjs` 可检查交互、评分及音频与推理记录的一致性。GitHub Pages 的发布源设为 GitHub Actions，主分支提交通过检查后发布 `dist/`。

## 实验材料

- 原创对白由 Windows 普通话语音康康、慧慧合成。音轨及分段台词见 `dist/audio/challenge.wav` 与 `dist/reference.json`。观众笑声由 Soundeffects4You 以 CC0 发布。[原始录音](https://freesound.org/people/Soundeffects4You/sounds/231258/)
- 配套投屏视频为 `dist/media/challenge.mp4`。延伸放映可使用姜昆、戴志诚的《新虎口遐想》。[央视原片](https://tv.cctv.com/2017/01/27/VIDEtcYpe7nrBtRPfWrakxVr170127.shtml)
- `scripts/infer.py` 的文件头给出 CPU 推理命令。程序按标注时间切取波形，将每段传给 SenseVoice-Small，保存原始事件标签、转写及权重和音轨的 SHA-256。网站读取 `dist/predictions.json` 中的预计算结果。[模型项目](https://github.com/FunAudioLLM/SenseVoice)

## 评分

每一组的字错率为替换、删除和插入总数除以参考总字数。规范化忽略空白和标点，保留数字写法差异。两组各四段，台词不同。另设四句配对实验，保持发声、时长与增益相同，移除笑声后重复推理。混音版本 8/57 个字错，干净版本 6/57。差异只描述这四句话。

同句实验的分段输出见 `dist/paired-control.json`，干净音轨见 `dist/audio/paired-clean.wav`。用 `scripts/paired-control.py` 的文件头命令可重新渲染和推理。运行 `node scripts/build-offline.mjs` 可生成内嵌音频、视频、识别数据的单文件离线版。
