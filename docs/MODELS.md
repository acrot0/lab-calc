# 科学模型与适用边界 · Scientific Models & Boundaries

本文档汇总 Lab Calc 计算内核所采用的物理化学与分析化学模型、热力学与仪器公差基准、实测校核判据以及未建模边界。

> [!NOTE]
> 本工具面向教学演示、实验预习与日常科研辅助计算；实际配置或关键实验前，请结合教材、药典或试剂说明书进行独立复核。

---

## 1. 活度、离子强度与温度校正（`src/calc/activity.mjs`）

在缓冲液、pH 计算与浓试剂模块中，系统同时提供理想溶液解与真实溶液校正解：

| 校正项 | 模型与方法 | 适用范围与处理方式 |
|---|---|---|
| **活度系数** | Davies 方程 $\log_{10}\gamma = -A z^2 \left(\dfrac{\sqrt{I}}{1+\sqrt{I}} - 0.3 I\right)$ | $I \le 0.5\text{ mol/L}$；超出该阈值时界面显式标注超出方程适用域 |
| **温度对 $\mathrm{p}K_a$ 的影响** | van 't Hoff 积分式（11 个常见缓冲体系内置标准电离焓 $\Delta H$） | $0\text{–}50\ ^\circ\text{C}$ |
| **离子强度** | 由溶液电中性条件反推抗衡离子浓度（$I = \frac{1}{2}\sum c_i z_i^2$），不采用硬编码 1:1 近似 | 与上述缓冲体系一致 |

### 1.1 缓冲配比与中性酸抵消行为

配比与 pH 的换算不再直接套用纯理想 Henderson–Hasselbalch 方程：先由酸/碱配比与守恒关系解出氢离子浓度，再代入活度系数修正。

对于中性酸（如乙酸，$z_{\text{HA}} = 0,\ z_{\text{A}^-} = -1$），$\gamma_{\text{H}^+}$ 与 $\gamma_{\text{A}^-}$ 在同价态下相等而相互抵消：当离子强度 $I$ 从 $0$ 增至 $0.1\text{ mol/L}$ 时，乙酸体系的 pH 偏移仅为 **0.0008**。只有带电酸型（$z \ne 0$）才会产生显著的活度迁移。

pH 计算页需要输入酸型电荷 $z$ 与背景离子强度 $I$（默认均为 $0$，此时校正归零并返回理想溶液解），并排显示理想值与活度校正值。

### 1.2 实测校核基准

**$I = 0.1\text{ mol/L}$ 下的电荷型对比：**

| 酸体系 | 酸型电荷 $z$ | 理想 pH | 活度校正后 pH |
|---|---|---|---|
| 磷酸 $\mathrm{p}K_{a2}$ | −1 | 4.100 | 3.993 |
| 铵离子（$\mathrm{NH_4^+}$） | +1 | 5.125 | 5.232 |
| 乙酸 | 0 | 2.880 | 2.884 |

*(注：Davies 校正量在 $I \approx 0.5\text{ mol/L}$ 处达到峰值后回落，超过该点界面标注不可信。)*

**低温与高盐缓冲校核：**

- **Tris 缓冲液（4 °C）**：理想算法给出 **7.37**，经温度与活度联合校正后为 **8.08**（$\mathrm{p}K_a$ 由 $25\ ^\circ\text{C}$ 的 **8.06** 升至 **8.69**，活度项再推动 **0.08**）。
- **磷酸缓冲液（$I = 0.2\text{ mol/L}$）**：pH 偏移为 **−0.38**。

---

## 2. 精确电荷平衡滴定求解（`src/calc/curve.mjs`）

滴定曲线不采用弱酸近似式 $[\mathrm{H}^+] \approx \sqrt{K_a C}$（该式假设酸几乎不解离，在等当点附近彻底失效）。系统在每一个滴定体积 $V$ 下直接数值求解电荷平衡方程：

$$[\mathrm{Na}^+] + [\mathrm{H}^+] = [\mathrm{OH}^-] + C_{\text{acid}} \cdot \bar{z}([\mathrm{H}^+])$$

其中 $\bar{z}([\mathrm{H}^+])$ 为酸在当前氢离子浓度下的平均负电荷，由全部质子化态分布函数精确算出；单元酸情形自动退化为 $[\mathrm{A}^-] = \dfrac{C K_a}{K_a + [\mathrm{H}^+]}$。

**实测判据：**

- **0.1 mol/L 乙酸（25 mL）用 0.1 mol/L NaOH 滴定**：半等当点 $\mathrm{pH} = 4.76 = \mathrm{p}K_a$，等当点在 25 mL 处陡升（$\mathrm{pH} = 8.73$）。
- **强酸滴定（HCl）**：等当点 $\mathrm{pH} = 7.00$。
- **三元酸滴定（磷酸）**：三个等当点准确落在 **25 / 50 / 75 mL**，三个半等当点分别落在 $\mathrm{p}K_{a1},\ \mathrm{p}K_{a2},\ \mathrm{p}K_{a3}$。

此外，缓冲液模块在配比极端（如 **1000:1**）时仍可算出数学上的 pH 值，但同时给出缓冲能力不足的提示。

---

## 3. 溶解度与多平衡联立求解（`src/calc/equilibrium.mjs`）

单一溶度积 $K_{\text{sp}}$ 无法直接给出复杂配位或酸碱耦合体系的真实溶解度：

- **AgCl 配位耦合**：AgCl 在纯水中溶解度为 **$1.33 \times 10^{-5}\text{ mol/L}$**，而在 $1\text{ mol/L}$ 氨水中溶解度升至 **$0.055\text{ mol/L}$**——同一个 $K_{\text{sp}}$ 相差 **4000 倍**，原因是二氨合银配离子将自由 $[\mathrm{Ag}^+]$ 压低至 **$5.4 \times 10^{-9}\text{ mol/L}$**。
- **$\mathrm{CaCO_3}$ 酸碱耦合**：$\mathrm{CO_3^{2-}}$ 本身是碱，pH 7 时溶液中碳酸主要以 $\mathrm{HCO_3^-}$ 形式存在（不直接出现在 $K_{\text{sp}}$ 表达式中），导致实际溶解度为 $\sqrt{K_{\text{sp}}}$ 的 **51 倍**。

