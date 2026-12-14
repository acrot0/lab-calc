<div align="center">
  <img src="public/icon-192.png" width="76" alt="Lab Calc Logo" />
  <h1>Lab Calc 5.0.0</h1>
  <p><b>会记账的离线实验室工作台</b> · 串口稳定读数 · 实称反推 · LabPack 离线协作 · Web、桌面和 Android</p>
  <p>
    <a href="https://acrot0.github.io/lab-calc/"><b>在线使用</b></a> ·
    <a href="#安装与多端交付"><b>下载</b></a> ·
    <a href="README.en.md"><b>English</b></a>
  </p>
  <p>
    <img src="https://img.shields.io/github/v/release/acrot0/lab-calc?style=flat-square&color=0f766e" alt="Release" />
    <img src="https://img.shields.io/github/actions/workflow/status/acrot0/lab-calc/ci.yml?style=flat-square" alt="CI" />
    <img src="https://img.shields.io/badge/tests-vitest%20%2B%20fast--check-0f766e?style=flat-square" alt="Tests" />
    <img src="https://img.shields.io/github/license/acrot0/lab-calc?style=flat-square" alt="MIT" />
    <img src="https://img.shields.io/badge/offline--first-PWA%20%7C%20Tauri%20%7C%20Android-334155?style=flat-square" alt="Platforms" />
  </p>
</div>

[5.0.0 发布说明](docs/releases/v5.0.0.md) · 在侧栏打开**化学演算本**，也可按 Ctrl+K 输入 `> chempad`。桌面按 Ctrl+\ 分屏，按 Ctrl+Shift+\ 打开计算器。暗房模式仅模拟红光显示，无法保证屏幕发光波长或材料安全。


<div align="center">
  <img src="docs/images/app-curve.webp" alt="Lab Calc 滴定曲线与自动台账界面" width="96%" />
</div>

<details>
<summary>展开更多界面截图：118 元素周期表与不确定度传播</summary>

![元素周期表标签页：118 个元素、详情面板与物理参数](docs/images/app-elements.webp)

![不确定度传播标签页：多源合成不确定度与有效数字](docs/images/app-uncertainty.webp)

</details>

## 从配方到实验记录

在称量或 pH 工作台打开串口仪器，可把稳定读数写入有焦点的测量格。试剂标签支持扫码和手工查询。首页、设置与配方库都可打开 LabPack 学科包，离线共享配方、工作流和孔板模板并预览冲突。

1. 打开在线版，进入缓冲液工作台的自定义配方库。可从模板起步，调整目标体积后带入库存母液，或直接输入实测浓度。
2. 保存配方与实验记录。可导出 A4 配液单和二维码瓶签，也可分享配方参数，让收件方在本地预览后载入。
3. 在换算工作台使用离心或当量浓度换算。在结果卡查看公式依据，在设置中运行本地科学自检并复制报告。

