# 开发

Node.js 24+、npm、Python 3.10+。运行 `npm ci`、`npm run data:bootstrap`、`npm run dev`。生产校验运行 `npm test`、`python -m unittest discover -s tests -p "test_*.py"` 和 `npm run build`。使用 `npm run preview` 检查完整仓库子路径。

提交 main 自动发布 GitHub Pages。剧情数据由 CI 按 config/data-source.json 重新下载并校验，不提交生成数据。阅读历史由浏览器保管，跨快照恢复依赖篇章 ID 和源文件 SHA-256。

全站导航在 `src/components/SiteHeader.astro`，页面外壳和文档排版在 `src/layouts/`。阅读界面和干员资料组件分别位于 `src/components/reader/` 和 `src/components/operators/`。阅读交互及其样式在 `src/features/reader/`，目录、场景和搜索各有独立的功能目录。跨页面共用的变量和基础样式在 `src/styles/`。

`npm run data:bootstrap` 复用已校验的 `data/raw/` 发布包，并把转换结果写入 `data/generated/`。旧工作区的 `reader/data/` 仍可作为已有数据读取。立绘工具的本地缓存与报告分别放在 `data/assets/` 和 `data/reports/`。

`npm run format` 支持 Astro 组件。生产构建后运行 `node scripts/check-online.mjs`，检查页面导航、阅读控件、静态数据和部署子路径。

更新 `config/figure-source.json` 的立绘快照后，可用 `python scripts/figures.py --path-list-from <资源仓库路径>` 从对应 Git 目录树重建 `config/figure-paths.txt`。资源仓库可用 `--filter=blob:none` 获取目录树。浏览器使用这份清单定位图片，PNG 仍从固定版本的上游仓库加载。

## 阅读历史验收

`npm test` 包括阅读位置、状态、旧键迁移和剧情组自动完成测试。使用真实数据构建后，还可以在能解析 `playwright` 包的环境中运行下面两个独立脚本。默认使用 Playwright 的 Chromium，也可用 `CHROME_PATH` 指定本机 Chrome 可执行文件。无需改动项目的运行依赖。

```sh
node tests/browser/history-storage.mjs
node tests/browser/reading-history.mjs
```

前者用隔离的浏览器环境和真实 IndexedDB 事务测试双标签页、迁移、配额回滚及旧快照写入保护。后者默认在浏览器请求时读取本地 `dist/`，也可传入带子路径的预览地址作为参数。它会阻止第三方图片请求，外部资源可用性需另行检查。

## 阅读模式验收

构建后运行 `node tests/browser/corpus-search.mjs`，检查关键词与双人检索的发言人补全、发言间距、分页、篇章筛选、原文定位和返回。测试读取本地构建数据，浏览器环境与阅读历史验收相同。

构建后运行 `node tests/browser/reader-view-modes.mjs`，可在桌面和手机视口检查 IS-2 第 88 句的图文切换、画面比例、从顶栏和工具区进入专注模式、退出后的布局恢复及章首定位。环境要求与上面的阅读历史脚本相同。默认用 16∶9 和 4∶3 的测试图，设置环境变量 `READER_LIVE_ART=1` 可改用项目配置的远程背景与立绘。

## 已读回顾验收

`npm test` 中的 `read-recap.test.mjs` 覆盖已读状态、源文件哈希、个人阅读顺序、上下文边界与窗口合并。构建后运行 `node tests/browser/read-recap.mjs` 可在真实浏览器中验收；也可以先启动预览服务器，再把 `/Terra-Records/` 地址作为参数传入。脚本写入隔离的 IndexedDB 阅读记录：读完第 1、3 篇，未读第 2 篇，正在读第 4 篇，并加入一篇源哈希已过期的记录。它检查回顾只显示第 3、1 篇及其台词和上下文，点击台词临时跳转后通过「返回原段落」恢复原篇、原段落与原滚动位置，且阅读记录保持不变；再通过阅读历史取消一篇的已读标记，确认回顾和独立干员页都将其移除，同时检查无记录时的空状态。环境要求与上面的阅读历史脚本相同。

## 干员外文名验收

数据脚本测试覆盖 `appellation` 的投影，包括引号、重音字母、俄文、重复名称和缺失值。构建后运行 `node tests/browser/operator-appellations.mjs` 可检查独立资料页与阅读器资料窗中的小字位置、字号、原样拼写及 320 像素视口下的换行；环境要求与阅读历史浏览器脚本相同。重新生成数据使用 `python scripts/bootstrap.py`，会复用已校验的本地发布包。

## 引用清单验收

`npm test` 中的 `references.test.mjs` 覆盖三类来源、清单操作、批注、出处链接和 Markdown 转义。以下两个脚本使用与阅读历史验收相同的 Playwright 环境。

- `node tests/browser/reference-storage.mjs` 用合成数据和真实 IndexedDB 检查双标签页并发写入、去重、事务回滚、删除保护和漏收广播后的同步。无需构建站点。
- 用真实数据构建后运行 `node tests/browser/reference-collections.mjs`，默认读取 `dist/`，也可传入带 `/Terra-Records/` 的预览地址。核对左侧来源类型，确认收起时原文最多两行，下方依次显示发言人（如有）、出处和一行批注。多条同时展开后，全文仍在出处上方。检查收藏、批注、排序、移除与撤销、重复定位、保存失败或切换清单时的导出行为，以及秘录浮窗和 320 像素视口。脚本会下载 Markdown，核对顺序，并将三条公开链接映射到本地验证出处。

## 正文人名白名单

在 `config/character-names.txt` 中每行填写一个人名或别名。在行首加 `#` 可停用此写法，例如 `# 格拉尼`。`##` 用于说明，名字后也可以用空格和 `#` 添加备注。重新构建后，白名单中能查到干员资料或历史台词的名字会显示为正文入口。

上游剧情更新通过数据校验后，自动更新工作流会把首次收录的发言名追加到文件末尾，再验证站点构建。同步时会识别已注释的名字，原有顺序和备注会保留。手动同步可在 `npm run data:bootstrap` 后运行 `node scripts/update-character-names.mjs`。

## 界面图像

启动页的字标、背景和进度由 HTML 和 CSS 渲染。首页以原创 SVG 绘制至纯源石，并用 Canvas 绘制弧光和滚动字标。系统启用减少动态效果时显示静态源石和标题。启动进度来自界面和剧情档案的初始化。

`config/scene-source.json` 锁定剧情插图与背景的来源，`config/story-cover-source.json` 保存游戏档案的主题图索引。首页续读和最近更新使用同一个封面解析器，优先取当前篇章的档案图，其次取所属活动或章节的主题图。更新素材索引时可用 Git 的 `--filter=blob:none` 获取目标提交，用 `git ls-tree` 核对 PNG 文件名。站点按需从固定提交读取原图。

泰拉纪年由 `scripts/story_data/chronology.py` 从国服脚本的地点时间标牌和独立日期行生成。人工核对的日期可加到 `config/story-chronology.json`，填写篇章源路径、本篇唯一的匹配原句和日期。年份取自外部年表时附上来源链接。每次重新生成数据都会重新查找原句，匹配唯一后才生成定位。运行 `npm run data:bootstrap` 可从已有剧情包提取纪年并重新导出。