### 3.1 `pX` 对数空间 Newton–Raphson 求解器

由于各物种形态分布可跨越 **7 个数量级**，若直接以浓度为未知量迭代，Jacobian 矩阵列尺度也会相差 7 个数量级，导致线性求解将微量物种丢入浮点舍入噪声。本求解器改以对数活度/浓度变量：

$$\mathrm{p}X = -\log_{10}[X]$$

联立求解每个物种的质量作用式、每个组分的质量守恒式以及每个固相的溶度积约束。

### 3.2 内置体系与已知局限

- **四个内置体系**：AgCl/水、AgCl/氨水、$\mathrm{CaCO_3}$/水、$\mathrm{Cu^{2+}}$–$\mathrm{NH_3}$ 逐级络合，均采用 **$25\ ^\circ\text{C}$、$I \to 0$** 的热力学常数并注明出处。
- **模型边界**：本页不包含活度校正（输入常数必须为热力学常数，喂入条件常数会造成离子强度双重计算）；金属水解、混合配体及列表外离子对未计入模型。上述省略项均使模型系统性地**高估**溶解度（即预测值高于实际溶解量）。

---

## 4. 仪器先验驱动的不确定度预算（`src/calc/instruments.mjs`, `src/calc/uncertainty.mjs`）

区别于要求用户手工填写每一项 $\pm u_i$ 的通用误差传播工具，Lab Calc 根据实验操作参数（浓度、体积、容量瓶/移液管等级）自动从内置标准公差表推导出合成不确定度与各分量方差贡献分解：

| 不确定度来源 | 依据标准与处理 |
|---|---|
| **A 级容量瓶公差** | **ISO 1042 / ASTM E288** |
| **A 级单标线移液管公差** | **ISO 648 / ASTM E969** |
| **分析天平称量项** | **Eurachem QUAM:2012 §8.1.4**（计入去皮与毛重两次称量线性项） |
| **原子量不确定度** | **IUPAC 2021** 简明标准原子量区间 |
| **公差到标准不确定度折算** | 按**矩形分布**折算（$u = a / \sqrt{3}$，依据 **ASTM E288 §1.1.3**，较正态假设更保守） |

目前七个计算模块均输出带 $\pm$ 合成不确定度及分量贡献分解：称量配制、稀释、百分比配制、浓试剂、分光光度、滴定曲线、生物计算。

---

## 5. 电化学坐标窗口约定（`src/calc/electro.mjs`）

Nernst 直线图横轴仅取当前工作点两侧各一个数量级（$\lg Q \pm 1$），而非强行拉长到 $E = 0$。以丹尼尔电池（$E^\circ = 1.1\text{ V},\ n = 2$）为例，平衡常数满足 $\lg K = n E^\circ / 0.05916 \approx 37$；若强行绘制至平衡交点，曲线将被压缩成一条窄缝且超过 95% 的画布为空白。因此仅当平衡点落在工作点 $\pm 1$ 数量级窗口内时才在图上标出交点，否则仅在图注提示当前电池距离平衡的数量级距离。

---

## 6. USP <621> / Ph. Eur. 2.2.46 色谱方法转移（`src/calc/instrumental.mjs`）

`hplcMethodTransfer` 按药典几何等效准则完成传统 HPLC 到亚二微米 UHPLC 色谱柱的尺度换算，并输出原方法与缩放后梯度对比曲线：

- **柱长与粒径比校核（USP <621>）**：在等度或梯度转移中校验柱效几何比 $L / d_p$ 的相对变化，必须落在 **$-25\%$ 至 $+50\%$** 允许区间内：
  $$\Delta(L/d_p) = \frac{L_2 / d_{p2} - L_1 / d_{p1}}{L_1 / d_{p1}} \times 100\% \in [-25\%,\ +50\%]$$
- **线速度等效流速与进样体积缩放**：
  $$F_2 = F_1 \left(\frac{d_{c2}}{d_{c1}}\right)^2 \frac{d_{p1}}{d_{p2}},\qquad V_{\text{inj},2} = V_{\text{inj},1} \frac{L_2}{L_1} \left(\frac{d_{c2}}{d_{c1}}\right)^2$$
  等度模式下同步给出 $0.5\,F_2\text{–}1.5\,F_2$ 的允许流速微调范围；用户亦可覆盖自定义目标流速 $F_{2,\text{active}}$。
- **柱死体积、梯度时间缩放与滞留体积补偿**：设柱床总孔隙率 $\varepsilon$（默认 $0.68$，$d_c, L$ 换算为 $\text{cm}$），柱死体积与梯度时间缩放倍数为：
  $$V_m = \frac{\pi}{4} d_c^2 L \varepsilon,\qquad t_{\text{scale}} = \frac{L_2}{L_1}\left(\frac{d_{c2}}{d_{c1}}\right)^2 \frac{F_1}{F_{2,\text{active}}}$$
  当输入原系统与目标系统滞留体积 $V_{D,1}, V_{D,2}$ 时，由相对死体积比 $r_i = V_{D,i}/V_{m,i}$ 计算梯度前等度保持补偿时间 $\Delta t_{\text{hold}} = \dfrac{(r_1 - r_2)V_{m,2}}{F_{2,\text{active}}}$；若 $\Delta t_{\text{hold}} < 0$，提示目标仪器相对死体积偏大且无法仅通过前延保持消除。
- **Kozeny–Carman 反压比**：在流动相黏度与柱温恒定假设下估算反压变化：
  $$\frac{P_2}{P_1} = \frac{L_2}{L_1}\left(\frac{d_{p1}}{d_{p2}}\right)^2 \frac{F_{2,\text{active}}}{F_1}\left(\frac{d_{c1}}{d_{c2}}\right)^2$$
  当 $P_2/P_1 > 3$ 时触发高压警示。

