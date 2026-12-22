# 架构

Astro 使用 `src/pages/` 的文件路由生成首页、阅读器、干员资料、秘录和致谢页，GitHub Pages 提供静态文件。页面通过 SiteLayout 共享导航、字体和基础样式。链接统一通过 sitePath 适配仓库 base 路径。

阅读页组合 ChapterLibrary、ReaderRail、ReadingDesk 和 SearchPanel。剧情和干员秘录共用 ReaderRail，筛选与显示设置直接放在侧栏内。交互模块按功能放在 `src/features/`，阅读器样式随阅读页加载。首页统计和来源弹窗在构建时生成，客户端读取本地续读记录并显示篇章名和配图。致谢页使用 DocumentLayout 排版第三方声明，并从 Markdown 标题生成目录。

原首页 `#章节ID/段落下标` 和 `#search` 链接自动转到 `/reader/`。外观脚本按页面实际存在的控件初始化，首页和致谢页也可切换主题。

Python 工具将 `data/raw/` 中经过校验的发布包转换到 `data/generated/`。`scripts/export-static.mjs` 再将公开剧情和搜索索引导出至 `public/data/`，由 Astro 打包到 `dist/` 供 Pages 部署。

本地数据保留上游记录和校验报告。发布的 `catalog.json` 省去活动原表、活动摘要和章节引用表。每章只保存一份原始脚本，阅读器按 `raw.storyList` 的数组下标和 `kinds` 还原各行。导出时会逐章比对还原结果和本地数据，如有差异就保留该章的完整数据。导出结束后，脚本会清理 `public/data/` 里已不在当前快照中的章节、干员资料和检索分片。

首次检索时，Web Worker 复用阅读器已加载的目录，按顺序读取索引分片。同一分片中连续的同章记录共用一个篇章 ID。查询只返回当前页结果和全局计数，结果来源和上下文从对应章节读取，保留源索引及分支标记。立绘使用固定 Git tree 精确匹配。

## 个人阅读历史

- `src/features/history/records.js` 处理普通剧情的篇章状态、剧情组统计和旧键迁移。以 `chapterId` 为主键，记录 `eventId`、来源快照、源文件 SHA-256、选中下标、独立滚动锚点及像素偏移、百分比、阅读时间、状态和状态变更时间。只保留篇名和组名作为目录缺失时的兜底。站点使用的 `reading-covers.json` 和阅读页的 `catalog.json` 共用篇章标识及校验字段，秘录不参与统计。
- `SiteLayout` 挂载共用的阅读历史弹窗。首页预加载历史以显示续读卡片，干员资料和致谢页首次打开时才加载。阅读器直接使用当前读写进度的存储实例。历史列表就地展开组内篇目，复用章节目录的 `chapter-entries.js` 和状态按钮，展开和收起均不触发页面导航。
- `history-store.js` 和 `database.js` 维护浏览器 IndexedDB 的 `terra-reading-history`，其中 `chapters` 存放篇章记录，`meta` 保存迁移标记、快照发布时间和删除时间。普通保存只在同一个事务内读写当前一篇。按 `updatedAt` 倒序推导全局及各组的最后阅读位置，单独标记状态不改变顺序。每次根据当前目录计算已读数，只计算哈希匹配的篇章。
- 首次初始化枚举 `terra-reading-position-<快照>` 和 `terra-source-notes-<快照>-last`，按篇择新。旧版只有篇章 ID 的记录只定位篇首。迁移标记和记录一起提交，自动迁移保留旧键，用户删除或清空历史成功后才清理对应的位置键。清空时保留迁移标记。使用 BroadcastChannel 通知其他标签页重读变动记录，窗口重新获得焦点时也会校准。检测到已使用发布时间更晚的数据包时，旧标签页停止写入。
- `reading-context.js` 区分主动阅读和临时查阅。选中位置使用源数组下标，滚动锚点独立保存。浏览器的 `history.state` 还保留本次访问、地址片段、图文自动选中及查阅状态。滚动停止 140 毫秒后保存，页面隐藏时立即刷新。为防止卸载中断异步写入，`pending.js` 仅将尚未写完的正式进度暂存到 localStorage，下一次成功处理后清理。sessionStorage 补存本标签页最后一个浏览器条目的锚点，分享地址不会带走这些状态。
- `reading-session.js` 用最后一段正文的底边判断是否到达篇末，忽略容器底部留白。只有正常正文阅读中的主动滚动、点选或短篇翻到下篇才触发完成判断。剧情组状态由当前目录实时计算，不单独写入。组内全部篇章已读时才显示「已读」，新增或修改篇章后自动重算。

## 剧情快照

catalog.snapshot 仅包含 id（剧情包 SHA-256，用于校验及记录进度来源）、releaseTag、releaseUrl 和 publishedAt。首页以北京时间显示剧情 Release 的发布时间，来源弹窗显示版本号与发布链接；完整构建来源保留在下载的原始 manifest.json 和 release.json 中。

## 引用清单

- `src/features/references/` 负责引用功能。`model.js` 以不可变更新实现命名清单、引用条目、排序、移除恢复和批注；`sources.js` 把剧情正文、干员档案和模组正文转换为带快照信息的引用，并统一生成出处文字和站内链接。
- 清单保存在独立的 IndexedDB 数据库 `terra-reference-collections`，不改变阅读历史数据库。当前清单 ID 保存在 localStorage，只作为界面偏好。`store.js` 串行化写入、在事务完成后发布更新，并通过 BroadcastChannel 让其他标签页重新读取。
- 剧情引用沿用 `reader/#篇章ID/段落下标`。干员资料链接用查询参数 `ref` 携带档案 Pointer 或模组 ID，再用原有栏目 hash 打开页面。`operator-library.js` 在当前快照中精确匹配 `data-reference-kind` 与 `data-reference-key`，展开折叠档案并滚动高亮；找不到时只显示提示，不退回相似条目。快照 ID、剧情源文件 SHA-256 与 Pointer 为未来的更新核对保留依据。
- `markdown.js` 从存储模型生成导出内容，不读取页面 DOM。每条按当前数组顺序输出原文引用块、出处与公开绝对地址，再单独输出批注；文本进行 Markdown 转义，地址来自站点配置而不是本地预览来源。
- `ReferenceCollections.astro` 是全站共用清单抽屉，`references-dialog.js` 管理收藏目标选择、收藏提示、命名、批注自动保存、排序、撤销移除和下载。每次收藏先在独立对话框中确认已有清单或新建并命名，再把引用写入指定清单。阅读正文收藏按钮由 `createStoryLine` 挂载，干员档案和模组按钮及目标标识由 `renderOperatorContent` 输出。干员秘录 iframe 不提供引用入口。
