<h1 align="center"><img src="assets/slipwing.png" width="72" align="absmiddle" alt=""> Slipwing</h1>

<p align="center"><a href="https://github.com/narmi924/slipwing/stargazers"><img src="https://img.shields.io/github/stars/narmi924/slipwing?style=flat&logo=github&logoColor=5a2a1c&label=Star&labelColor=F0DEC8&color=C64A2F" height="26" align="absmiddle" alt="GitHub 星标"></a>&nbsp;&nbsp;&nbsp;&nbsp;<a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a></p>

Slipwing 是基于 [vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop) 和
[vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) 独立制作的 Windows 版本。它把你的桌面软件和浏览器交给
AI agent，鼠标留给你。只支持 Windows；macOS 和 Linux 请用官方的 agent-desktop 和 agent-browser。

https://github.com/user-attachments/assets/ba7ed6d3-b4db-4920-818d-1e4c7708f7d1

## 能做什么

- **你干你的，它干它的。** 它读窗口的控件树（Windows 的 UI 自动化），在你没看的窗口里填字段、按按钮、选选项，你打字的窗口一直在前台。
- **就用你的 Chrome。** 带着你的登录状态，在自己的标签页里做事，不碰你开着的页面。
- **网页到桌面，一次做完。** 在网站上读，在桌面软件里填，一段脚本跑一次。一张 6 项的网页表，填完提交 0.71 秒。
- **自绘界面也拿得下。** 没有控件可读的窗口，从画面里读字，点击先在后台送过去。
- **只发一次。** 发送、提交、付款、删除，等你在对话里点头才做。可能已经点到的按钮，先核对，再决定下一步。
- **教一次就会。** 做成过的事存个名字，下次换个值叫名字就行。8 件重复的事从 360 秒降到 189 秒。
- **到点接着干。** 渲染完了、下载到了、窗口显示完成了，它接着往下做。
- **录屏像真人。** 做演示和教程时，光标顺滑移动，按键按真人的节奏落下。
- **什么 agent 都能接。** 能跑命令的，用 `slipwing skill` 就学会怎么用；支持 MCP 的，拿到的是同一套工具。

![你的 agent 调用 slipwing 命令；网页步骤交给 agent-browser 和 Chrome，桌面步骤交给 agent-desktop 和 Windows 软件；真的鼠标键盘只在你同意之后才用](assets/slipwing-architecture-zh.svg)

## 快速开始

