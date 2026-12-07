---
"@carouseldeck/core": patch
"@carouseldeck/react": patch
"@carouseldeck/react-18": patch
---

In Safari, a deck without loop whose viewport has inline padding now rests on its `defaultIndex` or `index` when it mounts on server HTML the user has not scrolled. Before, it moved to slide 0 and called `onIndexChange(0)` (#389).
