# 工亡赔偿两臂对比 · 开放数据样例（gallery）

经公臂 998 件 + 不经公臂 9 件（明细行口径）= 1007 件工亡赔偿案的两臂对比地图。
进仓的只有 GeoJSON 切片与 `.geolibre.json` 项目资产；逐件原始语料不进仓。

## 文件

| 文件 | 内容 |
| --- | --- |
| `gongwang-liability-discount.geolibre.json` | 项目文件（题眼图层 + 隐藏图表数据层 + 数据质量注记针 + 2 个 Dashboard 条形图 widget）。在 GeoLibre web/桌面端直接打开即可。 |
| `gongwang-liability-discount.png` | gallery 截图，`scripts/take-demo-screenshot.mjs` 本地生成（playwright + 构建产物预览服务），供 demo-gallery.json 本地通道条目引用。 |
| `figures.json` + `figures/` | 版式规格出图：三张报告插图（A4 竖/横，1600px 宽 2x 高 DPI）——省级折价率全图、金额带双峰 Dashboard 图、武邑注记针特写；`node scripts/take-demo-screenshot.mjs --only=figures` 可重生。 |
| `china-province-discount.geojson` | 省级切片：30 省（+海南 0 件 + 南海诸岛底图参考）× 件数 / 折价率中位数均值 / 三档折价率件数 / 四档金额带件数 / 程序五类 / 不经公臂件数 / 年度范围。单位一律元。 |
| `discount-bimodal-bands.geojson` | 折价率 7 档区间 + 金额带 4 档的件数与折价率中位数（经公臂 998 件），供 Dashboard 直方图/条形图；点坐标只是占位，图层默认隐藏。 |

## 口径与来源

- 折价率 = 实赔金额元 ÷ 法定基线元。法定基线由 OpenLawData 参数表 v1.1.0（2001 收入已合入，2013–2025 案年与 v1.0.0 同值）确定性重算。
- 不经公臂 9 件（明细行）= batch-2 调解 6 件 + batch-5 试填 1 件 + 私了协议撤销之诉 2 件
  （gw-js-2016-wangdalu 再审、gw-sd-zb-2024-gaoqing-songyang 二审）。
  另有武邑种子 1 件（gw-hb-wuyi-2025-0530）协议层全 unknown，未入明细行。
- 经公臂省 unknown 5 件（安县 1、杞县 1、蓟县 1、察哈尔右翼前旗 2，均二审）省域不明：
  不上色、不计入任何省，注记在「数据质量注记」图层 popup。
- 省界几何：DataV.Aliyun GeoAtlas `areas_v3/bound/100000_full.json`（2026-12-29 抓取，
  坐标舍入 5 位小数）；剔除台、港、澳，保留南海诸岛（九段线）作底图参考。
-  choropleth 分档：`@geolibre/core` 的 `createGraduatedClassBreaks(30 省折价率中位数, 7,
  "natural-breaks")`，色带 `rdylbu`（低折价率=红，高=蓝），无数据=灰 `#e5e7eb`。
- 省级聚合逐件复算核对（件数 / 折价率中位数均值 / 三档 / 四档 / 程序五类全部一致，0 差异）。
- 分析文档：`~/Documents/Tolaria/jiulu-knowledge/Research/工亡经公不经公对比分析-2026-12-29.md`
  与 `工亡两臂-GeoLibre读图说明-2026-12-29.md`（不进仓）。