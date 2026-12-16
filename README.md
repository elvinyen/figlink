# FigLink

## 从本地发布包安装

1. 安装 Node.js 20+，解压 Figma 插件 ZIP。
2. 用 `codex mcp add figlink -- npx -y /absolute/path/figlink-0.4.0.tgz` 注册 MCP。在新聊天里调用 `files`，Codex 会按需启动桥接。
3. Figma 桌面版中选择 Plugins → Development → Import plugin from manifest…，导入解压后的 manifest.json。已有同 ID 的开发插件时，请重新导入新 ZIP 中的清单。
4. 运行 FigLink。首次连接时，将面板短码告诉 Codex，调用 `pair`。短码有效期约两分钟。之后会自动重连，不需要手动复制长期密钥。

仅在 npm 正式发布后，才可把本地 .tgz 路径改为发布的包名。服务器在每台电脑上生成本地凭据，默认存放在 ~/.figma-relay。插件保存自己的设备凭据。备份或分发时只分享发布包。

## 日常使用

在所需文件运行插件。点「隐藏面板并继续运行」保留后台连接。可通过 `show_panel` 恢复面板。多个文件在线时，通过 `files` 查询连接 ID，再通过 `use_file` 指定目标。断线期间的写入不会自动重放，重连后先读取选区确认结果。

## 在另一终端或 Codex 中调用

先读选区，确认文件、页面和节点 ID。以下 ID 来自测试草稿，换文件后请替换。

```sh
node bridge.mjs status
node bridge.mjs files
# 多文件时，第三个参数传连接 ID
node bridge.mjs selection null FILE_ID
node bridge.mjs selection
node bridge.mjs text '[{"id":"1:2","text":"Codex"},{"id":"1:4","text":"本地桥接已连接"}]'
node bridge.mjs layout '[{"id":"1:3","layoutMode":"HORIZONTAL","itemSpacing":24,"paddingLeft":20}]'
node bridge.mjs layout '[{"id":"1:2","width":42,"height":18}]'
```

布局支持 x、y、width、height、layoutMode（NONE、HORIZONTAL、VERTICAL）、itemSpacing 和 paddingLeft/Right/Top/Bottom。自动布局子层位置由父层决定。文字整层替换，混合样式可能变化，固定宽度可能换行。每次最多读取 2000 层、写入 500 项。写入只允许当前选区和后代，跳出范围或锁定会报错。运行时错误可能部分生效，请重新读取，必要时在 Figma 撤销。超时不要直接重试写入。

CLI 和本地 MCP 通过带密钥的本机 HTTP 调用中继，Figma 插件使用本机 WebSocket 长连接。服务只监听回环地址 localhost:38474，不调用 Figma 官方远程 MCP。Figma 文件自身仍按 Figma 设置同步，Codex 会看到命令输出。