**参考文献与边界**：*USP–NF* General Chapter ⟨621⟩ Chromatography；*Ph. Eur.* 2.2.46；Guillarme et al. (2008), *Eur. J. Pharm. Biopharm.* 68:430–440。模型假设固定相键合化学、柱温与流动相黏度保持一致，未计入颗粒压缩或梯度混合延迟引起的峰展宽差异。

---

## 7. DNA 寡核苷酸与双引物最近邻 $T_m$ 热力学（`src/calc/bio.mjs`）

`oligoTm` 与 `primerPairTm` 采用双态（two-state）最近邻热力学模型计算单链 DNA 引物熔解温度及 PCR 退火温度起点：

- **SantaLucia (1998) 统一最近邻参数求和**：沿 $5'\to 3'$ 累加全部二核苷酸步长的标准焓变与熵变，并计入首尾末端起始修正与自互补对称熵惩罚（$\Delta S^\circ_{\text{sym}} = -1.4\text{ cal/(mol}\cdot\text{K)}$）：
  $$\Delta H^\circ = \sum_{k=1}^{N-1} \Delta H^\circ_{\text{NN}}(b_k b_{k+1}) + \Delta H^\circ_{\text{init},5'} + \Delta H^\circ_{\text{init},3'},\qquad \Delta S^\circ = \sum_{k=1}^{N-1} \Delta S^\circ_{\text{NN}}(b_k b_{k+1}) + \Delta S^\circ_{\text{init},5'} + \Delta S^\circ_{\text{init},3'} + \Delta S^\circ_{\text{sym}}$$
  其中 G/C 末端起始项为 $(+0.1\text{ kcal/mol},\ -2.8\text{ cal/(mol}\cdot\text{K)})$，A/T 末端起始项为 $(+2.3\text{ kcal/mol},\ +4.1\text{ cal/(mol}\cdot\text{K)})$。在 $1\text{ mol/L Na}^+$ 基准条件下（$R = 1.987\text{ cal/(mol}\cdot\text{K)}$，非自互补取 $C_{\text{eff}} = C_T/4$，自互补取 $C_T$）：
  $$T_m(1\text{ M}) = \frac{1000\,\Delta H^\circ}{\Delta S^\circ + R \ln C_{\text{eff}}}$$
- **Owczarzy et al. (2004) Eq. (22) 单价阳离子盐度校正**：以 GC 摩尔分数 $f_{\text{GC}}$ 与 $\mathrm{Na^+}$ 摩尔浓度 $[\mathrm{Na}^+]$（由输入的 $\text{mmol/L}$ 换算）修正熔解温度：
  $$\frac{1}{T_m([\mathrm{Na}^+])} = \frac{1}{T_m(1\text{ M})} + (4.29\,f_{\text{GC}} - 3.95)\times 10^{-5}\ln[\mathrm{Na}^+] + 9.40\times 10^{-6}(\ln[\mathrm{Na}^+])^2$$
- **派生热力学量与退火温度建议**：按 $\Delta G^\circ_{37} = \Delta H^\circ - 310.15\times 10^{-3}\Delta S^\circ$ 给出 $37\ ^\circ\text{C}$ 杂交自由能，并并列输出 Wallace 经验公式与无修饰 $5'\text{-OH}$ 单链 DNA 摩尔质量、$\varepsilon_{260}$；双引物配对时给出 Taq 酶推荐退火温度 $T_a = \min(T_{m,\text{F}}, T_{m,\text{R}}) - 3\ ^\circ\text{C}$ 与高保真聚合酶起点 $T_a = \min(T_{m,\text{F}}, T_{m,\text{R}}) + 1\ ^\circ\text{C}$，当 $|\Delta T_m| > 5\ ^\circ\text{C}$ 时高亮失配提示。

**参考文献与边界**：SantaLucia J. Jr. (1998), *Proc. Natl. Acad. Sci. USA* 95(4):1460–1465；Owczarzy R. et al. (2004), *Biochemistry* 43(12):3537–3554。本模型仅对单价阳离子 $[\mathrm{Na}^+]$ 校正，未计入 $\mathrm{Mg^{2+}}$、dNTP、DMSO/甜菜碱等助溶剂以及发夹、引物二聚体或错配碱基影响。

---

## 8. 有机合成化学计量、当量表与原子经济性（`src/calc/reaction.mjs`）

`stoichiometryTable` 面向合成投料、纯度折算与放大计算，将限量反应物与各辅助试剂的物理形态统一到同一毫摩尔基准：

- **限量反应物换算与一键放大**：设放大倍数为 $s$、质量分数纯度为 $p \in (0, 100]\%$，若按毛重 $m_{\text{gross},0}$ 投料，则 $m_{\text{pure}} = s\,m_{\text{gross},0}(p/100)$、$n_{\text{lim}} = 1000\,m_{\text{pure}}/M_{\text{lim}}$（$\text{mmol}$）；若按物质的量 $n_0$ 指定，则 $n_{\text{lim}} = s\,n_0$、$m_{\text{gross}} = n_{\text{lim}} M_{\text{lim}} / (1000\cdot p/100)$。
- **多形态当量试剂换算**：任一试剂按当量比 $\text{eq}_i$ 计算 $n_i = n_{\text{lim}}\cdot\text{eq}_i$：固体直接给出纯度折算毛重 $m_{\text{gross},i}$；纯液体再按密度换算体积 $V_i = m_{\text{gross},i}/\rho_i$；溶液态试剂按已知摩尔浓度换算体积 $V_i = n_i / C_i$；当 $0 < V_i \le 5000\ \mu\text{L}$ 时，自动调用 ISO 8655-2:2022 可定制移液器枪架规划分度读数。
- **理论产量、分离收率与原子经济性（Trost 1991）**：
  $$m_{\text{theo}} = \frac{n_{\text{lim}}\cdot\text{eq}_{\text{prod}}\cdot M_{\text{prod}}}{1000},\qquad \text{Yield (\%)} = \frac{m_{\text{actual}}}{m_{\text{theo}}}\times 100\%,\qquad \text{AE (\%)} = \frac{M_{\text{prod}}\cdot\text{eq}_{\text{prod}}}{M_{\text{lim}} + \sum_{\text{eq}_i \ge 0.5} M_i\cdot\text{eq}_i}\times 100\%$$
  原子经济性仅计入化学计量反应物（默认忽略 $\text{eq}_i < 0.5$ 的催化组分及溶剂）。

