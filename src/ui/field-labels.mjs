/**
 * Human labels for the record keys.
 *
 * A stored record's `inputs` and `outputs` are keyed by the names the
 * calculation modules use — `massG`, `volumeMl`, `molarity`. Those are correct
 * for code and wrong for a document: a printed report that says
 * `massG    14.61` is a data dump, and one that says
 * `应称取质量 (g)    14.61` is a lab record. The difference is the whole
 * reason a printed report is worth having.
 *
 * ## Why a map here rather than in the locale files
 *
 * The locale files are keyed by translation key, and these are not translation
 * keys — they are the record's own field names, which are part of the stored
 * data format and must not change when a label is reworded. Keeping them
 * separate means a label can be edited without touching the format, and a new
 * field can be added to a calculation without a matching locale entry.
 *
 * The fallback is the raw key. That is deliberate: an unlabelled field is
 * visible and gets fixed, whereas a field silently dropped from the report is
 * data loss nobody notices. `test/field-labels.test.mjs` asserts that every
 * key the calculation modules actually emit has a label, so the fallback
 * should never be reached in practice.
 */

/** Shared across several tabs, so named once. */
const COMMON = {
  cellsPerWell: { zh: '每孔活细胞数', en: 'Live cells per well' },
  livePerMl: { zh: '活细胞密度 (cells/mL)', en: 'Live cell density (cells/mL)' },
  plate: { zh: '培养板规格与结果', en: 'Culture plate and results' },
  plateSetup: { zh: '铺板参数', en: 'Plate seeding inputs' },
  volumePerWellMl: { zh: '每孔终体积 (mL)', en: 'Final volume per well (mL)' },
  wells: { zh: '实际铺板孔数', en: 'Wells to seed' },
  countRows: { zh: '各格活死细胞计数', en: 'Live and dead cells by square' },
  reactionVolumeUl: { zh: '每管终体积 (µL)', en: 'Final volume per reaction (µL)' },
  stockRole: { zh: '母液用途', en: 'Stock solution role' },
  stockMl: { zh: '母液取用量 (mL)', en: 'Stock solution volume (mL)' },
  standardUncertaintyG: { zh: '质量标准不确定度 (g)', en: 'Standard mass uncertainty (g)' },
  standardUncertaintyMl: { zh: '体积标准不确定度 (mL)', en: 'Standard volume uncertainty (mL)' },
  checkedRows: { zh: '已核对的加样步骤', en: 'Verified pipetting steps' },
  formula: { zh: '化学式', en: 'Formula' },
  acidType: { zh: '酸的种类', en: 'Acid type' },
  reactants: { zh: '反应物', en: 'Reactants' },
  products: { zh: '生成物', en: 'Products' },
  balanced: { zh: '配平后的方程式', en: 'Balanced equation' },
  boilingPoint: { zh: '沸点', en: 'Boiling point' },
  freezingPoint: { zh: '凝固点', en: 'Freezing point' },
  diluteWarning: { zh: '稀释假设提示', en: 'Dilution assumption' },
  particles: { zh: '粒子数', en: 'Particles' },
  linearityWarning: { zh: '线性范围提示', en: 'Linearity warning' },
  gramsPerL: { zh: '克每升', en: 'Grams per litre' },
  series: { zh: '稀释系列', en: 'Dilution series' },
  acidConc: { zh: '酸浓度 (mol/L)', en: 'Acid concentration (mol/L)' },
  baseConc: { zh: '碱浓度 (mol/L)', en: 'Base concentration (mol/L)' },
  epsilon: { zh: '摩尔吸光系数', en: 'Molar absorptivity' },
  pathCm: { zh: '光程 (cm)', en: 'Path length (cm)' },
  ptsText: { zh: '标准点数据', en: 'Standard points' },
  reading: { zh: '测得吸光度', en: 'Measured absorbance' },
  abs: { zh: '吸光度', en: 'Absorbance' },
  fit: { zh: '拟合结果', en: 'Fitted curve' },
  pred: { zh: '预测浓度', en: 'Predicted concentration' },
  analyteConc: { zh: '待测物浓度 (mol/L)', en: 'Analyte concentration (mol/L)' },
  analyteVolumeMl: { zh: '待测物体积 (mL)', en: 'Analyte volume (mL)' },
  titrantConc: { zh: '滴定剂浓度 (mol/L)', en: 'Titrant concentration (mol/L)' },
  solvent: { zh: '溶剂', en: 'Solvent' },
  i: { zh: "van't Hoff 因子 i", en: "van 't Hoff factor i" },
  solventKg: { zh: '溶剂质量 (kg)', en: 'Solvent mass (kg)' },
  equation: { zh: '化学方程式', en: 'Chemical equation' },
  percentYield: { zh: '产率', en: 'Percent yield' },
  molarity: { zh: '摩尔浓度 (mol/L)', en: 'Molarity (mol/L)' },
  volumeMl: { zh: '体积 (mL)', en: 'Volume (mL)' },
  targetVolumeMl: { zh: '目标体积 (mL)', en: 'Target volume (mL)' },
  targetMolarity: { zh: '目标浓度 (mol/L)', en: 'Target concentration (mol/L)' },
  massG: { zh: '质量 (g)', en: 'Mass (g)' },
  molarMass: { zh: '摩尔质量 (g/mol)', en: 'Molar mass (g/mol)' },
  moles: { zh: '物质的量 (mol)', en: 'Amount (mol)' },
  finalVolumeMl: { zh: '定容体积 (mL)', en: 'Final volume (mL)' },
  stockMolarity: { zh: '母液浓度 (mol/L)', en: 'Stock concentration (mol/L)' },
  stockVolumeMl: { zh: '母液体积 (mL)', en: 'Stock volume (mL)' },
  percent: { zh: '质量分数 (%)', en: 'Mass percent (%)' },
  density: { zh: '密度 (g/mL)', en: 'Density (g/mL)' },
  purity: { zh: '纯度', en: 'Purity' },
  pk: { zh: 'pKa / pKb', en: 'pKa / pKb' },
  pka: { zh: 'pKa', en: 'pKa' },
  // The calc modules use `pKa` (capital A); `pka` above is the lowercased
  // form some older records carry. Both are labelled so neither prints raw.
  pKa: { zh: 'pKa', en: 'pKa' },
  conc: { zh: '浓度 (mol/L)', en: 'Concentration (mol/L)' },
  // The pH tab's activity inputs. `charge` is the charge of the acid form and
  // `salt` the background ionic strength — both are what the correction needs
  // beyond a pK, so both end up in the record.
  charge: { zh: '酸型电荷 z', en: 'Charge of acid form (z)' },
  salt: { zh: '背景离子强度 (mol/L)', en: 'Background ionic strength (mol/L)' },
  ph: { zh: 'pH', en: 'pH' },
  poh: { zh: 'pOH', en: 'pOH' },
  kind: { zh: '类型', en: 'Type' },
  ratio: { zh: '配比', en: 'Ratio' },
  dilutionFactor: { zh: '稀释倍数', en: 'Dilution factor' },
  steps: { zh: '梯度级数', en: 'Steps' },
  temperatureC: { zh: '温度 (°C)', en: 'Temperature (°C)' },
  temperatureK: { zh: '温度 (K)', en: 'Temperature (K)' },
  // The colligative and electrochemistry tabs emit `tempC`, not
  // `temperatureC`. Both are labelled: the two names are in the stored format
  // and renaming one would invalidate every record already saved.
  tempC: { zh: '温度 (°C)', en: 'Temperature (°C)' },
  backgroundSalt: { zh: '外加盐浓度 (mol/L)', en: 'Added salt (mol/L)' },
  pressure: { zh: '压力', en: 'Pressure' },
  wavelength: { zh: '波长 (nm)', en: 'Wavelength (nm)' },
  absorbance: { zh: '吸光度', en: 'Absorbance' },
  pathLength: { zh: '光程 (cm)', en: 'Path length (cm)' },
  extinction: { zh: '摩尔吸光系数', en: 'Molar absorptivity' },
  concentration: { zh: '浓度', en: 'Concentration' },
  volume: { zh: '体积', en: 'Volume' },
  mass: { zh: '质量', en: 'Mass' },
  time: { zh: '时间', en: 'Time' },
  timeH: { zh: '时间 (h)', en: 'Time (h)' },
  timeMin: { zh: '时间 (min)', en: 'Time (min)' },
  cfu: { zh: '菌落数 (CFU)', en: 'Colonies (CFU)' },
  dilution: { zh: '稀释度', en: 'Dilution' },
  plateVolumeMl: { zh: '涂布体积 (mL)', en: 'Plated volume (mL)' },
  a260: { zh: 'A260', en: 'A260' },
  a280: { zh: 'A280', en: 'A280' },
  purityRatio: { zh: 'A260/A280', en: 'A260/A280' },
  iFactor: { zh: "van't Hoff 因子 i", en: "van't Hoff factor i" },
  molality: { zh: '质量摩尔浓度 (mol/kg)', en: 'Molality (mol/kg)' },
  kf: { zh: 'Kf (K·kg/mol)', en: 'Kf (K·kg/mol)' },
  kb: { zh: 'Kb (K·kg/mol)', en: 'Kb (K·kg/mol)' },
  deltaTf: { zh: '凝固点降低 (K)', en: 'Freezing-point depression (K)' },
  deltaTb: { zh: '沸点升高 (K)', en: 'Boiling-point elevation (K)' },
  freezingPointC: { zh: '凝固点 (°C)', en: 'Freezing point (°C)' },
  boilingPointC: { zh: '沸点 (°C)', en: 'Boiling point (°C)' },
  osmoticPressure: { zh: '渗透压 (atm)', en: 'Osmotic pressure (atm)' },
  limiting: { zh: '限量试剂', en: 'Limiting reagent' },
  excess: { zh: '过量试剂', en: 'Excess reagent' },
  yieldG: { zh: '理论产量 (g)', en: 'Theoretical yield (g)' },
  extent: { zh: '反应进度 (mol)', en: 'Extent of reaction (mol)' },
  e0: { zh: '标准电动势 E° (V)', en: 'Standard EMF E° (V)' },
  ecell: { zh: '电池电动势 E (V)', en: 'Cell EMF E (V)' },
  n: { zh: 'n', en: 'n' },
  q: { zh: '反应商 Q', en: 'Reaction quotient Q' },
  deltaG: { zh: 'ΔG (kJ/mol)', en: 'ΔG (kJ/mol)' },
  /*
   * The Nernst and colligative outputs.
   *
   * Found by extending the coverage test's call list to those two modules —
   * the same gap that hid `tempC`. Every one of these was reaching the printed
   * report and the spreadsheet header as a bare code identifier.
   *
   * `e` is the cell potential in the Nernst result and `e0` the standard one;
   * they are different quantities and get different labels.
   */
  e: { zh: '电池电动势 E (V)', en: 'Cell potential E (V)' },
  tempK: { zh: '温度 (K)', en: 'Temperature (K)' },
  logQ: { zh: 'lg Q', en: 'log Q' },
  slope: { zh: '能斯特斜率 (V)', en: 'Nernst slope (V)' },
  deltaGKJ: { zh: 'ΔG (kJ/mol)', en: 'ΔG (kJ/mol)' },
  equilibriumK: { zh: '平衡常数 K', en: 'Equilibrium constant K' },
  log10K: { zh: 'lg K', en: 'log K' },
  spontaneous: { zh: '是否自发', en: 'Spontaneous' },
  osmolarity: { zh: '渗透浓度 (osmol/L)', en: 'Osmolarity (osmol/L)' },
  atm: { zh: '渗透压 (atm)', en: 'Osmotic pressure (atm)' },
  kPa: { zh: '渗透压 (kPa)', en: 'Osmotic pressure (kPa)' },
  anode: { zh: '阳极', en: 'Anode' },
  cathode: { zh: '阴极', en: 'Cathode' },
  from: { zh: '原单位', en: 'From unit' },
  to: { zh: '目标单位', en: 'To unit' },
  value: { zh: '数值', en: 'Value' },
  result: { zh: '结果', en: 'Result' },
  unit: { zh: '单位', en: 'Unit' },
  element: { zh: '元素', en: 'Element' },
  gasConstant: { zh: '气体常数', en: 'Gas constant' },
  volumeMlFinal: { zh: '最终体积 (mL)', en: 'Final volume (mL)' },
  waterMl: { zh: '加水体积 (mL)', en: 'Water added (mL)' },
  totalVolumeMl: { zh: '总体积 (mL)', en: 'Total volume (mL)' },

  /* --- Added after the coverage test ran the modules and listed what was
     actually missing. Every one of these was reaching a printed report as a
     raw camelCase key. --- */
  stockConc: { zh: '母液浓度', en: 'Stock concentration' },
  targetConc: { zh: '目标浓度', en: 'Target concentration' },
  targetPh: { zh: '目标 pH', en: 'Target pH' },
  totalConc: { zh: '总浓度 (mol/L)', en: 'Total concentration (mol/L)' },
  diluentVolumeMl: { zh: '稀释剂体积 (mL)', en: 'Diluent volume (mL)' },
  stepVolumeMl: { zh: '每级体积 (mL)', en: 'Volume per step (mL)' },
  foldDilution: { zh: '稀释倍数', en: 'Fold dilution' },
  step: { zh: '级数', en: 'Step' },
  volumeUl: { zh: '体积 (µL)', en: 'Volume (µL)' },
  titrantVolumeMl: { zh: '滴定剂体积 (mL)', en: 'Titrant volume (mL)' },
  molesAnalyte: { zh: '待测物物质的量 (mol)', en: 'Analyte amount (mol)' },
  colonies: { zh: '菌落数', en: 'Colony count' },
  platedVolumeMl: { zh: '涂布体积 (mL)', en: 'Plated volume (mL)' },
  components: { zh: '组分', en: 'Components' },
  reactions: { zh: '反应', en: 'Reactions' },
  excessPercent: { zh: '过量百分比 (%)', en: 'Excess (%)' },
  factor: { zh: '倍数', en: 'Factor' },
  lengthBp: { zh: '碱基对数 (bp)', en: 'Length (bp)' },
  mode: { zh: '模式', en: 'Mode' },
  inRange: { zh: '在范围内', en: 'In range' },
  solubilityWarning: { zh: '溶解度提示', en: 'Solubility note' },
  equivalenceMl: { zh: '等当点体积 (mL)', en: 'Equivalence volume (mL)' },
  equivalencePh: { zh: '等当点 pH', en: 'Equivalence pH' },
  dilutionRatio: { zh: '稀释比', en: 'Dilution ratio' },
  finalConc: { zh: '终浓度', en: 'Final concentration' },

  /* --- Biology. Added when the five newest tabs were audited: every tab that
     records `outputs: <the module's return value>` was shipping the module's
     whole key set to the printed report, and none of it was labelled. The
     coverage test missed it because it sweeps for a `const`-declared inputs
     object, and these tabs write the object inline in the `onRecord` call —
     see the note on that sweep. --- */
  a230: { zh: 'A230', en: 'A230' },
  naType: { zh: '核酸类型', en: 'Nucleic acid type' },
  concNgPerUl: { zh: '浓度 (ng/µL)', en: 'Concentration (ng/µL)' },
  concUgPerMl: { zh: '浓度 (µg/mL)', en: 'Concentration (µg/mL)' },
  coefficient: { zh: '换算系数', en: 'Conversion coefficient' },
  ratio260280: { zh: 'A260/A280', en: 'A260/A280' },
  ratio260230: { zh: 'A260/A230', en: 'A260/A230' },
  verdict: { zh: '纯度判定', en: 'Purity verdict' },
  sampleUl: { zh: '取样体积 (µL)', en: 'Sample volume (µL)' },
  diluentUl: { zh: '稀释液体积 (µL)', en: 'Diluent volume (µL)' },
  totalUl: { zh: '总体积 (µL)', en: 'Total volume (µL)' },
  fold: { zh: '稀释倍数', en: 'Fold dilution' },
  nmolPerUl: { zh: '浓度 (nmol/µL)', en: 'Concentration (nmol/µL)' },
  ugPerMl: { zh: '浓度 (µg/mL)', en: 'Concentration (µg/mL)' },
  gc: { zh: 'GC 含量 (%)', en: 'GC content (%)' },
  cellsNeeded: { zh: '需接种细胞数', en: 'Cells needed' },
  doublings: { zh: '倍增次数', en: 'Doublings' },
  doublingTimeH: { zh: '倍增时间 (h)', en: 'Doubling time (h)' },
  ratePerH: { zh: '每小时倍增率', en: 'Doublings per hour' },
  rcf: { zh: '相对离心力 (×g)', en: 'Relative centrifugal force (×g)' },
  rpm: { zh: '转速 (rpm)', en: 'Speed (rpm)' },
  kFactor: { zh: 'k 因子', en: 'k factor' },
  vmax: { zh: '最大反应速率 Vmax', en: 'Maximum rate Vmax' },
  km: { zh: '米氏常数 Km', en: 'Michaelis constant Km' },
  kcat: { zh: '催化常数 kcat', en: 'Turnover number kcat' },
  efficiency: { zh: '催化效率 kcat/Km', en: 'Catalytic efficiency kcat/Km' },
  diffusionLimited: { zh: '达到扩散极限', en: 'Diffusion-limited' },
  cells0: { zh: '起始细胞数', en: 'Initial cell count' },
  cells1: { zh: '终止细胞数', en: 'Final cell count' },
  hours: { zh: '培养时间 (h)', en: 'Culture time (h)' },
  radius: { zh: '离心半径 (cm)', en: 'Rotor radius (cm)' },
  sequence: { zh: '序列', en: 'Sequence' },
  stockDensity: { zh: '母液密度 (cells/mL)', en: 'Stock density (cells/mL)' },
  targetDensity: { zh: '目标密度 (cells/mL)', en: 'Target density (cells/mL)' },
  cultureVol: { zh: '培养体积 (mL)', en: 'Culture volume (mL)' },
  finalVol: { zh: '终体积 (mL)', en: 'Final volume (mL)' },

  /* --- Analytical chemistry. --- */
  conditionalLogK: { zh: '条件常数 lg K′', en: 'Conditional constant lg K′' },
  sampleConc: { zh: '样品浓度 (mol/L)', en: 'Sample concentration (mol/L)' },
  potential: { zh: '电位 (V)', en: 'Potential (V)' },
  lod: { zh: '检出限', en: 'Detection limit' },
  loq: { zh: '定量限', en: 'Quantification limit' },
  resolution: { zh: '分离度 R', en: 'Resolution R' },
  plates: { zh: '理论塔板数', en: 'Theoretical plates' },
  recovery: { zh: '回收率 (%)', en: 'Recovery (%)' },
  mean: { zh: '均值', en: 'Mean' },
  /*
   * The equilibrium mode's three keys. `eqPreset` is an id, not prose — the
   * label says so and the value is translated from the locale dictionary at
   * print time, because a stored record must not freeze the language it was
   * saved in.
   */
  eqPreset: { zh: '平衡体系', en: 'Equilibrium system' },
  eqPh: { zh: 'pH', en: 'pH' },
  topSpecies: { zh: '主要物种', en: 'Dominant species' },
  topConc: { zh: '主要物种浓度 (mol/L)', en: 'Dominant species concentration (mol/L)' },

  /* --- Physical chemistry. --- */
  order: { zh: '反应级数', en: 'Reaction order' },
  r2: { zh: 'R²', en: 'R²' },
  EaKJ: { zh: '活化能 (kJ/mol)', en: 'Activation energy (kJ/mol)' },
  lambda: { zh: '摩尔电导率', en: 'Molar conductivity' },
  alpha: { zh: '解离度 / 抑制因子 α', en: 'Degree of dissociation / α' },
  K: { zh: '平衡常数 K', en: 'Equilibrium constant K' },
  eutecticC: { zh: '低共熔温度 (°C)', en: 'Eutectic temperature (°C)' },
  xA: { zh: '摩尔分数 x', en: 'Mole fraction x' },
  points: { zh: '数据点', en: 'Data points' },

  /* --- Uncertainty and statistics. --- */
  unc: { zh: '标准不确定度', en: 'Standard uncertainty' },
  seriesA: { zh: '数据组 A', en: 'Series A' },
  seriesB: { zh: '数据组 B', en: 'Series B' },
  confidence: { zh: '置信水平 (%)', en: 'Confidence level (%)' },
  sd: { zh: '标准差 s', en: 'Standard deviation s' },
  k: { zh: 'k', en: 'k' },

  /* --- The titration table. --- */
  rowsText: { zh: '滴定数据', en: 'Titration data' },
  initialVolumeMl: { zh: '滴定前体积 (mL)', en: 'Initial volume (mL)' },

  /* --- v1.6 In Vivo dosing & bio additions. --- */
  doseMgKg: { zh: '给药剂量 (mg/kg)', en: 'Dose (mg/kg)' },
  weightG: { zh: '动物体重 (g)', en: 'Animal weight (g)' },
  doseVolumeUl: { zh: '单只给药体积 (µL)', en: 'Dose volume (µL)' },
  animalCount: { zh: '动物只数', en: 'Animal count' },
  overagePct: { zh: '配制余量 (%)', en: 'Overage (%)' },
  dmsoPct: { zh: 'DMSO 占比 (%)', en: 'DMSO (%)' },
  peg300Pct: { zh: 'PEG300 占比 (%)', en: 'PEG300 (%)' },
  tween80Pct: { zh: 'Tween-80 占比 (%)', en: 'Tween-80 (%)' },
  vectorBp: { zh: '载体长度 (bp)', en: 'Vector length (bp)' },
  insertBp: { zh: '插入片段长度 (bp)', en: 'Insert length (bp)' },
  vectorNg: { zh: '载体质量 (ng)', en: 'Vector mass (ng)' },
  liveCount: { zh: '活细胞计数', en: 'Live cells counted' },
  deadCount: { zh: '死细胞计数', en: 'Dead cells counted' },
  squares: { zh: '计数大格数', en: 'Squares counted' },
  weight: { zh: '回归权重', en: 'Regression weight' },

  /* --- v1.7 HPLC method transfer, Primer Tm, Stoichiometry & Pipette Rack --- */
  L1: { zh: '原柱长 L₁ (mm)', en: 'Original length L₁ (mm)' },
  dc1: { zh: '原柱内径 dc₁ (mm)', en: 'Original column ID dc₁ (mm)' },
  dp1: { zh: '原柱粒径 dp₁ (µm)', en: 'Original particle size dp₁ (µm)' },
  L2: { zh: '目标柱长 L₂ (mm)', en: 'Target length L₂ (mm)' },
  dc2: { zh: '目标柱内径 dc₂ (mm)', en: 'Target column ID dc₂ (mm)' },
  dp2: { zh: '目标柱粒径 dp₂ (µm)', en: 'Target particle size dp₂ (µm)' },
  F1: { zh: '原流速 F₁ (mL/min)', en: 'Original flow F₁ (mL/min)' },
  F2: { zh: '目标流速 F₂ (mL/min)', en: 'Target flow F₂ (mL/min)' },
  vinj1: { zh: '原进样体积 (µL)', en: 'Original injection volume (µL)' },
  runTime1: { zh: '原运行时间 (min)', en: 'Original run time (min)' },
  dwell1: { zh: '原延迟体积 (mL)', en: 'Original dwell volume (mL)' },
  dwell2: { zh: '目标延迟体积 (mL)', en: 'Target dwell volume (mL)' },
  gradientSteps: { zh: '梯度洗脱表', en: 'Gradient steps' },
  lDp1: { zh: '原柱 L/dp', en: 'Original L/dp' },
  lDp2: { zh: '目标柱 L/dp', en: 'Target L/dp' },
  lDpChangePct: { zh: 'L/dp 变化率 (%)', en: 'L/dp change (%)' },
  usp621Pass: { zh: 'USP <621> 判定', en: 'USP <621> pass' },
  scaledF2: { zh: '几何缩放流速 F₂ (mL/min)', en: 'Scaled flow F₂ (mL/min)' },
  vinj2: { zh: '目标进样体积 (µL)', en: 'Target injection volume (µL)' },
  timeScale: { zh: '时间缩放系数', en: 'Time scale factor' },
  effectiveRunTime1: { zh: '原有效运行时间 (min)', en: 'Original effective run time (min)' },
  effectiveRunTime2: { zh: '目标有效运行时间 (min)', en: 'Scaled effective run time (min)' },
  pressureRatio: { zh: '背压比 P₂/P₁', en: 'Backpressure ratio P₂/P₁' },
  highPressureWarning: { zh: '高压提示', en: 'High pressure warning' },
  solventSavedMl: { zh: '节省溶剂 (mL)', en: 'Solvent saved (mL)' },
  solventSavedPct: { zh: '节省溶剂比例 (%)', en: 'Solvent saved (%)' },
  speedupFactor: { zh: '提速倍数', en: 'Speedup factor' },
  dwellDeltaMin: { zh: '延迟时间差 Δt (min)', en: 'Dwell offset Δt (min)' },
  forward: { zh: '上游引物', en: 'Forward primer' },
  reverse: { zh: '下游引物', en: 'Reverse primer' },
  oligoConcNm: { zh: '引物浓度 (nM)', en: 'Oligo concentration (nM)' },
  naMm: { zh: 'Na⁺ 浓度 (mM)', en: 'Na⁺ concentration (mM)' },
  taTaqC: { zh: 'Taq 推荐退火温度 (°C)', en: 'Taq annealing temp (°C)' },
  taHighFidelityC: { zh: '高保真酶推荐退火温度 (°C)', en: 'High-fidelity annealing temp (°C)' },
  deltaTmC: { zh: '引物对 |ΔTm| (°C)', en: 'Primer pair |ΔTm| (°C)' },
  mismatchWarning: { zh: 'Tm 差异提醒', en: 'Tm mismatch warning' },
  scale: { zh: '反应放大倍数', en: 'Reaction scale' },
  reagents: { zh: '其余试剂', en: 'Reagents' },
  product: { zh: '目标产物', en: 'Target product' },
  activePipettes: { zh: '可用移液器组合', en: 'Active pipette rack' },
  worked: { zh: '计算过程', en: 'Worked steps' },

  /* --- v1.8 Protein parameters & qPCR --- */
  reduced: { zh: '半胱氨酸还原态', en: 'Reduced cysteines' },
  targetEff: { zh: '目的基因扩增因子 (E)', en: 'Target amplification factor (E)' },
  refEff: { zh: '内参基因扩增因子 (E)', en: 'Reference amplification factor (E)' },
  controlTargetCt: { zh: '对照组目的基因 Ct', en: 'Control target Ct' },
  controlRefCt: { zh: '对照组内参基因 Ct', en: 'Control reference Ct' },
  samples: { zh: '实验组样本', en: 'Experimental samples' },

  /* --- v1.9 Gibson assembly & SDS-PAGE gel casting --- */
  kit: { zh: '组装试剂盒', en: 'Assembly kit' },
  totalVolumeUl: { zh: '反应总体积 (µL)', en: 'Total reaction volume (µL)' },
  vectorLengthBp: { zh: '载体长度 (bp)', en: 'Vector length (bp)' },
  vectorConcNgUl: { zh: '载体浓度 (ng/µL)', en: 'Vector concentration (ng/µL)' },
  vectorPmol: { zh: '目标载体用量 (pmol)', en: 'Target vector amount (pmol)' },
  inserts: { zh: '插入片段', en: 'Insert fragments' },
  resolvingPct: { zh: '分离胶浓度 (%T)', en: 'Resolving gel (%T)' },
  resolvingVolumeMl: { zh: '分离胶体积 (mL)', en: 'Resolving volume (mL)' },
  stackingPct: { zh: '浓缩胶浓度 (%T)', en: 'Stacking gel (%T)' },
  stackingVolumeMl: { zh: '浓缩胶体积 (mL)', en: 'Stacking volume (mL)' },
  gelCount: { zh: '配胶数量 (块)', en: 'Number of gels' },
  acrylamideStockPct: { zh: '丙烯酰胺母液浓度 (%)', en: 'Acrylamide/Bis stock (%)' },

  /* --- v2.0 Workflow & Enzyme Inhibition --- */
  presetId: { zh: '流程模板', en: 'Protocol preset' },
  scaleFactor: { zh: '整链缩放倍数', en: 'Chain scale factor' },
  totalSteps: { zh: '流程总步数', en: 'Total workflow steps' },
  failedCount: { zh: '失败步骤数', en: 'Failed steps' },
  bestModel: { zh: 'AICc 最优抑制模型', en: 'Best AICc inhibition model' },
  selectedModel: { zh: '所选抑制模型', en: 'Selected inhibition model' },
  mergedBenchSteps: { zh: '合并操作步骤', en: 'Merged bench steps' },
  ki: { zh: '抑制常数 Ki', en: 'Inhibition constant Ki' },
  ic50: { zh: '半数抑制浓度 IC50', en: 'IC50' },
  substrate: { zh: '底物浓度 [S]', en: 'Substrate [S]' },
  inhibitor: { zh: '抑制剂浓度 [I]', en: 'Inhibitor [I]' },
  aicc: { zh: 'AICc 准则值', en: 'AICc' },
  akaikeWeight: { zh: 'Akaike 权重', en: 'Akaike weight' },
  inhText: { zh: '抑制动力学数据表', en: 'Inhibition data table' },

  /* --- v3.0 Lab Equalizer, Master Mix & Ionic Strength --- */
  ions: { zh: '离子组成列表', en: 'Ion species' },
  perReaction: { zh: '单反应配方', en: 'Per-reaction mix' },
  targetVolumeUl: { zh: '目标终体积 (µL)', en: 'Target volume (µL)' },
  minPipetteUl: { zh: '最小移液量 (µL)', en: 'Min pipette (µL)' },
  plateFormat: { zh: '孔板规格', en: 'Plate format' },
};


