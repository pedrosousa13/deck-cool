---
"@carouseldeck/core": patch
"@carouseldeck/react": patch
"@carouseldeck/react-18": patch
---

A deck that mounts after the user has scrolled its server HTML now keeps the slide the user scrolled to, and calls `onIndexChange` with it. Before, a deck with a `defaultIndex` or `index` above 0 moved back to that slide when it mounted. This happens when an app loads the deck's code only once the deck nears the viewport. A looping deck still moves to its starting slide when it mounts.