**参考文献与边界**：Trost B. M. (1991), *Science* 254(5037):1471–1477；ISO 8655-2:2022。模型仅作质量守恒与计量放大折算，不校核反应平衡转化率、副反应选择性或放热安全边界。

---

## 9. 蛋白质理化参数、Pace 1995 $A_{280}$ 定量与 Kyte–Doolittle 疏水性曲线（`src/calc/bio.mjs`）

`proteinParams` 解析 FASTA 或单字母标准 20 种氨基酸序列，输出结构参数、紫外消光系数及疏水性剖面：

- **平均分子量（ExPASy ProtParam / IUPAC）**：累加各无水氨基酸残基平均质量并补加末端水分子质量（$M_{\mathrm{H_2O}} = 18.01528\text{ Da}$）：
  $$M_w = \sum_{i=1}^{N} M_{\text{res}}(a_i) + M_{\mathrm{H_2O}}$$
- **280 nm 摩尔消光系数与 $A_{280}$ 定量（Pace et al. 1995）**：分别给出还原态（自由半胱氨酸）与氧化态（每对半胱氨酸形成二硫键计 $+125\ \text{M}^{-1}\text{cm}^{-1}$）消光系数：
  $$\varepsilon_{\text{red}} = 5500\,n_{\text{W}} + 1490\,n_{\text{Y}},\qquad \varepsilon_{\text{ox}} = \varepsilon_{\text{red}} + 125\left\lfloor\frac{n_{\text{C}}}{2}\right\rfloor$$
  并按 $\text{Abs } 0.1\% = \varepsilon / M_w$ 给出 $1\text{ g/L}$ 吸光度；当输入实测 $A_{280}$、光程 $l$（$\text{cm}$）与稀释倍数 $D$ 时，依据 Beer–Lambert 定律折算浓度 $c = \dfrac{A_{280}\cdot D}{\varepsilon_{\text{active}}\cdot l}$。
- **理论等电点 $\mathrm{pI}$ 与净电荷（Bjellqvist et al. 1993, 1994）**：采用端基残基特异性 $\mathrm{p}K_a$（N 端：A 7.59、M 7.00、S 6.93、T 6.82、V 7.44、P 8.36、E 7.70，其余 7.50；C 端：D 4.55、E 4.75，其余 3.55）与可电离侧链 $\mathrm{p}K_a$（H 5.98、K 10.80、R 12.00、D 4.05、E 4.45、C 9.00、Y 10.00），在 $[0, 14]$ 区间二分法求解净电荷为零的 $\mathrm{pI}$（精度 $<10^{-5}$），并输出 pH 7.4 净电荷。
- **GRAVY 与 Kyte–Doolittle 疏水性剖面（Kyte & Doolittle 1982）**：GRAVY 为全序列疏水指数平均值；滑动窗口剖面默认取 $w = 9$ 残基居中均值（序列短于 9 残基时自动取不超过长度的最大奇数窗口）。

**参考文献与边界**：Pace C. N. et al. (1995), *Protein Science* 4(11):2411–2423；Bjellqvist B. et al. (1993), *Electrophoresis* 14:1023–1031 & (1994) *Electrophoresis* 15:529–539；Kyte J. & Doolittle R. F. (1982), *J. Mol. Biol.* 157(1):105–132。模型未计入非标准氨基酸（如 Sec/Pyl）、翻译后修饰及强变性剂/缓冲液对 $\mathrm{p}K_a$ 或消光系数的微扰。

---

## 10. qPCR 扩增效率与相对定量（Pfaffl 2001 / Livak / MIQE，`src/calc/bio.mjs`）

`qpcrEfficiency` 与 `qpcrRelative` 实现标准曲线效率评估及多样本相对基因表达计算：

- **标准曲线扩增效率与 MIQE 校核**：由 $C_t$ 对 $\log_{10}(\text{copy})$ 线性回归斜率（$\text{slope} < 0$）计算每循环扩增因子 $E$ 与百分比效率 $E_{\%}$：
  $$E = 10^{-1/\text{slope}},\qquad E_{\%} = (E - 1)\times 100\%$$
  依据 MIQE 指南，效率落在 **$90\%\text{–}110\%$** 区间判定为合格。
- **Livak $2^{-\Delta\Delta C_t}$ 与 Pfaffl (2001) 效率校正模型**：对对照组和各待测样本的技术重复 $C_t$ 分别求算术均值 $\bar{C}_t$ 与样本标准差 $s$，令 $\Delta C_{t,\text{target}} = \bar{C}_{t,\text{ctrl,target}} - \bar{C}_{t,\text{sample,target}}$、$\Delta C_{t,\text{ref}} = \bar{C}_{t,\text{ctrl,ref}} - \bar{C}_{t,\text{sample,ref}}$，则：
  $$\text{Fold}_{\text{Livak}} = 2^{-\Delta\Delta C_t},\qquad \text{Fold}_{\text{Pfaffl}} = \frac{(E_{\text{target}})^{\Delta C_{t,\text{target}}}}{(E_{\text{ref}})^{\Delta C_{t,\text{ref}}}}$$
  其中 $\Delta\Delta C_t = (\bar{C}_{t,\text{sample,target}} - \bar{C}_{t,\text{sample,ref}}) - (\bar{C}_{t,\text{ctrl,target}} - \bar{C}_{t,\text{ctrl,ref}})$，并输出 $\log_2(\text{Fold}_{\text{Pfaffl}})$。

**参考文献与边界**：Pfaffl M. W. (2001), *Nucleic Acids Res.* 29(9):e45；Livak K. J. & Schmittgen T. D. (2001), *Methods* 25(4):402–408；Bustin S. A. et al. (2009), *Clin. Chem.* 55(4):611–622 (MIQE)。Livak 法假定靶基因与内参基因扩增效率均为 $100\%$（$E = 2$）；当两者效率偏离 $2$ 时应优先采信 Pfaffl 校正结果。