/**
 * The label for a field, in the given locale.
 *
 * Falls back to the raw key so a new field is visible in the report rather
 * than silently absent — see the note above.
 */
export function fieldLabel(key, locale = 'zh') {
  const entry = COMMON[key];
  if (!entry) return key;
  return locale === 'zh' ? entry.zh : entry.en;
}

/** Every key this module knows a label for. Used by the coverage test. */
/** @internal */
export const LABELLED_KEYS = Object.keys(COMMON);

/**
 * Keys whose correct label *is* the key.
 *
 * `pKa` is the name of the quantity in both languages — there is no Chinese
 * word for it, and inventing one would be worse than the symbol. The coverage
 * test asserts a label differs from its key, because a label identical to the
 * key is usually the fallback wearing a costume; these are the legitimate
 * exceptions, listed here so the rule stays strict for everything else.
 *
 * `k` is the interesting member of this set: it is written by **two** tabs with
 * different meanings — the rate constant in the kinetics fit and the rotor's k
 * factor in the centrifuge calculation — and one key can only carry one label.
 * Both are conventionally written `k`, and the printed report puts the record's
 * kind directly above the field, so the symbol is legible in both contexts and
 * a single spelled-out label would be wrong in one of them.
 */
/** @internal */
export const SYMBOL_KEYS = new Set(['pKa', 'pka', 'ph', 'poh', 'a260', 'a280', 'e0', 'n', 'q', 'k']);

/*
 * `n` is in the set above for the same reason as `k`, and more sharply: four
 * tabs write it and it means something different in each.
 *
 *   electro      the electrons transferred in the half reaction
 *   reagent      the equivalents per formula unit
 *   stats        the number of replicates
 *   analytical   the number of blank readings
 *
 * The label used to read 「电子数 n」, which was right for one of the four and
 * wrong for the other three — a statistics record headed 电子数. All four are
 * conventionally written `n`, and the record's kind sits directly above the
 * field in the printed report, so the symbol says the right thing in every
 * context where a spelled-out name cannot.
 */
