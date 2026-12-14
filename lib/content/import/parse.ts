/** CSV/TSV parser for the small, curated source snapshots used by the import step. */
export function parseDelimited(input: string, separator: ',' | '\t'): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const text = input.replace(/^\uFEFF/u, '');
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else if (quoted || field === '') quoted = !quoted;
      else throw new Error(`Unexpected quote at character ${i}`);
    } else if (char === separator && !quoted) {
      row.push(field); field = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new Error('Unclosed quoted field');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows;
  if (!header?.length || header.some(value => !value.trim()) || new Set(header).size !== header.length) throw new Error('Missing or duplicate delimited header');
  return data.map((values, index) => {
    if (values.length !== header.length) throw new Error(`Row ${index + 2}: expected ${header.length} columns, got ${values.length}`);
    return Object.fromEntries(header.map((key, column) => [key, values[column]]));
  });
}
