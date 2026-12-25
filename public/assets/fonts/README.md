# 站点字体

## 界面控件与辅助信息

导航、按钮、表单和辅助信息使用 Adobe 的思源黑体（Source Han Sans CN）2.005。本站从简体中文可变字体中提取与下方 Noto 宋体相同的 8,042 个码点，保留 250–900 的字重范围，转换为 WOFF2。原字体保留名称为「Source」，本站将子集命名为 Terra Sans CN。[Adobe 原始字体](https://github.com/adobe-fonts/source-han-sans/blob/release/Variable/TTF/Subset/SourceHanSansCN-VF.ttf) · [SIL Open Font License 1.1](OFL-SourceHanSans.txt)

## 界面标题与默认正文

Noto Serif SC（Noto 宋体）2.003 是简体中文可变字体。站名使用 800 字重，首页栏目和工具栏分组标题使用 700 字重，目录篇名使用 600 字重。阅读区的篇章标题和发言人使用 Black（900），默认正文使用 Medium（500）。各字重共用一个本地 WOFF2 文件。发言人和正文中可点击的角色名始终使用 Noto 宋体。[Google Fonts 原始字体](https://github.com/google/fonts/blob/main/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf) · [SIL Open Font License 1.1](OFL-NotoSerifSC.txt)

网页子集保留原字体覆盖的 GB2312 字符、U+0000–024F、U+2000–206F、U+3000–30FF 和 U+FF00–FFEF 中的字符，并补入界面、目录、剧情搜索索引与干员资料中的用字。共 8,042 个码点，字重范围为 200–900，缺字由系统字体补齐。

## 首页字标与章节编号

Cinzel 2.000 由 Natanael Gama 设计。站点从可变字体中提取 Bold（700）字重，保留全部 367 个码点。[Google Fonts 原始字体](https://github.com/google/fonts/blob/main/ofl/cinzel/Cinzel%5Bwght%5D.ttf) · [SIL Open Font License 1.1](OFL-Cinzel.txt)

## 可选阅读字体

| 字体 | 来源与处理 | 许可 |
| --- | --- | --- |
| 得意黑 | [atelierAnchor 的 Smiley Sans v2.0.1](https://github.com/atelier-anchor/smiley-sans/releases/tag/v2.0.1)。将发行包中的 `SmileySans-Oblique.ttf.woff2` 保存为 `SmileySans-Oblique.woff2`，内容未修改。 | [SIL OFL 1.1](OFL-SmileySans.txt) |
| 汇文明朝 | 特里王制作，bosswnx [修正标点](https://github.com/bosswnx/huiwenmincho-improved)。保留原字库与站点 Noto 宋体共有的字符，制成含 7,714 个码点的 WOFF2 子集。 | [CC0 1.0](CC0-HuiwenMincho.txt) |
| 香萃打字机体 | [香萃（Miiiller）](https://github.com/Miiiller/Xiangcui-Dazijiti)基于思源宋体制作的 W40 字重。转换为 WOFF2，保留原字体的 7,297 个码点。 | [SIL OFL 1.1](OFL-XiangcuiDazijiti.txt) |

这三款字体随站点按需加载，缺字由 Noto 宋体补齐。「清晰黑体」使用设备上的字体。[source.json](source.json) 记录所有随站点分发的字体版本、来源、许可文件及 SHA-256。
