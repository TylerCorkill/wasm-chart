# Test font

`WcTest-Regular.woff2` is a subset of Noto Sans Regular (U+0020 to U+007E), used by
`packages/api/tests/browser/text.spec.ts` to check that a font loaded late changes text widths
(WART-17). It is loaded under the family name `WcTest` with `new FontFace('WcTest', url)`.

Noto Sans is licensed under the SIL Open Font License 1.1, copied in `OFL.txt` (Copyright 2022 The
Noto Project Authors).

## How it was made

Source: the official Noto Sans release of the notofonts project,
`https://github.com/notofonts/latin-greek-cyrillic/releases/download/NotoSans-v2.015/NotoSans-v2.015.zip`,
file `NotoSans/unhinted/ttf/NotoSans-Regular.ttf` (and the zip's `OFL.txt`).

```sh
pip install fonttools brotli
pyftsubset NotoSans-Regular.ttf --unicodes=U+0020-007E --flavor=woff2 \
  --layout-features= --no-hinting --desubroutinize \
  --output-file=WcTest-Regular.woff2
```

Only the subset and `OFL.txt` are committed; there is no build step.
