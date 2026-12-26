# dsh-pet-theme-mc-slime

![MC 史莱姆桌宠预览](assets/preview.gif)

一只 **Minecraft 原版风格** 的史莱姆桌宠，运行在 DeepSeek Harness Web GUI 的 `shell.overlay` 里。
纯 Canvas 2D 绘制（像素画，最近邻放大），无图片/音频资源，只依赖客户端共享的 `react`。


画风取自原版 `slime.png`：半透明绿色外壳（alpha 180）、不透明的深绿色内芯、深绿方块眼和嘴；
颜色、8×8 外壳贴图、6×6 内芯贴图都按原版像素逐格还原，另外加了一点 2.5D 的顶面/侧面深度。
粒子是原版的绿色方块粒子，问号是像素字。

## 它做什么

**普通动画**：很慢的巡逻，一轮约 **27.4 秒**——大部分时间趴着呼吸/眨眼，偶尔往左看 1.6 秒 → 停顿 → 轻轻向右跳一步（36px，1 秒慢跳 + 0.3 秒落地回弹）→ 停顿 → 往右看 1.6 秒 → 停顿 → 轻轻跳回原位 → 停顿 → 再往左看。一轮只跳两次（约 13–14 秒一次），不会一直蹦。

**被点击**：全身闪红（MC 的受伤变红），扣 1 点血。大型史莱姆共 **16 点血**（MC 原版血量），
头顶显示 8 颗像素心（每点一次少半颗心），鼠标悬停也会显示血量。

**血扣完**：史莱姆分裂成 3 只小史莱姆，小史莱姆蹦跳着跑开；随后一只完整的新史莱姆从画面右边连续跳进来，
落地后血量回满 16 点，继续正常跳跃。

**模型深度思考时**：头顶显示像素问号 `?`，并停止跳跃；思考结束恢复跳跃。

| 状态 | 画面 |
| --- | --- |
| 普通 | 停 4500 → 左看 1600 → 停 1500 → 右跳 1300 → 停 4500 → 右看 1600 → 停 2000 → 左跳回 1300 → 停 4500 → 左看 1600 → 停 3000（一轮 27.4s，只跳 2 次） |
| 受伤 | 320ms 红色闪烁 + 压扁抖动 + 闭眼张嘴；扣 1 点血 |
| 死亡/分裂 | `split`（360ms）→ `scatter`（1900ms）→ `gap`（380ms）→ `enter`（1500ms）→ `settle2`（300ms），共 4.44s |
| 深度思考 | 静止、抬头、`?` 上下浮动 |
| 待机（偶尔） | 呼吸、眨眼 |

## 交互

- **点一下**：扣 1 点血并全身闪红；16 点血扣完后分裂成小史莱姆并换一只新的。
- **拖拽**：把它拖到任意位置，位置保存在 `localStorage`（`dsh-pet-theme-mc-slime:position:v1`）。
- **键盘**：聚焦到史莱姆后按 `Enter` / `Space` 也能触发一次扣血。
- **悬停**：显示 8 颗心。
- **深度思考**：客户端会监听当前会话的实时 reasoning 流，模型输出思考内容时头顶显示 `?`。
- `prefers-reduced-motion: reduce` 时不自动跳跃、问号不浮动，点击扣血/闪红/分裂仍可用。

## 安装

```sh
dsh plugin --profile web add /absolute/path/to/dsh-pet-theme-mc-slime
```

或在 Web GUI 的 Plugins 页面安装这个本地目录；也可以在会话里让 agent 调用
`plugin_manager` 的 `install_bundle`，目标传这个目录的绝对路径。
安装后浏览器会通过 HMR 拿到新的客户端模块；没有热更新时刷新页面即可。

## 卸载

```sh
dsh plugin --profile web remove dsh-pet-theme-mc-slime
```

## 导入 DSH Go（手机端宠物）

同一个动画已经烘焙成 DSH Go 的宠物包（schema 1，`pixelArt: true`、`scale: 1`，画布 28×40）：

- 包目录：[`dsh-go-pack/mc-slime/`](dsh-go-pack/mc-slime/)（`pack.json` + 8 张序列帧 PNG）
- 可导入的 zip：[`dsh-go-pack/mc-slime.zip`](dsh-go-pack/mc-slime.zip)

导入步骤：DSH Go → **设置 → 宠物 → 导入** → 选择 `mc-slime.zip` → 在选择器里选中「MC 史莱姆」→ 启用宠物。

DSH Go 的宠物包格式没有血量/点击计数，所以映射是：

- 普通状态 `idle` → `bounce`（慢速巡逻：长停顿、左看、轻跳、右看、跳回，27 秒一轮，只跳两次）
- 思考/等待确认 `thinking` / `notification` → `thinking`（头顶 `?`）
- 单击 `tapLeft` / `tapRight` → `hurt`（全身闪红 + 受伤）
- 连点 3 下 `tickle` → `split`（分裂 → 小史莱姆跑开 → 新史莱姆从右边跳入）
- 拖拽 `drag` → `drag`；睡觉 `sleeping` → `sleep`；出错 `error` → `error`
- 空闲时随机插播 `idle`（眨眼待机）

也就是说，DSH Go 里「点一下闪红、连点三下分裂」；完整的 16 点血逐次扣减只在 Web 桌宠里实现。

## 结构

- `index.js` — Host 半身（空实现，只为让客户端半身挂到同名 Loader 行上）。
- `cordis.patch.yml` — bundle 的 `insert` 行。
- `client.js` — 自包含的 lazy-CJS 客户端 bundle（`window.__ModuleLoader__.load`），
  包含时间轴（纯函数，可单测）、Canvas 绘制、DOM 挂载与交互。
- `test/timeline.test.mjs` — 用 Node 内置测试运行器验证时间轴、布局、槽位注册。

```sh
node --test test/*.test.mjs
```

## 说明

- 这只史莱姆是纯装饰性的桌宠，不读写会话、不调用模型、不发网络请求。
- 默认位置在右下角、输入框上方；可用鼠标拖动调整。
- 插件名里的 `pet-theme` 表示这是一个“宠物主题”；它不注册斜杠命令。

## License

本项目采用 [MIT](LICENSE) 协议，可自由使用、修改、分发。