---

## 11. 96 孔板板内梯度稀释体积守恒与富余量缩放（`src/calc/buffer.mjs`）

`plateDilutionMap` 与 `plateMapToCsv` 面向标准 $8\times 12$（`A1`–`H12`）微孔板规划横向（`across`）或纵向（`down`）等比梯度稀释方案，保证每个工作孔最终反应体积恒定为 $V_{\text{well}}$：

- **孔间转移体积守恒**：设稀释倍数 $f > 1$，相邻梯度孔转移体积为：
  $$V_{\text{transfer}} = \frac{V_{\text{well}}}{f - 1}$$
  第 1 梯度孔加母液 $V_{\text{well}} + V_{\text{transfer}}$；后续各梯度孔预加稀释液 $V_{\text{well}}$，并从前一级孔吸取 $V_{\text{transfer}}$ 混匀转移，末级梯度孔吸出弃去 $V_{\text{transfer}}$ 后所有样品孔均精确剩余 $V_{\text{well}}$。
- **试剂总预算与富余量（Overage）缩放**：对重复组数 $R$、梯度步数 $S$ 与空白对照孔数 $B$，净需用量与含富余比例 $p_{\text{over}}$ 的总配液量分别为：
  $$V_{\text{stock,total}} = R\,(V_{\text{well}} + V_{\text{transfer}})\left(1 + \frac{p_{\text{over}}}{100}\right),\qquad V_{\text{diluent,total}} = R\,(S - 1 + B)\,V_{\text{well}}\left(1 + \frac{p_{\text{over}}}{100}\right)$$
  同步按可定制 ISO 8655-2 枪架规划转移量与稀释液加样量对应的移液器分度方案。

---

## 12. 水合物与无水盐质量换算（`src/calc/solution.mjs`）

`hydrateConvert` 支持「无水分子式 + 结晶水数 $n$」及直接解析含结晶水分子式（如 `CuSO4·5H2O`）两种模式，利用 IUPAC 原子量计算无水物摩尔质量 $M_{\text{anh}}$ 与水合物摩尔质量 $M_{\text{hyd}} = M_{\text{anh}} + n\,M_{\mathrm{H_2O}}$：

$$m_{\text{hyd}} = m_{\text{anh}}\cdot\frac{M_{\text{hyd}}}{M_{\text{anh}}},\qquad m_{\text{anh}} = m_{\text{hyd}}\cdot\frac{M_{\text{anh}}}{M_{\text{hyd}}},\qquad w_{\mathrm{H_2O}} = \frac{M_{\text{hyd}} - M_{\text{anh}}}{M_{\text{hyd}}}\times 100\%$$

模型假设水合物结晶水化学计量数准确且无额外吸附游离水；潮解或风化失水试剂应预先标定或烘干后称量。

---

## 13. ELISA / 剂量–反应四参数 Logistic（4PL）回归与 $\mathrm{EC}_{50}/\mathrm{IC}_{50}$ 反推（`src/calc/reagent.mjs`：`fitFourPL`, `interpolateFourPL`）

`fitFourPL` 与 `interpolateFourPL` 面向 ELISA 标准曲线及激动/抑制剂量–反应曲线，采用对数浓度自变量 $\log_{10} x$ 构建四参数 Logistic 模型：

$$Y = \text{Bottom} + \frac{\text{Top} - \text{Bottom}}{1 + 10^{(\log_{10}\mathrm{EC}_{50} - \log_{10} x)\cdot \text{HillSlope}}}$$

模型始终规范化 $\text{Top} > \text{Bottom}$ 作为上下渐近线，曲线递增（激活 / ELISA）或递减（$\mathrm{IC}_{50}$ 抑制）由 $\text{HillSlope}$ 的正负号表征。

- **多起点解析 Jacobian Levenberg–Marquardt 求解**：利用实测点极值与半高插值构造至多 5 组初始参数（覆盖正负 Hill 斜率与几何中点），采用解析 Jacobian 矩阵构建正规方程 $J^\top W J\,\Delta\theta = J^\top W r$ 与阻尼步长（$\lambda_0 = 10^{-3}$，指数项 $u$ 限幅 $[-30, 30]$，最多 200 步迭代），取加权残差平方和最小的收敛解。
- **权重与非正值护栏**：支持无加权（`none`，$w_i = 1$）、`1/y`（$w_i = 1/y_i$）与 `1/y2`（`1/y²`，$w_i = 1/y_i^2$）。所有模式要求 $x_i > 0$ 且至少 4 个不同浓度水平；在 `1/y` 或 `1/y²` 加权模式下严格拦截 $y_i \le 0$ 的点，防止方差权重发散或除零。
- **参数协方差标准误与 FDA/EMA 质控回算**：当 $n > 4$ 时，由 $\mathrm{SE}(\theta_k) = \sqrt{\hat{s}^2 [(J^\top W J)^{-1}]_{kk}}$（$\hat{s}^2 = \mathrm{SSE}_w / (n - 4)$）给出各参数标准误；同时对全部标准品逐点反算相对误差 $\% \mathrm{RE} = 100\,(x_{\text{calc}} - x)/x$，按 FDA/EMA 生物分析方法学验证的 **$\pm 15\%$** 标准判定 `pass15`。
- **未知样本反推与越界护栏（`interpolateFourPL`）**：在渐近线开区间 $(\text{Bottom}, \text{Top})$ 内求解 $\log_{10} x = \log_{10}\mathrm{EC}_{50} - \frac{1}{\text{HillSlope}}\log_{10}\!\left(\frac{\text{Top} - y}{y - \text{Bottom}}\right)$；当实测响应 $y \le \text{Bottom}$ 或 $y \ge \text{Top}$ 时返回 `outOfAsymptote: true` 与 `value: null`，当反推浓度落在标准曲线 $[x_{\min}, x_{\max}]$ 之外时标记 `outOfRange: true`。

