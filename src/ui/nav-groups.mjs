/**
 * Navigation domain groups for the 24 workbench tabs.
 *
 * Groups keep the 24-item desktop rail scannable and power the topbar
 * breadcrumb without altering `NavOrderContext` user reordering.
 */

export const NAV_GROUPS = [
  { id: 'prep', varName: '--grp-prep', tabs: ['weigh', 'dilute', 'buffer', 'series', 'percent', 'reagent'] },
  { id: 'analysis', varName: '--grp-analysis', tabs: ['ph', 'curve', 'spectro', 'analytical', 'uncertainty', 'stats'] },
  { id: 'phys', varName: '--grp-phys', tabs: ['reaction', 'electro', 'colligative', 'physical', 'elements', 'convert'] },
  { id: 'bio', varName: '--grp-bio', tabs: ['bio', 'kinetics'] },
  { id: 'bench', varName: '--grp-bench', tabs: ['dashboard', 'chempad', 'workflow', 'lab', 'inventory', 'timers'] },
];

const TAB_TO_GROUP = new Map();
for (const group of NAV_GROUPS) {
  for (const tabId of group.tabs) {
    TAB_TO_GROUP.set(tabId, group);
  }
}

/** Return the group descriptor `{ id, varName, tabs }` for a tab id. */
export function groupOf(tabId) {
  return TAB_TO_GROUP.get(tabId) ?? NAV_GROUPS[4];
}