Web PWA、Tauri 桌面版和 Android 版共用一套科学核和本地账本。Web 版优先下载常用离线资源，按需工具和导出功能首次联网加载后可离线使用。实验数据可通过 `.labcalc` 文件备份迁移。桌面与 Android 安装包见 [GitHub Releases](https://github.com/acrot0/lab-calc/releases)。

## 计算、保存与导出

| 维度 | 普通网页计算器 | 重型 ELN | **Lab Calc** |
|---|---|---|---|
| **计算留存与追溯** | 算完即丢，无法回查 | 需建项目与填表，过重 | **每次计算自动记入本地台账，一键回放/缩放** |
| **不确定度来源** | 不算误差或需手填各分项 | 仅作文本附件 | **内置 ISO/ASTM/Eurachem 仪器公差自动推导 + 贡献条** |
| **科学求解精度** | 弱酸近似，无多平衡 | 依赖外部插件 | **电荷平衡滴定、pX 对数 Newton–Raphson、LM 米氏拟合** |
| **科研出图** | 仅网页截图 | 需导出后再用第三方重绘 | **Nature / ACS / GB/T 的七层 SVG 与 300 / 600 DPI PNG** |
| **离线与数据隐私** | 依赖联网与广告页面 | 依赖服务器与账号登录 | **零账号纯离线，数据仅存本机，PWA / 3.4 MiB 原生** |

## 核心创新

1. **计算即台账（ALCOA+ 离线防篡改审计封签）**：纯前端对齐 **ALCOA+** 原则——自动时间戳、不可变参数快照、`deletedAt` 墓碑回收站与撤销条、自由备注与 `#tag` 过滤、按倍数批量缩放配方；JSON 备份与可打印 GLP 审计报告现已内置 **RFC 8785 (JCS) 规范序列化 + FIPS 180-4 SHA-256 离线防篡改封签**（Web Crypto 与纯 JS 离线双轨校验），并支持派生双语摘要的 Excel / CSV / Markdown / PDF / JSON 导出。
2. **响应式实验流程串联（Protocol Chain DAG）与计算器双向数据桥**：新增 **流程串联（Workflow）** 标签页与 `CAPABILITY_REGISTRY`，支持将称量、稀释、缓冲、梯度、96 孔板、SDS-PAGE 制胶与 Gibson 组装串联为上游→下游自动传参 DAG，执行保持浓度/pH/稀释倍数不变的外延量整体缩放并合并生成 **Bench Mode** 台面执行清单；科学计算器抽屉同步升级双向数据桥（`field-bridge.mjs`），支持一键引用当前计算结果胶囊并在任意注册字段间精准回填。
3. **仪器驱动的不确定度预算与贡献条**：无需预知每一项 `±`，只需选定容量瓶等级（A/B）、移液管与天平参数，依据 **ISO 1042 / ISO 648 / ASTM E288 / ASTM E969 / Eurachem QUAM:2012 §8.1.4** 按保守矩形分布自动推导合成不确定度，并以堆叠贡献条标出主误差源。
4. **精确平衡求解、统计置信带、酶抑制 $K_i$ 优选与期刊 SVG 导出**：滴定采用全质子化态电荷平衡；溶解度与络合平衡采用 `pX = −log₁₀[X]` 对数空间 Newton–Raphson 联立求解；**4PL 剂量–反应曲线**依据 Bates & Watts (1988) 新增 **Delta-Method 逐点 95% 置信带阴影与非对称 $\mathrm{EC}_{50}/\mathrm{IC}_{50}$ 95% 置信区间**；**酶动力学**新增 **Copeland 四模型酶抑制全球拟合（竞争/非竞争/反竞争/混合型）、$\mathrm{AIC}_c$ 模型优选与 Cheng–Prusoff / Cer et al. (2009) $\mathrm{IC}_{50} \leftrightarrow K_i$ 换算**；同时内置 **USP <621> HPLC→UHPLC 方法转移**、**SantaLucia (1998) + Owczarzy (2004) 引物 $T_m$**、**Gibson / NEBuilder HiFi 多片段组装**、**ExPASy ProtParam + Pace 1995 $A_{280}$ 蛋白参数与 Kyte–Doolittle 疏水性剖面**、**Pfaffl (2001) / Livak qPCR 相对定量** 与 **有机合成当量表**。科学图表配备悬停十字准星与 `DiagramToolbar`，一键导出 **Nature (89/183 mm)**、**ACS (84/178 mm)**、**RSC (83 mm)**、**Cell (85 mm)** 独立矢量 SVG。
5. **`⌘K` 即时快算、96 孔板与制胶台面、可定制枪架与防错读排版**：`⌘K / Ctrl+K` 全局中枢可直接求值 `NaCl 0.15M 500mL`、`MW H2SO4`、`250 uL to mL` 并支持流程串联 / 抑制 $K_i$ / 4PL / Gibson / SDS-PAGE 等全子模式别名直达；12 个核心配液与换算标签页接入防抖实时推演；梯度稀释内置 **96 孔板稀释设计器**；称量配制支持 **无水盐 ↔ 水合物双向换算**；实验台计算内置 **Laemmli SDS-PAGE 制胶配方**及与 PCR Master Mix 共用的全屏防休眠 **Bench Mode**；内置 ISO 8655-2 可定制移液器枪架（`P2`–`P5000`）；主读数采用 Geist Tabular 数字与反错读遮罩揭示，无下界物理量强制 `fmtSci` 科学记数防止微小量显示为 `0`。
6. **118 元素周期表、零账户四端离线工作台与模块化按需拆包**：支持 **0–6000 K** 物态温度滑块、4 元素雷达对比与内联 SMILES 2D 结构；内置 **12 套主题**、中英双语异步按需加载、弹层组件懒加载与模块化拆分（`BioTab` 子模块）、2×2 实验台驾驶舱、试剂柜效期提醒、**70×38 mm 热敏矢量瓶签** 与基于性质的科学不变量测试守护。

## 26 个功能模块

<details>
<summary>展开查看全部 26 个模块（按 5 大实验分组排列）</summary>

| 标签页 | 算什么 | 分组 |
|---|---|---|
| **化学演算本** | 带单位表达式、变量联算、配方笔记和导出 | 工作台 |
| **称量配制** | 按目标浓度与体积计算固体称量质量、水合物↔无水盐换算、实时计算与仪器不确定度 | 配制 |
| **稀释** | 由母液配制目标浓度，计算取液量、补加溶剂体积与稀释倍数 | 配制 |
| **缓冲液** | Henderson–Hasselbalch 酸碱配比、van 't Hoff 温度与活度校正 | 配制 |
| **梯度稀释** | 逐级等比/倍比稀释系列与 96 孔板稀释设计器（含富余量预算与 CSV 导出） | 配制 |
| **百分比配制** | w/v、w/w、v/v 百分比与摩尔浓度互转，超溶解度预警 | 配制 |
| **浓试剂** | 从市售浓试剂（如 37% HCl）换算摩尔/当量/质量摩尔浓度与离子强度 | 配制 |
| **pH 计算** | 弱酸/弱碱 pH，理想值与 Davies 活度校正值并排对照及形态分布图 | 平衡与分析 |
| **滴定曲线** | 强酸/弱酸/多元酸电荷平衡滴定曲线、全部等当点与实测导数/Gran 法 | 平衡与分析 |
| **分光光度** | Beer–Lambert 正反算、线性标准曲线回归与 ELISA / 4PL 剂量–反应曲线拟合（`EC50/IC50`） | 平衡与分析 |
| **分析化学** | 8 项子计算：EDTA 络合滴定、氧化还原、重量分析、回收率、LOD/LOQ、色谱、溶解度络合、USP <621> HPLC 方法转移 | 平衡与分析 |
| **不确定度** | 摩尔质量不确定度、通用误差传播与称量配液总不确定度 | 平衡与分析 |
| **实验数据** | 重复测量描述统计、置信区间、Grubbs/Dixon 离群检验、t 检验与 F 检验 | 平衡与分析 |
| **反应计量** | 精确有理数零空间配平、限量试剂、产率曲线、经验式推导与有机合成当量放大表 | 物化与图表 |
| **电化学** | Nernst 方程、电池电动势、平衡常数与工作点窗口直线图 | 物化与图表 |
| **依数性** | 沸点升高、凝固点降低、渗透压（含 van 't Hoff 因子 i）与摩尔质量反推 | 物化与图表 |
| **物理化学** | 5 项子计算：反应动力学、Arrhenius 活化能、电导率、热力学与二元相图 | 物化与图表 |
| **元素周期表** | 118 元素数据、0–6000 K 物态滑块、雷达对比、对数热图与 SMILES 2D 结构 | 物化与图表 |
| **单位换算** | 质量、体积、浓度与温度单位换算，显式拒绝跨维度无效换算 | 物化与图表 |
| **生物** | 14 项子计算：核酸定量、260/280 纯度、Oligo、双引物 Tm、Gibson/NEBuilder 组装、蛋白参数/A280、qPCR 相对定量、细胞接种、倍增时间、RPM↔RCF、连接摩尔比、细胞计数与酶动力学 | 生物与药学 |
| **酶动力学** | Michaelis–Menten 拟合（kcat/Km）、Copeland 四模型酶抑制全球拟合（Ki/AICc）、Cheng–Prusoff 换算与批量初速度 | 生物与药学 |
| **总览** | 2×2 实验台驾驶舱：最近续算、临期试剂预警、环形计时器与台账统计 | 台面工具 |
| **流程串联** | 多步骤实验流程 DAG 引擎：称量/稀释/缓冲/梯度/96孔板/制胶/Gibson 跨步参数传递、整体缩放与 Bench Mode 合并 | 台面工具 |
| **实验台计算** | 摩尔↔质量↔体积、菌落计数 CFU/mL、核酸拷贝数、Master Mix 与 SDS-PAGE 制胶（均支持 Bench Mode） | 台面工具 |
| **试剂柜** | 瓶级台账（批号/位置/开瓶日/效期），临期与过期状态自动置顶标红 | 台面工具 |
| **计时器** | 多路平行倒计时（支持 `90s` / `2h`）、Web Audio 合成响铃与标题栏提醒 | 台面工具 |

</details>

历史记录可导出为 **Excel (.xlsx)**（手写零依赖生成器）、**CSV**（含 BOM 防中文乱码）、**Markdown**、**PDF 报告**（矢量文字可搜索）或 **JSON 备份**（可再导入）。

## 科学可信度与模型边界

| 类别 | 已建模校核 | 未建模边界（适用说明） |
|---|---|---|
| **溶液热力学** | Davies 活度方程（$I \le 0.5\text{ mol/L}$，超域界面警示）；11 种缓冲液 van 't Hoff $\Delta H$ 温度校正（$0\text{–}50\ ^\circ\text{C}$）；电中性反推离子强度 | 敞口碱液 $\mathrm{CO_2}$ 吸收漂移；乙醇/水等混合溶剂偏摩尔体积收缩；高盐海水等 $I > 0.5\text{ mol/L}$ 强非理想体系 |
| **平衡与拟合** | 滴定全质子化态电荷平衡；$pX$ 对数空间 Newton–Raphson 多平衡溶解度/络合求解；Levenberg–Marquardt 非线性拟合 | 溶解度专页不含活度模型（须输入热力学常数）及金属水解/混合配体；反应配平不判别动力学可行性 |
| **不确定度** | ISO 1042/648、ASTM E288/E969、Eurachem QUAM:2012 §8.1.4 矩形分布折算 | 称量/稀释等配制质量计算仍按理想溶液处理（活度不改变应称取溶质质量） |

**实测校核判据**：① **Tris（4 °C）** 理想模型给 `7.37`，温盐联合校正为 `8.08`；② **AgCl 溶解度**在纯水 `1.33×10⁻⁵ mol/L` vs `1 mol/L` 氨水 `0.055 mol/L`（同 $K_{\text{sp}}$ 相差 **4000 倍**）；③ **乙酸滴定**半等当点精确落在 $\mathrm{pH} = 4.76 = \mathrm{p}K_a$。完整公式推导与工程决策见 [科学模型与适用边界](docs/MODELS.md)、[工程与交互设计取舍](docs/DESIGN-NOTES.md) 与 [研究与学习价值](docs/research-value.zh.md)。

> [!NOTE]
> 本工具面向教学演示、实验预习与日常台面计算；用于实际精密配制或关键实验前，请对照教材、药典或试剂说明书进行独立复核。

## 安装与多端交付

同一套代码构建四端产物，均完全离线、零数据上传（体积为每次构建实测 MiB 值）：

| 形式 | 体积 | 获取方式 | 适用场景 |
|---|---|---|---|
| **网页 / PWA** | 0（浏览器缓存） | 打开 <https://acrot0.github.io/lab-calc/>，在浏览器菜单选择「安装应用」 | 最轻量，手机、平板、电脑均可离线运行 |
| **Android APK** | 3.6 MiB | 从 [Releases](https://github.com/acrot0/lab-calc/releases/latest) 下载 `lab-calc-<版本>.apk` | 离线分发或无 PWA 安装菜单的 Android 设备 |
| **Windows 安装包（Tauri）** | ~3.4 MiB | 下载 `Lab.Calc_<版本>_x64-setup.exe` | **推荐**，复用系统 WebView2，极小体积与低内存 |

**Android 正式签名指纹**（`CN=acrot0`，RSA 4096，有效期至 2056 年，可用 `apksigner verify --print-certs` 核验）：

```text
SHA-256  62:10:CE:17:86:74:A0:85:1D:77:5D:EB:42:88:1A:37:BE:20:78:B9:37:60:C2:5E:BF:9B:5E:F5:92:7C:CD:08
SHA-1    B8:2E:6B:A6:7F:FB:8D:34:31:37:FE:50:C3:AD:26:F3:69:C0:DB:D1
```

## 开发与状态

```bash
npm install
npm run dev      # 启动开发服务器
npm run build    # 构建纯静态产物到 dist/
npm test         # 运行 Vitest 单元测试与 fast-check 性质测试
npm run verify   # TypeScript 严检 + 单遍 AST 架构/许可/设计门禁 + 发版预检
```

| 指标 | 状态 |
|---|---|
| **代码与测试** | 纯 TypeScript 严格核心（`src/core/`）零 DOM/i18n/存储副作用 · Vitest + `fast-check` 性质测试 |
| **多端与导出** | Web (PWA) · Windows (Tauri v2) · Android (ESM) · 流式 Excel / 防注入 CSV / Markdown / PDF / ECDSA 审计 JSON / 期刊 SVG |
| **字体与图标** | [Geist](https://vercel.com/font) & [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (OFL-1.1) · [Phosphor Icons](https://phosphoricons.com) (MIT) |

## 路线图与许可

后续规划（试剂柜「瓶→算→记」闭环、移液器可执行取整与计算链依赖溯源）详见 [ROADMAP.md](docs/ROADMAP.md)。本项目基于 [MIT License](LICENSE) 开源。
