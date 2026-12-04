---
"@carouseldeck/core": patch
"@carouseldeck/react": patch
"@carouseldeck/react-18": patch
---

A looping deck that mounts after the user has scrolled its server HTML now keeps the slide the user scrolled to, and calls `onIndexChange` with it, as a deck without loop already did. Before, it moved back to its `defaultIndex` or `index` when it mounted. This happens when an app loads the deck's code only once the deck nears the viewport. A looping deck with an effect that stacks its slides, such as fade, still starts at its `defaultIndex`, as scrolling its server HTML shows no other slide.
