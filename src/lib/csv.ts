/**
 * Small RFC 4180 CSV parser (no dependency). Handles:
 * quoted fields, escaped quotes (""), commas/newlines inside quotes, CRLF/LF/CR,
 * a UTF-8 BOM (Excel), blank lines, and comma/semicolon/tab delimiters (auto-detected).
 */

export type ParsedCsv = { headers: string[]; rows: string[][]; delimiter: string };

export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvParseError";
  }
}

export const CSV_LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 5000 } as const;

/** Pick the delimiter that occurs most often (outside quotes) in the header line. */
function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === "\n" || ch === "\r")) break;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? best : ",";
}

export function parseCsv(input: string, options: { maxRows?: number } = {}): ParsedCsv {
  const maxRows = options.maxRows ?? CSV_LIMITS.maxRows;
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  if (!text.trim()) throw new CsvParseError("The file is empty.");

  const delimiter = detectDelimiter(text);
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let quoteStartLine = 0;

  const endRecord = () => {
    record.push(field);
    field = "";
    // Skip fully blank lines.
    if (!(record.length === 1 && record[0].trim() === "")) records.push(record);
    record = [];
    if (records.length > maxRows + 1) {
      throw new CsvParseError(`The file has more than ${maxRows.toLocaleString("en-US")} rows. Split it into smaller files.`);
    }
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
    } else if (ch === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
      quoteStartLine = line;
    } else if (ch === delimiter) {
      record.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      line++;
      endRecord();
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new CsvParseError(`Unclosed quote starting on line ${quoteStartLine}.`);
  if (field !== "" || record.length > 0) endRecord();

  const [rawHeaders, ...rows] = records;
  if (!rawHeaders) throw new CsvParseError("The file is empty.");
  const headers = rawHeaders.map((h, i) => h.trim() || `Column ${i + 1}`);
  if (rows.length === 0) throw new CsvParseError("The file has a header row but no data rows.");
  return { headers, rows, delimiter };
}