---

## 14. Gibson Assembly / NEBuilder HiFi 多片段 DNA 组装（`src/calc/bio.mjs`：`gibsonAssembly`）

`gibsonAssembly` 规划 1 条线性化载体与 1–5 条插入片段（共 2–6 片段）的无痕组装体系：

- **双链 DNA 质量–摩尔换算**：采用平均碱基对分子量 $650\ \text{Da/bp}$：
  $$\text{mass (ng)} = \frac{\text{pmol}\cdot L_{\text{bp}}\cdot 650}{1000},\qquad V\ (\mu\text{L}) = \frac{\text{mass (ng)}}{C\ (\text{ng/}\mu\text{L})}$$
- **NEB 试剂盒推荐窗与温育条件**：
  - **NEBuilder HiFi（NEB E2621）**：2–3 片段总 DNA 推荐 **$0.03\text{–}0.2\ \text{pmol}$**（$50\ ^\circ\text{C}$ 温育 **$15\ \text{min}$**）；4–6 片段推荐 **$0.2\text{–}0.5\ \text{pmol}$**（$50\ ^\circ\text{C}$ 温育 **$60\ \text{min}$**）。
  - **Gibson Assembly（NEB E5510）**：2–3 片段推荐 **$0.02\text{–}0.5\ \text{pmol}$**（$50\ ^\circ\text{C}$ 温育 **$15\ \text{min}$**）；4–6 片段推荐 **$0.2\text{–}1.0\ \text{pmol}$**（$50\ ^\circ\text{C}$ 温育 **$60\ \text{min}$**）。
- **自动摩尔比默认值**：当插入片段未指定 `ratio` 时，2–3 片段组装默认采用 **$2\times$** 摩尔过量（长度 $< 200\ \text{bp}$ 的短片段自动提升至 **$5\times$** 以弥补退火效率）；4–6 片段多片段组装默认采用 **$1:1$** 等摩尔比。
- **体积守恒与微量移液预警**：按 $V_{\text{mix}} = V_{\text{total}} / 2$ 预留 `2× Master Mix`，计算补水体积 $V_{\text{water}} = V_{\text{total}} - V_{\text{mix}} - \sum V_{\text{DNA}}$。若 $V_{\text{water}} < 0$ 则触发体积溢出标志（`volumeOverflow`），若任一片段吸取量 $< 0.5\ \mu\text{L}$ 则给出微量移液误差预警（`lowVolumeWarning`），并经 `planPipetteTransfer` 为每个组分匹配 ISO 8655-2 移液器。

---

## 15. Laemmli 不连续 SDS-PAGE 凝胶配制（`src/calc/lab.mjs`：`sdsPageGel`, `SDS_PAGE_RANGES`）

`sdsPageGel` 依据 Laemmli (1970) 与 Bio-Rad Mini-PROTEAN 标准不连续 Tris–甘氨酸缓冲体系计算分离胶（$5\%\text{–}20\%\text{T}$）与浓缩胶（$3\%\text{–}6\%\text{T}$）配液表（支持 1–20 块胶批量缩放及 `30%` / `40%` 丙烯酰胺/双丙烯酰胺母液切换）：

- **分离胶与浓缩胶固定终浓度配比**：设目标层总体积为 $V_{\text{layer}} = V_{\text{single}}\cdot N_{\text{gel}}$，丙烯酰胺母液用量为 $V_{\text{gel}} = V_{\text{layer}}\cdot (\%\text{T} / \%\text{Stock})$；`10% SDS` 与现配 `10% APS` 均按总体积的 $1\%$ 投加（终浓度各 `0.1%`）：
  - **分离胶**：`1.5 M` Tris-HCl（pH 8.8）按总体积 $1/4$ 投加（终浓度 **`0.375 M`**），`TEMED` 按 **`0.04% v/v`** 投加。
  - **浓缩胶**：`0.5 M` Tris-HCl（pH 6.8）按总体积 $1/4$ 投加（终浓度 **`0.125 M`**），`TEMED` 按 **`0.1% v/v`** 投加。
  - 余量由超纯水补齐 $V_{\text{water}} = V_{\text{layer}} - V_{\text{Acrylamide}} - V_{\text{Tris}} - V_{\text{SDS}} - V_{\text{APS}} - V_{\text{TEMED}}$（若 $V_{\text{water}} < 0$ 则阻断并报错）。
- **Bio-Rad 线性分离区间（`SDS_PAGE_RANGES`）与安全操作顺序**：内置 `6%`（50–200 kDa）、`7.5%`（36–95 kDa）、`8%`（25–150 kDa）、`10%`（15–70 kDa）、`12%`（12–43 kDa）与 `15%`（4–45 kDa）经验区间（其余 `%T` 按相邻节点线性插值）。配方表强制标示**先加水、丙烯酰胺、Tris-HCl 与 SDS 混匀，灌胶前最后加入引发剂 `APS` 与催化加速剂 `TEMED`**；未聚合丙烯酰胺单体具强神经毒性，配胶须在通风橱内佩戴丁腈手套操作。

---

## 16. 4PL 回归 Delta-Method 95% 置信带与 $\mathrm{EC}_{50}$ 置信区间（`src/calc/reagent.mjs`：`fitFourPL`）

在 Section 13 的四参数 Logistic 模型基础上，`fitFourPL` 依据 Bates & Watts (1988) 非线性回归渐近协方差理论，计算参数 95% 置信区间与整条曲线的逐点 95% 置信带（供 `SpectroTab` 半对数曲线渲染阴影带）：

- **非线性最小二乘渐近协方差矩阵**：当 $n > 4$（自由度 $\mathrm{df} = n - 4 \ge 1$）且加权正规方程矩阵可逆时，基于收敛处解析 Jacobian $\mathbf{J}$ 与对角权重矩阵 $\mathbf{W}$ 构造协方差矩阵：
  $$\mathbf{Cov}(\hat{\theta}) = \hat{s}^2 \left(\mathbf{J}^\top \mathbf{W} \mathbf{J}\right)^{-1}, \qquad \hat{s}^2 = \frac{\mathrm{SSE}_w}{n - 4}$$
  其中 $\hat{\theta} = [\text{Bottom},\, \text{Top},\, \log_{10}\mathrm{EC}_{50},\, \text{HillSlope}]^\top$。
