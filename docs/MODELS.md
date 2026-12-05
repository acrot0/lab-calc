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

## 9. 所有模块共同的未建模边界

- **CO₂ 溶解**：敞口放置的碱液会吸收空气中 $\mathrm{CO_2}$ 导致 pH 缓慢漂移，未纳入静态计算。
- **溶剂混合体积收缩**：乙醇/水等非理想混合体系的偏摩尔体积收缩未纳入体积加和。
- **通用配制模块的络合与杂质**：EDTA、柠檬酸等配体的竞争络合仅在分析化学专页中单独建模，不自动计入通用溶液计算。
- **按配制量计算的结果**：称量配制、稀释等按配制质量/体积回答的模块仍按理想溶液处理——活度系数不改变应称取的溶质克数。
- **反应计量配平**：采用精确有理数零空间求解化学计量数，不包含半反应电子转移配平，也不判别热力学或动力学可行性。
