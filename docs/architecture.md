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

## 已读回顾

- `src/features/operators/read-recap.js` 只读取 `history.get(chapterId)` 中状态为 `read`、`sourceHash` 与当前篇章 `sha256` 一致、`eventId` 也匹配的记录，并在返回任何篇章元数据前完成过滤。排序取 `updatedAt ?? statusAt` 的倒序，与个人最近阅读记录一致，不依赖目录或活动开放顺序。
- `buildRecapExcerpts` 只取阅读正文，把目标发言前后各两段作为上下文，并合并重叠或相邻的窗口；上下文不跨篇章。`read-recap-view.js` 按筛选后的顺序渲染，只展开最近一篇并按需读取完整章节，已有章节加载器继续用于读取。读取完成和渲染前会再次核对已读状态与源哈希，失效时不展示原文。
- `operator-library.js` 在角色资料窗及独立干员页增加「已读回顾」栏目，点击正文角色名时以它为默认栏目；独立页面的 `#干员ID/recap` 是可分享路由。`site-history.js` 为独立页提供共享的懒加载阅读历史实例，栏目订阅该实例，其他标签页修改已读状态后会重新筛选和渲染。
- 阅读器内的回顾跳转使用 `openRecapEntry`：它先记下原浏览器条目，再以临时查阅和 `recapReturn` 历史状态打开目标段落，不写入正式进度。新增的「返回原段落」按钮调用浏览器返回，由已有历史条目恢复原篇章的选中段落、滚动位置和续读记录。独立干员页仍使用原有的临时原文跳转。

## 剧情快照

catalog.snapshot 仅包含 id（剧情包 SHA-256，用于校验及记录进度来源）、releaseTag、releaseUrl 和 publishedAt。首页以北京时间显示剧情 Release 的发布时间，来源弹窗显示版本号与发布链接；完整构建来源保留在下载的原始 manifest.json 和 release.json 中。

## 干员外文名

`operator_profiles.py` 从锁定数据包的 `character_table.json` 读取干员的 `appellation`，原样写入干员目录摘要及个人资料 JSON，缺省时为空字符串。`OperatorLibrary` 的大号标题拆为 `operatorTitleName` 与较小的 `operatorTitleAppellation` 两个节点；目录、阅读器资料窗和独立干员页共用该标题结构。显示时不翻译、不校正拼写、不去除引号或重音，外文名与大名相同或为空时的处理分别由标题文本和隐藏属性控制。外文名始终另起一行、左对齐显示在大名下方，长名称在自身宽度内换行。

## 引用清单

- `SiteLayout` 挂载共用抽屉 `ReferenceCollections.astro`。各入口不显示数量角标，`references-dialog.js` 在首次打开清单或收藏时才连接数据库。干员秘录及其资料浮窗不提供入口。
- 每条引用用独立的 `<details>` 展示，左侧标明来源类型。顶部突出显示原文，收起时最多两行，展开时显示全文。原文下方依次显示发言人（如有）、出处和批注。批注收起时预览一行，展开后可编辑。可同时展开多条，重开或切换清单时全部收起。
- `src/features/references/sources.js` 从剧情、档案和模组数据提取原文、出处和快照信息。`model.js` 按出处在清单内去重，处理排序、批注和移除恢复。重新收藏同一出处后，撤销移除会检查原文、快照和批注，避免覆盖新内容。
- 剧情链接沿用 `reader/#篇章ID/段落下标`。干员资料链接用 `ref` 传递档案 Pointer 或模组 ID。`operator-library.js` 精确匹配后展开栏目并高亮目标，找不到时显示提示。重复点击当前地址时，`references:reveal` 触发重新定位。
- `store.js` 在独立的 IndexedDB 数据库 `terra-reference-collections` 中保存清单，localStorage 只记当前清单 ID。每次修改在同一读写事务内读取最新记录并写回。不同条目的并发修改可以并存，同一条批注以最后提交的内容为准。事务提交后通过 BroadcastChannel 通知其他标签页重读。窗口重新获得焦点或从浏览器缓存恢复时也会重读，数据未变时跳过重绘。
- 仅在新建或更改清单名称时，在写入事务内检查规范化后的名称是否已被占用。旧版同名清单保留各自的 ID 和内容，仍可编辑、改名或删除。
- 导出时记住所选清单 ID，等待批注保存完成，再重读清单。只检查该清单中仍存在的条目，保存失败的草稿保留在当前页面，可切回重试。`markdown.js` 按存储顺序导出完整原文、出处和批注，转义 Markdown 特殊字符，并按站点配置生成公开绝对链接。
