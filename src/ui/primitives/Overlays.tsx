import React from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { Tooltip } from '@base-ui/react/tooltip';
import { Tabs } from '@base-ui/react/tabs';
import { Menu } from '@base-ui/react/menu';

/* ==========================================================================
   AppDialog — Accessible Modal Dialog (Portal + Backdrop + Escape + Focus Trap)
   ========================================================================== */

export interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  trigger?: React.ReactElement;
  closeLabel?: string;
  className?: string;
  children: React.ReactNode;
}

export function AppDialog({
  open,
  onOpenChange,
  title,
  description,
  trigger,
  closeLabel = 'Close',
  className = '',
  children,
}: AppDialogProps): React.ReactElement {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      {trigger && <Dialog.Trigger render={trigger} />}
      <Dialog.Portal>
        <Dialog.Backdrop className="lc-dialog-backdrop" />
        <Dialog.Popup className={`lc-dialog-popup${className ? ` ${className}` : ''}`}>
          <div className="lc-dialog-head">
            <div>
              <Dialog.Title className="lc-dialog-title">{title}</Dialog.Title>
              {description && (
                <Dialog.Description className="lc-dialog-desc">{description}</Dialog.Description>
              )}
            </div>
            <Dialog.Close className="lc-btn lc-btn--ghost lc-btn--icon" aria-label={closeLabel}>
              <span aria-hidden="true">×</span>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/* ==========================================================================
   AppPopover — Floating Surface with Auto-Flip Positioning
   ========================================================================== */

export interface AppPopoverProps {
  trigger: React.ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
  children: React.ReactNode;
}

export function AppPopover({
  trigger,
  open,
  onOpenChange,
  side = 'bottom',
  align = 'end',
  sideOffset = 6,
  className = '',
  children,
}: AppPopoverProps): React.ReactElement {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          className="lc-popover-positioner"
        >
          <Popover.Popup className={`lc-popover-popup${className ? ` ${className}` : ''}`}>
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ==========================================================================
   AppTooltip — Delayed Accessible Hint
   ========================================================================== */

export const AppTooltipProvider = Tooltip.Provider;

export interface AppTooltipProps {
  content: React.ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  sideOffset?: number;
  children: React.ReactElement;
}

export function AppTooltip({
  content,
  side = 'top',
  sideOffset = 6,
  children,
}: AppTooltipProps): React.ReactElement {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner side={side} sideOffset={sideOffset} className="lc-tooltip-positioner">
          <Tooltip.Popup className="lc-tooltip-popup">{content}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/* ==========================================================================
   AppTabs — Animated Indicator Tabs
   ========================================================================== */

export interface AppTabItem {
  readonly value: string;
  readonly label: React.ReactNode;
  readonly disabled?: boolean;
  readonly content: React.ReactNode;
}

export interface AppTabsProps {
  value: string;
  onValueChange: (value: string) => void;
  items: readonly AppTabItem[];
  className?: string;
  ariaLabel?: string;
}

export function AppTabs({
  value,
  onValueChange,
  items,
  className = '',
  ariaLabel,
}: AppTabsProps): React.ReactElement {
  return (
    <Tabs.Root
      value={value}
      onValueChange={(next) => onValueChange(String(next))}
      className={className}
    >
      <Tabs.List className="lc-tabs-list" aria-label={ariaLabel}>
        {items.map((item) => (
          <Tabs.Tab
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className="lc-tabs-trigger"
          >
            {item.label}
          </Tabs.Tab>
        ))}
        <Tabs.Indicator className="lc-tabs-indicator" />
      </Tabs.List>
      {items.map((item) => (
        <Tabs.Panel key={item.value} value={item.value} className="lc-tabs-panel">
          {item.content}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

/* ==========================================================================
   AppMenu — Keyboard-Navigable Action Menu
   ========================================================================== */

export interface AppMenuAction {
  readonly id: string;
  readonly label: React.ReactNode;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface AppMenuProps {
  trigger: React.ReactElement;
  items: readonly AppMenuAction[];
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  className?: string;
}

export function AppMenu({
  trigger,
  items,
  side = 'bottom',
  align = 'end',
  className = '',
}: AppMenuProps): React.ReactElement {
  return (
    <Menu.Root>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner side={side} align={align} sideOffset={6} className="lc-menu-positioner">
          <Menu.Popup className={`lc-menu-popup${className ? ` ${className}` : ''}`}>
            {items.map((item) => (
              <Menu.Item
                key={item.id}
                disabled={item.disabled}
                onClick={item.onSelect}
                className="lc-menu-item"
              >
                <span>{item.label}</span>
                {item.shortcut && <kbd>{item.shortcut}</kbd>}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
