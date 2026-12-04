/**
 * ControlHook - Hook for the generic Control component
 *
 * Shows the component's slot (its `#<id>-content` element) as a map control,
 * through the shared control lifecycle (hooks/map-control-hook.ts) and a
 * `ContentControl` (core/content-control.ts): the slot itself moves onto the
 * map, and LiveView keeps patching it there. A new `class` applies to the
 * control's container in place, and a new `position` moves the control.
 */

import type { ControlConfig } from '../types';
import { ContentControl, classNames, renderedChild } from '../core/content-control';
import type { ManagedControlConfig } from '../core/managed-control';
import { createControlHook } from './map-control-hook';

type Config = ControlConfig & ManagedControlConfig;

const renderedContent = (el: HTMLElement, id: string) => renderedChild(el, `${id}-content`);

export const ControlHook = createControlHook<Config, ContentControl>({
  name: 'control',
  defaultPosition: 'top-right',
  behaviour: (hook) => ({
    create(config) {
      const content = renderedContent(hook.el, config.id);
      if (!content) throw new Error(`Content element not found for control "${config.id}"`);
      return new ContentControl(content, hook.el, classNames(config.className));
    },
    update(control, next) {
      control.setClasses(classNames(next.className));
    }
  }),
  // LiveView patches the content where it rendered it, which keeps the focus in it (#212).
  beforeUpdate(_hook, control) {
    control?.hold();
  },
  // LiveView renders the content back into the component's element.
  afterUpdate(hook, control, config) {
    const rendered = renderedContent(hook.el, config.id);
    if (control && rendered) control.attach(rendered);
  }
});
