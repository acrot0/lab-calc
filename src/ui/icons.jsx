import { useIconWeight } from './preferences-bindings.jsx';
import { normalize } from './icon-metrics.mjs';
import { InstrumentIcons } from './assets/instrument-icons';
import { Flask } from '@phosphor-icons/react/dist/csr/Flask';
import { MathOperations } from '@phosphor-icons/react/dist/csr/MathOperations';
import { ClockCounterClockwise } from '@phosphor-icons/react/dist/csr/ClockCounterClockwise';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { Tag } from '@phosphor-icons/react/dist/csr/Tag';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { Minus } from '@phosphor-icons/react/dist/csr/Minus';
import { DotsSixVertical } from '@phosphor-icons/react/dist/csr/DotsSixVertical';
import { FolderSimple } from '@phosphor-icons/react/dist/csr/FolderSimple';
import { ArrowCounterClockwise } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { ArrowsOutSimple } from '@phosphor-icons/react/dist/csr/ArrowsOutSimple';
import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { FileXls } from '@phosphor-icons/react/dist/csr/FileXls';
import { FileText } from '@phosphor-icons/react/dist/csr/FileText';
import { FileCode } from '@phosphor-icons/react/dist/csr/FileCode';
import { UploadSimple } from '@phosphor-icons/react/dist/csr/UploadSimple';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { ShieldWarning } from '@phosphor-icons/react/dist/csr/ShieldWarning';
import { Check } from '@phosphor-icons/react/dist/csr/Check';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { Translate } from '@phosphor-icons/react/dist/csr/Translate';
import { Waves } from '@phosphor-icons/react/dist/csr/Waves';
import { Gauge } from '@phosphor-icons/react/dist/csr/Gauge';
import { Stack } from '@phosphor-icons/react/dist/csr/Stack';
import { GitBranch } from '@phosphor-icons/react/dist/csr/GitBranch';
import { TrendUp } from '@phosphor-icons/react/dist/csr/TrendUp';
import { Microscope } from '@phosphor-icons/react/dist/csr/Microscope';
import { Dna } from '@phosphor-icons/react/dist/csr/Dna';
import { Syringe } from '@phosphor-icons/react/dist/csr/Syringe';
import { Shapes } from '@phosphor-icons/react/dist/csr/Shapes';
import { DotsThreeOutline } from '@phosphor-icons/react/dist/csr/DotsThreeOutline';
import { Sidebar } from '@phosphor-icons/react/dist/csr/Sidebar';
import { CaretDoubleLeft } from '@phosphor-icons/react/dist/csr/CaretDoubleLeft';
import { Sparkle } from '@phosphor-icons/react/dist/csr/Sparkle';
import { GearSix } from '@phosphor-icons/react/dist/csr/GearSix';
import { Keyboard } from '@phosphor-icons/react/dist/csr/Keyboard';
import { CaretDown } from '@phosphor-icons/react/dist/csr/CaretDown';
import { Copy } from '@phosphor-icons/react/dist/csr/Copy';

export const ICON_SIZE = {
  inline: 14,
  control: 16,
  display: 20,
};

function styled(Icon, key) {
  return function StyledIcon({ size = ICON_SIZE.control, weight: weightProp = undefined, ...rest }) {
    const preferred = useIconWeight();
    return <Icon size={size} weight={weightProp ?? preferred} viewBox={normalize(key) ?? undefined} {...rest} />;
  };
}

export const Icons = {
  ...InstrumentIcons,
  calc: styled(MathOperations, 'calc'),
  icons: styled(Shapes, 'icons'),
  more: styled(DotsThreeOutline, 'more'),
  expandNav: styled(Sidebar, 'expandNav'),
  collapseNav: styled(CaretDoubleLeft, 'collapseNav'),
  settings: styled(GearSix, 'settings'),
  caret: styled(CaretDown, 'caret'),
  shortcuts: styled(Keyboard, 'shortcuts'),
  history: styled(ClockCounterClockwise, 'history'),
  search: styled(MagnifyingGlass, 'search'),
  remove: styled(Trash, 'remove'),
  replay: styled(ArrowCounterClockwise, 'replay'),
  scale: styled(ArrowsOutSimple, 'scale'),
  meta: styled(Tag, 'meta'),
  add: styled(Plus, 'add'),
  subtract: styled(Minus, 'subtract'),
  drag: styled(DotsSixVertical, 'drag'),
  group: styled(FolderSimple, 'group'),
  download: styled(DownloadSimple, 'download'),
  csv: styled(FileXls, 'csv'),
  markdown: styled(FileText, 'markdown'),
  json: styled(FileCode, 'json'),
  upload: styled(UploadSimple, 'upload'),
  warning: styled(Warning, 'warning'),
  notice: styled(ShieldWarning, 'notice'),
  check: styled(Check, 'check'),
  close: styled(X, 'close'),
  language: styled(Translate, 'language'),
  copy: styled(Copy, 'copy'),
  waves: styled(Waves, 'waves'),
  gauge: styled(Gauge, 'gauge'),
  layers: styled(Stack, 'layers'),
  branch: styled(GitBranch, 'branch'),
  trend: styled(TrendUp, 'trend'),
  microscope: styled(Microscope, 'microscope'),
  dna: styled(Dna, 'dna'),
  syringe: styled(Syringe, 'syringe'),
  beaker: styled(Flask, 'beaker'),
  example: styled(Sparkle, 'example'),
};
