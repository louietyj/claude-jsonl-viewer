`AnthrosevkaMono-Regular.woff2` is [Anthrosevka Mono](https://github.com/nanxstats/anthrosevka) v0.4.0, cut from 1.3 MB to 72 KB: Latin, Greek, Cyrillic, punctuation, arrows, maths, box drawing and symbols, without ligatures. SIL Open Font License, in `LICENSE`.

```bash
pyftsubset AnthrosevkaMono-Regular.ttf --flavor=woff2 --layout-features=kern,mark,mkmk,ccmp,locl \
  --unicodes=U+0020-007E,U+00A0-024F,U+0370-03FF,U+0400-04FF,U+2000-206F,U+20A0-20BF,U+2100-214F,U+2190-21FF,U+2200-22FF,U+2300-23FF,U+2500-25FF,U+2600-26FF,U+2700-27BF,U+2B00-2BFF \
  --output-file=AnthrosevkaMono-Regular.woff2
```
