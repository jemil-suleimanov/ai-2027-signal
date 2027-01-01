// XML 1.0 Char production, including supplementary Unicode characters.
// https://www.w3.org/TR/REC-xml/#charsets
export function invalidXmlLine(text) {
  const index = text.search(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u);
  return index < 0 ? null : text.slice(0, index).split('\n').length;
}
