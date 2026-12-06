# zh-t2s

基于 [opencc-js](https://github.com/nk2028/opencc-js) 的 Tampermonkey 网页繁简转换脚本，默认繁→简，支持简→繁、动态内容和自定义词典。

[![Greasy Fork](https://img.shields.io/badge/Greasy%20Fork-安装-670000?logo=greasyfork&logoColor=white)](https://greasyfork.org/zh-CN/scripts/585653-%E7%B9%81%E8%BD%AC%E7%AE%80-zh-t2s)
[![GitHub](https://img.shields.io/badge/GitHub-源码-181717?logo=github&logoColor=white)](https://github.com/weiningwei/zh-t2s)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Version](https://img.shields.io/badge/version-2.18.2-green)](CHANGELOG.md)

![繁体网页转换前后对比](docs/before-after.png)

*左：原文；右：繁→简转换后。*

## 功能

- 双向转换，简→繁可选台湾或香港字形，默认不改地区用词。
- 动态内容自动转换，覆盖 open shadow DOM（如 B 站新版评论区）。
- 自定义词典可修正少见词、保留人名，支持预览与 JSON 导入导出，全局与单一站点两级配置。
- 浮动面板与快捷键控制，按网站记住方向，关闭时还原原文。

## 安装

1. 安装 [Tampermonkey](https://www.tampermonkey.net/)。
2. 在 [Greasy Fork 脚本页](https://greasyfork.org/zh-CN/scripts/585653-%E7%B9%81%E8%BD%AC%E7%AE%80-zh-t2s) 点“安装此脚本”；也可打开 [源码](zh-t2s.user.js) 安装。
3. 打开中文网页即可，默认繁→简。

## 使用

| 入口 | 说明 |
| --- | --- |
| 浮动按钮左键 | 展开面板：当前状态与统计、此网站偏好、全局默认、词典、快捷键、更多工具 |
| 浮动按钮右键 | 切换繁→简／简→繁 |
| 拖动按钮 | 移动位置，刷新后保留 |
| `F8` / `F9` | 切换繁→简／简→繁，再按一次当前方向即关闭 |
| 油猴菜单 | 繁→简、简→繁、重置所有设置、显示／隐藏浮动按钮 |

- 站点偏好按域名精确匹配，可选跟随全局／繁→简／简→繁／不转换；“仅本次访问（暂停）”不保存，刷新后恢复。
- 快捷键和按钮右键沿用当前设置范围，两个方向不能重复；F1–F12 可单独使用，其他按键须带 Ctrl、Alt 或 Cmd。输入框聚焦或弹窗打开时不响应。
- 简→繁时面板可选台湾（默认）／香港字形，例如 `里面` → `裡面`／`裏面`。
- 面板统计的是发生变化的原文长度，刷新页面或切换设置后重新计数。
- 同源标签页即时同步方向、字形、快捷键和站点偏好。

## 自定义词典

面板 → **📖 自定义词典**，选繁→简或简→繁，每行一条“网页原词 => 期望结果”：

```text
滑鼠 => 鼠标
乾隆 => 乾隆
```

- 同一位置优先最长词，命中的词直接输出，其余部分交给 OpenCC。
- 两个方向独立配置；按字面匹配，区分大小写，不跨文本节点。
- 尽量用整词，单字规则可能切断 OpenCC 的分词上下文。
- 每方向最多 1000 条（全局与每个站点分别计算），原词最多 256、替换词最多 1024 个字符。
- 编辑器顶部可切换“全局／仅此网站”：本站规则与全局合并，同原词由本站覆盖；预览不改动网页，保存后才生效。

支持 JSON 导入导出（最大 2 MB）：

```json
{ "t2s": [["滑鼠", "鼠标"]], "s2t": [["头发", "頭髮"]] }
```

## 更多工具

面板“更多工具”中还有：

| 工具 | 说明 |
| --- | --- |
| 此网站忽略区域 | 每行一个标签、.class 或 #id，最多 20 条 |
| 站点偏好管理 | 搜索、修改已设置的网站 |
| 选中文字转换 | 转换选中的文字或粘贴文本，最多 20000 字符 |
| 设置备份与恢复 | 导出／导入全部设置，导入后刷新 |
| 重置所有设置 | 清空全部设置，建议先导出备份 |

## 限制

- 转换正文、标题、按钮文字及 `title`、`alt`、`aria-label`、`placeholder` 等属性；输入框内容、脚本与样式、模板及嵌入内容不转换，正在编辑的富文本也不动。
- open shadow DOM 内的文字会转换，closed shadow root 无法访问。
- 默认不在 iframe 中运行。
- 网页作者可给元素加 `class="ignore-opencc"`，其内容与属性保持原样。
- 少数网站会自己把文本强制转成繁体，脚本写入的简体会被立刻改回去。这类站点请用它自己的繁／简开关；没有开关时把“此网站”设为“不转换”。

## 依赖与反馈

唯一依赖是通过 jsDelivr `@require` 加载的 `opencc-js@1.4.2`，字典已打包，无需额外下载。引擎不可用时转换禁用，菜单与面板仍可管理设置，可检查控制台的 `[zh-t2s]` 警告。

问题请提交到 [GitHub Issues](https://github.com/weiningwei/zh-t2s/issues)，历史变更见 [CHANGELOG](CHANGELOG.md)，维护说明见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

许可证：[MIT](LICENSE)。
