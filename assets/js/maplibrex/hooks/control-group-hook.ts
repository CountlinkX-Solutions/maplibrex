/**
 * ControlGroupHook - Hook for the ControlGroup component
 *
 * Shows the component's slot (its `#<id>-content` element) as one map
 * control, laid out vertically or horizontally, through the shared control
 * lifecycle (hooks/map-control-hook.ts) and a `ContentControl`
 * (core/content-control.ts): the slot itself moves onto the map, and
 * LiveView keeps patching it there. A new `class` or `orientation` applies to
 * the control's container in place, and a new `position` moves the control.
 */

import type { ControlGroupConfig } from '../types';
import { ContentControl, classNames, renderedChild } from '../core/content-control';
import type { ManagedControlConfig } from '../core/managed-control';
import { createControlHook } from './map-control-hook';

type Config = ControlGroupConfig & ManagedControlConfig;

/** The class names of the group's container: the orientation's and the component's `class`. */
function classesOf(config: Config): string[] {
  return [`control-group-${config.orientation || 'vertical'}`, ...classNames(config.className)];
}

const renderedContent = (el: HTMLElement, id: string) => renderedChild(el, `${id}-content`);

export const ControlGroupHook = createControlHook<Config, ContentControl>({
  name: 'control group',
  defaultPosition: 'top-right',
  behaviour: (hook) => ({
    create(config) {
      const content = renderedContent(hook.el, config.id);
      if (!content) throw new Error(`Content element not found for control group "${config.id}"`);
      return new ContentControl(content, hook.el, classesOf(config));
    },
    update(control, next) {
      control.setClasses(classesOf(next));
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