需要 Windows 10 或 11（x64），以及 [Node.js](https://nodejs.org) 22.13 或更新版本。在 PowerShell 里运行：

```powershell
npm install -g slipwing --allow-scripts=slipwing
```

它会装上 `slipwing` 命令。能跑命令的 agent 都可以从 `slipwing skill` 学会用法；安装时还会顺手登记到 Claude Code、Codex 和 Antigravity 的 skill 目录。`slipwing setup` 会把它接进这台电脑上找到的 agent，包括 Cursor、Claude 桌面版和 Windsurf；别的 agent 用 `slipwing skill --install --dir 它的skill目录` 加进去。已经装了官方 `agent-desktop` 或 `agent-browser` 的，原来的不受影响。重启 agent，试试这两句：

> 用 slipwing 真人模式在 VS Code 窗口里翻代码、上下滚动，摸鱼 20 分钟，我按 Esc 就停，别用代理鼠标用默认鼠标就行。

> 用 slipwing 把我小红书创作中心这周每篇笔记的阅读、点赞、收藏整理成一张表给我，不要影响我前台工作。

如果 npm 拦截了安装脚本，运行 `slipwing skill --install` 登记技能。其他问题可运行 `slipwing doctor` 检查，每个问题都会给出一条能直接运行的命令。

也可以把下面这段直接发给 agent：

```text
帮我装 Slipwing（https://github.com/narmi924/slipwing ）：运行
npm install -g slipwing --allow-scripts=slipwing
然后运行 slipwing skill，以后照着它用。
```

- **用你自己的 Chrome：** 在 `chrome://inspect/#remote-debugging` 打开远程调试，只做一次。之后每次重启 Chrome，第一次连接时 Chrome 会请你点一下允许。
- **接进别的 MCP 客户端**（[Glama 页面](https://glama.ai/mcp/servers/narmi924/slipwing)）：
  `{ "mcpServers": { "slipwing": { "command": "cmd", "args": ["/c", "slipwing", "mcp"] } } }`
- **在 WSL 里用：** 装在 Windows 上就行。WSL 里有 Node.js 22.13 或更新版本时，直接运行 `slipwing`，它会交给 Windows 那边执行，设置和动作跟 Windows 共用。在 WSL 里运行一次 `slipwing skill --install`，WSL 里的 Claude Code 和 Codex 就能用；MCP 客户端的 command 写 `slipwing`，args 写 `["mcp"]`。
- **你的数据** 都在 `%USERPROFILE%\.agent-desktop`：动作、偏好、任务记录。删掉这个文件夹就回到初始状态。
- **卸载：** 先运行 `slipwing setup --remove`，再运行 `npm uninstall -g slipwing`。

## 用法

直接告诉 agent 你要什么。下面这些话会改变它的做法：

| 你说 | 它怎么做 |
|---|---|
| 没说怎么做 | 在后台、在一个你看不见的浏览器里做 |
| “用我的浏览器” | 在你已登录的 Chrome 里单开一个标签页，照样在后台 |
| “让我看着做” | 在屏幕上按真人的节奏做，琥珀色光标提醒你别碰 |
| “这是要录屏的” | 同上，光标保持你原来的样子 |
| “直接用鼠标就行” | 需要的步骤直接用键鼠，不放慢 |
| “存下来” | 存成一个动作，以后叫名字就能再做 |
| “导出完了就上传” | 等那个窗口或文件出现，再跑上传 |
| “这个项目以后都……” | 记住这个项目文件夹用哪种做法 |

软件不在眼前时能做什么，在 Windows 11 上实测：

| 软件的窗口 | 有控件的软件 | 自绘界面的软件 |
|---|---|---|
| 被别的窗口盖住 | 读、点、填 | 读画面；软件接受时字也能送进去，比如微信 4.2 |
| 最小化 | 一样：在你的窗口后面打开，做完再最小化回去 | 一样能读画面 |
| 关到托盘 | 先从托盘打开 | 先从托盘打开 |

网页在一个不出现在屏幕上的浏览器里做，不受这些影响。

## 为什么做

我在自己干活的 Windows 电脑上用写代码的 agent，想让它们在浏览器和桌面软件里替我跑腿，又不抢我的鼠标。Vercel 的这两个工具是对的起点，我就在它们上面补齐了我需要的部分。

| 工具 | 它做得好的 | 它缺少的 |
|---|---|---|
| [Codex 的 Computer Use](https://developers.openai.com/codex/app/computer-use)、[Claude 的电脑操控](https://code.claude.com/docs/en/desktop#let-claude-use-your-computer) | 应用自带，看截图，什么窗口都能操作 | 在 Windows 上要占用鼠标和前台 |
| [Windows-MCP](https://github.com/CursorTouch/Windows-MCP)、[Hybrid Computer Use](https://github.com/microsoft/Hybrid-Computer-Use) | 读 UI 自动化，通过 MCP 什么模型都能用 | 点击和打字用的是真的鼠标键盘 |
| [agent-desktop](https://github.com/vercel-labs/agent-desktop)、[agent-browser](https://github.com/vercel-labs/agent-browser) | 通过 UI 自动化和 Chrome 调试协议在后台操作 | 一件事不能同时用上两个；在 Windows 上打字、拖拽、右键都要占屏幕；后台操作可能把窗口拉到前台（[#567](https://github.com/vercel-labs/agent-desktop/issues/567)） |
| [Sidehand](https://github.com/Blue-B/sidehand) | 不动你前台的窗口，任何 MCP 客户端都能用，桌面软件上很快 | 网页只能通过浏览器窗口操作，后台选不了 `<select>` 下拉框，做过的事存不下来 |
| [Cua Driver](https://github.com/trycua/cua) | Windows、macOS、Linux 都能在后台操作原生软件和 Chrome，用 UI 自动化、窗口消息和 Chrome 调试协议 | 文档里没写存下来的任务，也没写等窗口、等文件 |
| [Magpie Browser](https://github.com/yetone/magpie)、[ego lite](https://github.com/citrolabs/ego-lite) | 通过扩展用你的浏览器（Magpie），或者用它自带的浏览器（ego lite），带着你的登录在后台做 | 只能操作网页，不能操作桌面软件；ego lite 的 Windows 版还是测试版 |
| [Anode](https://github.com/skulitom/Anode) | 给 agent 单开一个 Windows 会话，有自己的指针和焦点 | 要 Windows 专业版、企业版或教育版，家庭版用不了 |

## 比官方多了什么

### agent-desktop

- 后台操作时，你正在用的窗口留在前台。连跑三次，前台笔记窗口收到的字一个不少：58/58、55/55、51/51。
- 自己绘制界面的窗口，从画面里读字，点击也在后台送过去。
- 在微软拼音这类输入法下打字，字不丢、顺序不乱。
- 按真人节奏移动光标和打字；agent 用着鼠标时光标变成琥珀色，你一碰鼠标键盘它就暂停。
- 每次操作后报出改了什么，确认保存真的写进了文件，等你停下打字再动手。
- 控件被挡住一部分时点露出来的那部分；按名字打开已安装的软件；读出选中的文字。
- 一次取回一个节点的全部子控件，读大窗口更快。
- 老式 Win32 和 WinForms 软件里，点了会弹对话框的按钮，对话框一出来就返回，并说出是哪个窗口。原来这一下要卡 20 秒，对话框关掉之前整个软件都读不了。

### agent-browser

- 在你正开着的 Chrome 里单开一个标签页做事，不碰你原来的标签页。
- 后台标签页里的点击 75 毫秒返回，原来要等 5 秒左右。
- 对不认插入文字的输入框，发真实的按键。
- 没有标签的输入框，按旁边的文字找到它。
- 点嵌套框架里的按钮、CSS 轮播按钮、被挡住一部分的目标，都能点准。
- 每个改动页面的命令都报出结果：换了网址、开了新标签页，还是弹了对话框。
- 按真人节奏移动光标和打字。

### `slipwing` 命令

- 网页步骤和桌面步骤写进一段脚本，一次调用做完。读一个网页 0.27 秒，读一遍桌面窗口 0.3 到 0.56 秒（Windows 11，7 次取最快）。
- 三种浏览器：默认是干净的浏览器，也可以用你已登录的 Chrome，或者 agent 自己登录过一次的专用浏览器。
- 四种做法：默认后台，另有看着做、录屏、直接操作；可以按这一次、按动作、按项目文件夹或者所有地方记住。
- 发送、提交、付款、删除这几步，等你在对话里同意才做。
- 几个 agent 都要用真鼠标键盘时轮流用，后台的活照常同时干。
- 一次点击可能已经送到时，先核对再决定要不要再点；Windows 不肯把你的窗口还回前台时，停下来不打字。
- 同一个程序开了两份文档时，按窗口归属判断弹窗来自哪一份。另一份文档弹出对话框，不会被当作这次点击成功的证据。
- 动作、后台任务，以及等某个窗口、某行字、某条通知或某个文件出现再接着做的“盯着”。
- 什么 agent 都能用：能跑命令的从 `slipwing skill` 读用法，不能跑命令的接 MCP 服务。

## 致谢

Slipwing 能做出来，是因为 Vercel Labs 把 agent-desktop 和 agent-browser 开源了。感谢两个项目的维护者和贡献者。适合上游的修复会以 PR 的形式提回去：[agent-desktop](https://github.com/vercel-labs/agent-desktop/pulls?q=author%3Anarmi924)、[agent-browser](https://github.com/vercel-labs/agent-browser/pulls?q=author%3Anarmi924)。也感谢 [LINUX DO](https://linux.do/) 社区。

Slipwing 与 Vercel 没有隶属关系，也没有得到 Vercel 的背书。Slipwing 的问题请在这里提，不要提到上游。这个仓库放的是 `slipwing` 命令、它的 skill 和打包脚本；两个程序分别从 [narmi924/agent-desktop](https://github.com/narmi924/agent-desktop) 和 [narmi924/agent-browser](https://github.com/narmi924/agent-browser) 这两个 fork 编译，上面列出的改动都在那里。`slipwing --version` 会打出它们基于的上游提交。

## 许可证

Apache-2.0，和两个上游项目一致。安装包里带着两个上游的许可证文件，对它们的每一处改动都在两个 fork 的提交历史里。