- **Delta-Method 逐点 95% 置信带**：在横轴 $[\log_{10}(x_{\min}/2),\, \log_{10}(2x_{\max})]$ 的 80 个等间距对数网格点上，计算响应对参数的解析梯度 $\mathbf{g}(x) = \nabla_\theta Y(\log_{10} x;\,\hat{\theta})$，并由双侧 Student-$t$ 临界值 $t_{0.975,\,n-4}$ 给出置信带半宽 $D(x)$ 与上下界 `[yLo, yHi]`：
  $$D(x) = t_{0.975,\,n-4} \sqrt{\mathbf{g}(x)^\top \mathbf{Cov}(\hat{\theta})\, \mathbf{g}(x)}, \qquad Y_{95\%}(x) = \hat{Y}(x) \pm D(x)$$
- **非对称反向变换 $\mathrm{EC}_{50}$ 95% 置信区间**：先在对数参数空间构造对称区间 $\log_{10}\mathrm{EC}_{50} \pm t_{0.975,\,n-4}\cdot\mathrm{SE}(\log_{10}\mathrm{EC}_{50})$，再经以 10 为底的指数反向映射得到保持正定与对数正态偏态的 $\mathrm{EC}_{50}$ / $\mathrm{IC}_{50}$ 95% 置信区间（`ci95.ec50`）：
  $$\left[10^{\log_{10}\mathrm{EC}_{50} - t_{0.975,\,n-4}\cdot\mathrm{SE}(\log_{10}\mathrm{EC}_{50})},\; 10^{\log_{10}\mathrm{EC}_{50} + t_{0.975,\,n-4}\cdot\mathrm{SE}(\log_{10}\mathrm{EC}_{50})}\right]$$
- **自由度与奇异矩阵护栏**：当 $n = 4$（零自由度）或 $\mathbf{J}^\top \mathbf{W} \mathbf{J}$ 病态奇异时，`cov`、`ci95` 与 `yLo`/`yHi` 返回 `null`，不外推虚假置信区间。

---

## 17. 酶抑制全球动力学（$K_i$）、$\mathrm{AIC}_c$ 模型优选与 Cheng–Prusoff 换算（`src/calc/kinetics.mjs`）

`evalInhibitionRate`、`fitEnzymeInhibition` 与 `chengPrusoff` 依据 Copeland《*Evaluation of Enzyme Inhibitors in Drug Discovery*》（2nd ed.）建立可逆酶抑制的全球多模型拟合与机制判别流程：

