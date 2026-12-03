# 相声听力挑战

32 秒的原创对口短剧《智能闹钟》。观众先盲听并标记笑声，随后与真实混音记录和 SenseVoice-Small 逐段对照。点高亮错字可回放所属片段，最后比较有笑声和无笑声两组的中文字符错误率。

## 运行与发布

从仓库根目录运行 `python -m http.server 8000 --directory dist`，在浏览器打开 `http://localhost:8000/`。运行 `node --test` 和 `node scripts/verify.mjs` 可检查交互、评分及音频与推理记录的一致性。GitHub Pages 的发布源设为 GitHub Actions，主分支提交通过检查后发布 `dist/`。

## 转写自己的视频

公开演示可直接查看示例的笑声时间和自动转写，并按时间前往 B 站原片。[公开演示页](https://altchen2008.github.io/xiangsheng-listening-lab/studio.html#public-demo)

Windows 上解压完整源码后，双击「启动视频转写.cmd」。首次运行会安装 Python 依赖，首次提交会下载约 240 MB 的模型。启动器可使用电脑已安装的 64 位 Python 3.12，或 Codex 自带的 Python。浏览器打开转写页后，粘贴 B 站公开视频链接，或者选择本地音频／视频文件。

处理完成后可按时间回听台词和笑声，并下载 TXT 或 SRT。SRT 采用约 10 秒的识别片段边界，适合粗对齐。「笑声与台词对照」使用 SenseVoice 的词元时间戳，只摘取落在每个笑声区间内的转写文字，无台词时单独标示。

视频工作台的 YAMNet 笑声得分阈值从 0.015 微调到 0.011，低于原阈值的候选窗口须有相邻窗口支持。每次笑声回放最多向前增加 0.22 秒、向后增加 0.38 秒，按录音边界和相邻事件截断。

输入最长 15 分钟。本地文件最大 80 MB。B 站入口以匿名方式读取普通投稿视频的可访问音轨，音轨暂存在运行电脑上，任务结果最多保留一小时。GitHub Pages 发布静态入口与原听力挑战，动态转写由本机 `127.0.0.1:8765` 的工作台执行。

其他系统可以安装 `requirements-studio.txt` 后运行 `python scripts/studio.py --open`，首次运行选择已联网的环境。

## 实验材料

- 原创对白由 Windows 普通话语音康康、慧慧合成。音轨及分段台词见 `dist/audio/challenge.wav` 与 `dist/reference.json`。观众笑声由 Soundeffects4You 以 CC0 发布。[原始录音](https://freesound.org/people/Soundeffects4You/sounds/231258/)
- 配套投屏视频为 `dist/media/challenge.mp4`。延伸放映可使用姜昆、戴志诚的《新虎口遐想》。[央视原片](https://tv.cctv.com/2017/01/27/VIDEtcYpe7nrBtRPfWrakxVr170127.shtml)
- `scripts/infer.py` 的文件头给出 CPU 推理命令。程序按片段时间切取波形，将每段传给 SenseVoice-Small，保存原始事件标签、转写及权重和音轨的 SHA-256。网站读取 `dist/predictions.json` 中的预计算结果。[SenseVoice 项目](https://github.com/FunAudioLLM/SenseVoice)
- 笑声检测单独使用 YAMNet。对每条含噪或干净波形的片段，以 0.975 秒滑窗、0.12 秒步长推理，使用笑声及其子类别的最高得分。阈值 0.015 经本演示的 8 段音频与同句干净对照校准，8 段中命中 4 段、误报 0 段。该结果描述演示素材，尚未在其他相声录音上评估。推理脚本只使用波形与片段时间。它保留 SenseVoice 的原始事件标签，并将 YAMNet 的峰值窗口写入 JSON 以供回放。[YAMNet 文档](https://www.tensorflow.org/hub/tutorials/yamnet)

## 评分

每一组的规范化字错率为替换、删除和插入总数除以参考总字数。评分忽略空白和标点，统一全半角及大小写，逐位中文数字与阿拉伯数字视为等价（如“六／6”）。“他／她／它”和“啊／呀”“哎／唉”“哦／噢”分别视为等价。转写栏按原字形显示，并只高亮规范化后仍有差异的位置。

两组各四段，台词不同。含笑声组错 5/57 字，无笑声组错 0/51 字。四句配对实验保持发声、时长与增益相同，移除笑声后重复推理。混音版本错 5/57 字，干净版本错 3/57 字。

同句实验的分段输出见 `dist/paired-control.json`，干净音轨见 `dist/audio/paired-clean.wav`。复算完整流程时，先运行 `scripts/infer.py`，再按 `scripts/paired-control.py` 的文件头命令复算干净对白，最后运行 `python scripts/detect-laughter.py --model-dir .model-cache --download`。然后运行 `node scripts/build-offline.mjs` 生成内嵌音频、视频和识别数据的离线版。
