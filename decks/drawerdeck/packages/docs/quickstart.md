---
title: Quickstart
description: 'A minimal drawerdeck drawer: Drawer.Root, Trigger, Popup, Viewport and Panel, with a Handle, Title and Close, from the 0.1.0 API.'
---

<!-- demo:example-quickstart -->

```tsx
import * as Drawer from '@drawerdeck/react';

export function Settings() {
  return (
    <Drawer.Root>
      <Drawer.Trigger>Open</Drawer.Trigger>
      <Drawer.Popup>
        <Drawer.Backdrop />
        <Drawer.Viewport>
          <Drawer.Panel>
            <Drawer.Handle />
            <Drawer.Title>Settings</Drawer.Title>
            <Drawer.Content>…</Drawer.Content>
            <Drawer.Close>Done</Drawer.Close>
          </Drawer.Panel>
        </Drawer.Viewport>
      </Drawer.Popup>
    </Drawer.Root>
  );
}
```

With no `snapPoints`, the drawer has one open point: the panel shown at its
content height, capped by its own CSS `max-height`. `Drawer.Popup` renders
the `<dialog>` on the top layer, so it needs no portal.

The demo above is live. Drag or scroll it between half and full, and close it with Escape, an
outside press or Done.

The story is [`Drawer / Basic Use`](https://github.com/pedrosousa13/deck-cool/blob/main/decks/drawerdeck/apps/storybook/stories/drawer.stories.tsx).
