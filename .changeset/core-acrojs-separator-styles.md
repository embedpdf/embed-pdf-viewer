---
'@embedpdf/core-acrojs': patch
---

`AFNumber_Format` and `AFPercent_Format` write a number with the separators of its style: `1.234,56` for style 2, `1234,56` for style 3 and `1'234.56` for style 4. `AFPercent_Format` now groups thousands, so 12.5 under style 0 is `1,250.00%`. An amount typed with a decimal comma, such as `1234,56`, was shown as `123,456.00`. `AFSimple_Calculate` reads a decimal comma too, so `1,5` and `2,5` add up to `4`.
