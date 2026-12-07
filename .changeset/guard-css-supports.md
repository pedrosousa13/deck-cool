---
"@carouseldeck/core": patch
"@carouseldeck/react": patch
"@carouseldeck/react-18": patch
---

A deck mounts where there is no `CSS` global, as in jsdom. 1.5.7 called `CSS.supports` on mount for a deck whose `defaultIndex` is above 0, so a jsdom test that rendered one threw.