- **四种可逆抑制机制速率方程**（Copeland Eqs. 3.1, 3.2, 3.4, 3.6）：
  - **竞争性抑制（Competitive，Eq. 3.1）**：抑制剂仅结合游离酶 $E$，表观 $K_m^{\text{app}} = K_m(1 + [I]/K_i)$、$V_{\max}^{\text{app}} = V_{\max}$：
    $$v = \frac{V_{\max}[S]}{K_m(1 + [I]/K_i) + [S]}$$
  - **非竞争性抑制（Noncompetitive，Eq. 3.4，$\alpha = 1$）**：抑制剂等亲和力结合 $E$ 与 $ES$（$K_i' = K_i$），表观 $V_{\max}^{\text{app}} = V_{\max}/(1 + [I]/K_i)$、$K_m^{\text{app}} = K_m$：
    $$v = \frac{V_{\max}[S]}{(K_m + [S])(1 + [I]/K_i)}$$
  - **反竞争性抑制（Uncompetitive，Eq. 3.6）**：抑制剂仅结合 $ES$ 复合物（参数记作 $K_i'$），$V_{\max}^{\text{app}} = V_{\max}/(1 + [I]/K_i')$、$K_m^{\text{app}} = K_m/(1 + [I]/K_i')$：
    $$v = \frac{V_{\max}[S]}{K_m + [S](1 + [I]/K_i')}$$
  - **混合型抑制（Mixed，Eq. 3.2）**：引入协同/拮抗系数 $\alpha = K_i'/K_i > 0$ 同时拟合 $K_i$ 与 $K_i'$：
    $$v = \frac{V_{\max}[S]}{K_m(1 + [I]/K_i) + [S](1 + [I]/(\alpha K_i))}$$
- **对数参数化多起点 Levenberg–Marquardt 全球拟合**：在 $\theta = \ln p$ 对数参数空间执行阻尼 LM 迭代（保证 $V_{\max}, K_m, K_i, \alpha$ 严格为正），由最低 $[I]$ 切片的米氏初值结合跨数量级 $K_i \in \{0.2,\, 1,\, 5\}\times\mathrm{median}([I])$ 与 $\alpha \in \{0.3,\, 1.0,\, 5.0\}$ 多起点全局求解全部 $([S],[I],v)$ 数据。对数 Jacobian $\mathbf{J}_{\log}$ 经一阶误差传递映射回自然空间协方差矩阵 $\mathbf{Cov}(p) = \mathrm{diag}(p)(\mathbf{J}_{\log}^\top \mathbf{J}_{\log})^{-1}\mathrm{diag}(p)\,\hat{s}^2$，输出各参数标准误与 $t_{0.975,\,n-p}$ 95% 置信区间；同步生成各抑制剂浓度的饱和曲线与 Lineweaver–Burk 双倒数诊断线。
- **小样本校正赤池信息准则（$\mathrm{AIC}_c$）与 Akaike 权重**：对最小二乘模型计入残差方差参数 $K = p + 1$（3 参数模型 $K=4$，混合型模型 $K=5$）：
  $$\mathrm{AIC}_c = n\ln\!\left(\frac{\mathrm{RSS}}{n}\right) + 2K + \frac{2K(K+1)}{n - K - 1} \quad (n > K + 1)$$
  无噪声数据下对 $\mathrm{RSS}$ 施以 $\max(10^{-30},\, \mathrm{SST}\times 10^{-20})$ 下限保护，避免浮点舍入微差让 4 参数混合型模型在纯 3 参数数据上虚假胜出；由 $\Delta_m = \mathrm{AIC}_{c,m} - \min_j \mathrm{AIC}_{c,j}$ 计算归一化 Akaike 权重 $w_m = \exp(-\Delta_m/2) / \sum_j \exp(-\Delta_j/2)$。
- **Cheng–Prusoff（1973）与 Cer et al.（2009）$\mathrm{IC}_{50} \leftrightarrow K_i$ 换算**：
  - 竞争性：$K_i = \dfrac{\mathrm{IC}_{50}}{1 + [S]/K_m}$；非竞争性：$K_i = K_i' = \mathrm{IC}_{50}$；反竞争性：$K_i' = \dfrac{\mathrm{IC}_{50}}{1 + K_m/[S]}$（要求 $[S] > 0$）；
  - 广义混合型（Cer et al., 2009）：
    $$K_i = \mathrm{IC}_{50}\cdot\frac{1 + [S]/(\alpha K_m)}{1 + [S]/K_m},\qquad K_i' = \alpha K_i$$

---

## 18. ALCOA+ 离线防篡改审计封签（`src/ui/audit-seal.mjs`：`canonicalizeJcs`, `sha256Hex`, `sealBundle`, `verifyBundle`, `sealReportSnapshot`）

为在不依赖云端服务的前提下确保本地导出的 JSON 历史备份与打印 GLP 审计报告具备 ALCOA+ 完整性（Original / Accurate / Tamper-evident），系统采用标准密码学规范化与散列流水线：

- **RFC 8785（JSON Canonicalization Scheme, JCS）确定性序列化**：`canonicalizeJcs` 将任意合法 JSON 值规约为唯一字节序列：
  - 数值须满足有限性（拒绝 `NaN`、`±Infinity` 与 `BigInt`），并将 `-0` 统一规范化为 `'0'`；
  - 数组保持元素顺序（内部 `undefined`/函数/符号按 JSON 规则序列化为 `null`）；
  - 对象先求取自身可枚举键，按严格 UTF-16 代码单元序（`a < b ? -1 : a > b ? 1 : 0`）递归升序排列，省略可忽略属性值后拼接无空白符的 I-JSON 紧凑字符串。
- **FIPS 180-4 SHA-256 双轨摘要与验证**：`sha256Hex` 将 JCS 规范字符串按 UTF-8 编码为字节流，在安全上下文（`https://`、Tauri/Capacitor 原生壳）优先调用 Web Crypto API（`crypto.subtle.digest('SHA-256', bytes)`），在 `file://` 或局域网 `http://` 等非安全上下文自动无缝回退至零依赖纯 JavaScript SHA-256（`sha256BytesFallback`），输出 64 位小写十六进制摘要及 12 位大写分组校验短码（`shortDigest`，如 `A1B2-C3D4-E5F6`）。`verifyBundle` 对导入文件重新执行规范化摘要比对，准确区分无封签历史备份（`unsigned`）、完整有效（`valid`）、内容或元数据被篡改（`tampered`）及损坏输入（`invalid`）。

---

## 19. 响应式实验流程串联 DAG 引擎与能力注册表（`src/calc/workflow.mjs`, `src/ui/procedure.mjs`）

`evaluateWorkflow`、`scaleWorkflowSteps` 与 `CAPABILITY_REGISTRY` 将原本孤立的称量、稀释、缓冲、梯度、96 孔板、SDS-PAGE 制胶与 Gibson 组装模块组织为可组合、可缩放的有向无环图（DAG）实验流程引擎：

- **拓扑求值与跨步参数管道**：`evaluateWorkflow` 按步骤拓扑序依次调用对应计算核心，允许下游字段通过 `{ targetField, sourceStepId, sourceField, scale }` 引用前序步骤的计算输出或有效输入（按比例系数 `scale` 换算单位，如 `mol/L → mmol/L` 乘 `1000`），同时在校验阶段显式拦截自环（`selfLink`）、前向非法引用（`forwardLink`）及上游失败级联（`sourceStepFailed`），并将各步操作聚合成连续的 `BenchMode` 台面执行清单（`mergedBenchSteps`）。
- **外延量 / 内含量缩放不变量（`scaleWorkflowSteps`）**：执行整体批处理缩放（`scaleFactor > 0`）时，引擎严格区分外延量（extensive）与内含量（intensive）：仅对体积、溶质质量、摩尔数、凝胶块数（1–20 块内直接缩放块数，超域则保持块数并缩放单胶体积）与载体总 pmol 进行等比例缩放，同时**恒定保持**目标浓度、$\mathrm{pH}$、$\mathrm{p}K_a$、稀释倍数、凝胶 `%T` 与 DNA 片段碱基长度等内含量，确保放大多步配方不产生浓度失真。
- **能力注册表（`CAPABILITY_REGISTRY`）**：在 `src/ui/procedure.mjs` 中以不可变对象统一声明各计算类型的 `procedural`、`scalable`、`benchMode`、`workflowStep` 与领域分类，保证流程步骤、缩放控制与实验台模式的行为一致。

---

## 20. 所有模块共同的未建模边界

- **CO₂ 溶解**：敞口放置的碱液会吸收空气中 $\mathrm{CO_2}$ 导致 pH 缓慢漂移，未纳入静态计算。
- **溶剂混合体积收缩**：乙醇/水等非理想混合体系的偏摩尔体积收缩未纳入体积加和。
- **通用配制模块的络合与杂质**：EDTA、柠檬酸等配体的竞争络合仅在分析化学专页中单独建模，不自动计入通用溶液计算。
- **按配制量计算的结果**：称量配制、稀释等按配制质量/体积回答的模块仍按理想溶液处理——活度系数不改变应称取的溶质克数。
- **反应计量配平**：采用精确有理数零空间求解化学计量数，不包含半反应电子转移配平，也不判别热力学或动力学可行性。
