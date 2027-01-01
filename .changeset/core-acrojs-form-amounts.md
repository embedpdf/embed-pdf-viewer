---
'@embedpdf/core-acrojs': minor
---

Read and write amounts in form scripts as Acrobat does, so totals in the European styles are right.

- **Separators.** `AFNumber_Format`, `AFPercent_Format` and their keystroke checks follow every separator style: `1,234.56`, `1234.56`, `1.234,56`, `1234,56` and `1'234.56`. An amount typed with a decimal comma was read wrong, and added up wrong. A field now holds the plain number (`1234.5`) and shows it in its style.
- **Negative amounts.** All negative styles are drawn, with the currency where Acrobat puts it. The red of a negative amount isn't drawn, so it keeps its minus sign.
- **Numbers.** `field.value` is a number when the field holds one, so `a.value + b.value` adds up. It gave the two texts after each other. An empty field is an empty string, no longer `null`.
- **Sums.** `AFSimple_Calculate` rounds to six decimals, so `19.99 + 5.01` is `25`.
- **Time.** One script may run for 1 second, up from 50 milliseconds, and all the scripts of one change for 2 seconds. Large forms went over the old limit.
- **New exports.** `ScriptFieldChange`, `ScriptVmInput` and `ScriptOfField`. Diagnostics and errors say which `field` and which `script` they are about, and a write a field can't take is reported as `'field-write-refused'`.
