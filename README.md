[![泰拉纪事首页动画，Terra Records 字样穿过源石](.github/assets/homepage.gif)](https://Luckyblock233.github.io/Terra-Records/)

《明日方舟》国服剧情的非官方在线阅读器，支持图文阅读、全文检索和干员资料查询。

**[在线阅读](https://Luckyblock233.github.io/Terra-Records/)** · [阅读指南](docs/reader-guide.md) · [反馈问题](https://github.com/Luckyblock233/Terra-Records/issues) · [致谢与权利说明](THIRD_PARTY_NOTICES.md)

## 在线使用

- **[阅读剧情](https://Luckyblock233.github.io/Terra-Records/reader/)**　按活动名、篇名或关卡代号查找章节，也可以按国服开放时间、泰拉纪年或曲谱浏览。图文模式会随段落切换立绘、背景和插图。
- **[全文检索](https://Luckyblock233.github.io/Terra-Records/reader/#search)**　搜索正文、选项或发言标签。例如，搜索[「切尔诺伯格」](https://Luckyblock233.github.io/Terra-Records/reader/?q=切尔诺伯格#search)后，可以展开前后文，也可以点击结果跳到原文。首次检索需要下载索引。
- **[双人剧情](https://Luckyblock233.github.io/Terra-Records/reader/?mode=pair#search)**　查找两人都发言的篇章，例如[德克萨斯与拉普兰德](https://Luckyblock233.github.io/Terra-Records/reader/?mode=pair&first=德克萨斯&second=拉普兰德#search)。可以限定两句之间的距离，也可以只看本篇中两人的台词。
- **[干员资料](https://Luckyblock233.github.io/Terra-Records/operators/)**　按名称或 ID 查找干员，按职业、出身地、种族和参与剧情筛选。打开[能天使的资料页](https://Luckyblock233.github.io/Terra-Records/operators/#char_103_angel)可查看档案、模组、秘录和历史台词。

干员资料页和正文中的干员资料窗会在大号中文名下方显示锁定游戏数据中的外文名，保留原有拼写、重音和引号。

阅读时可以按说话人筛选，对照正文、脚本指令和源 JSON，也可以调整字体、行距和明暗主题。点击正文段落后复制地址栏链接，即可分享这一段。

点顶栏的时钟图标打开[阅读历史](docs/reader-guide.md#阅读历史)。每个剧情组都能独立续读，也可直接在历史列表中展开目录。检索和段落链接默认只作临时查阅，点「从这里继续阅读」才会保存这个位置。剧情包更新后，源文件未变的篇章可以接着读。

正常阅读时，滚动读完正文会自动记为已读。全部篇章读完后，剧情组自动显示「已读」。阅读历史和显示设置只保存在当前浏览器。

在正文中点击角色名，资料窗会先展示该角色的「已读回顾」：按个人最近阅读顺序列出当前版本中仍为已读的篇章、角色台词和上下文。未读、在读以及原文已更新的篇章不会出现在回顾里。点回顾中的台词可临时回到原文，再点「返回原段落」即可继续原先的阅读进度。

在剧情正文、干员档案或模组条目旁点「收藏引用」，可以把原文加入命名引用清单，再统一添加批注、调整顺序并导出 Markdown。清单只保存在当前浏览器，详见[引用清单](docs/reader-guide.md#引用清单)。

## 本地运行

本站由 Astro 生成静态页面，无需后端服务。推荐使用 Node.js 24、npm 和 Python 3.12。数据脚本支持 Python 3.10 及以上版本。

```sh
git clone https://github.com/Luckyblock233/Terra-Records.git
cd Terra-Records
npm ci
npm run data:bootstrap
npm run dev
```

打开终端显示的 `/Terra-Records/` 地址。

首次运行 `npm run data:bootstrap` 会从 GitHub 下载 [config/data-source.json](config/data-source.json) 指定的剧情包，校验 SHA-256 后生成本地数据。若系统只有 `python3` 命令，可用 `python3 scripts/bootstrap.py` 代替这一步。

日常开发只需运行 `npm run dev`。如果拉取更新后提示数据版本不匹配，先重新运行 `npm run data:bootstrap`，再启动开发服务器。

也可以在仓库根目录运行启动脚本。脚本会在缺少依赖或剧情目录时自动准备。

- PowerShell 用 [`.\start-reader.ps1`](start-reader.ps1)
- macOS 和 Linux 用 [`sh ./start-reader.sh`](start-reader.sh)

### 测试与预览

安装依赖后即可运行前端和 Python 单元测试，无需下载剧情包。

```sh
npm test
python -m unittest discover -s tests -p "test_*.py"
```

准备好剧情数据后，构建并检查生产版本。

```sh
npm run build
node scripts/check-online.mjs
npm run preview
```

原始剧情包和转换结果保存在 `data/`。构建时，脚本将章节和检索索引导出到 `public/data/`，再由 Astro 生成 `dist/`。这三个目录都无需提交。

## 数据更新与部署

首页的「数据来源与版本」显示当前剧情包及其发布链接。剧情来自 [arknights-data-pipeline](https://github.com/3aKHP/arknights-data-pipeline/releases)，干员实装日期来自 [PRTS Wiki](https://prts.wiki/w/干员实装时间)。立绘、背景和插图按需从 [ArknightsAssets2](https://github.com/ArknightsAssets/ArknightsAssets2) 的固定版本加载。

| GitHub Actions 工作流                                                                | 触发方式             | 用途                                                                 |
| ------------------------------------------------------------------------------------ | -------------------- | -------------------------------------------------------------------- |
| [Update story data](.github/workflows/update-story-data.yml)                         | 每 6 小时或手动      | 校验剧情包，更新数据版本和[发言人名单](config/character-names.txt)。 |
| [Update operator release dates](.github/workflows/update-operator-release-dates.yml) | 每 6 小时或手动      | 同步[国服干员实装日期](config/operator-release-dates.json)。         |
| [Deploy GitHub Pages](.github/workflows/deploy.yml)                                  | 推送到 `main` 或手动 | 测试、构建并发布 `dist/`。                                           |

两项定时任务在数据变化且验证通过后才提交并触发部署。手动运行 `Update story data` 时，即使没有新数据也会重新验证并发布。

自行部署时，在仓库的 **Settings → Pages** 中将来源设为 **GitHub Actions**。按部署地址设置 [astro.config.mjs](astro.config.mjs) 的 `site` 和 `base`。若更改 `/Terra-Records/` 子路径，还需同步调整[构建检查](scripts/check-online.mjs)中的路径。

## 参与开发

- [开发说明](docs/development.md)涵盖剧情数据准备、人名白名单、图片来源和纪年校对。
- [代码结构](docs/architecture.md)介绍页面组件、检索和数据构建流程。
- 提交改动前请阅读[贡献指南](CONTRIBUTING.md)。安全问题请按[安全说明](SECURITY.md)反馈。

## 许可

应用代码采用 [MIT 许可](LICENSE)。游戏内容、社区资料、字体和图标的来源及许可见[致谢与权利说明](THIRD_PARTY_NOTICES.md)。
