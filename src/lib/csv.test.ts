import { describe, expect, it } from "vitest";

import { CsvParseError, parseCsv } from "@/lib/csv";

describe("parseCsv", () => {
  it("parses a simple file", () => {
    expect(parseCsv("email,name\na@x.io,Ann\nb@x.io,Bob\n")).toEqual({
      headers: ["email", "name"],
      rows: [["a@x.io", "Ann"], ["b@x.io", "Bob"]],
      delimiter: ",",
    });
  });

  it("handles quotes, escaped quotes, delimiters and newlines inside quotes, CRLF and BOM", () => {
    const csv = '﻿name,notes\r\n"Doe, Jane","She said ""hi""\nthen left"\r\n';
    expect(parseCsv(csv).rows).toEqual([["Doe, Jane", 'She said "hi"\nthen left']]);
  });

  it("detects semicolon and tab delimiters (European Excel exports)", () => {
    expect(parseCsv("email;name\na@x.io;Ann").rows).toEqual([["a@x.io", "Ann"]]);
    expect(parseCsv("email\tname\na@x.io\tAnn").delimiter).toBe("\t");
  });

  it("skips blank lines and names empty headers", () => {
    const parsed = parseCsv("email,\n\na@x.io,1\n\n");
    expect(parsed.headers).toEqual(["email", "Column 2"]);
    expect(parsed.rows).toHaveLength(1);
  });

  it("keeps a last row without trailing newline, including an empty last cell", () => {
    expect(parseCsv("a,b\n1,").rows).toEqual([["1", ""]]);
  });

  it("reports clear errors", () => {
    expect(() => parseCsv("")).toThrow(CsvParseError);
    expect(() => parseCsv("email,name\n")).toThrow(/no data rows/);
    expect(() => parseCsv('email\n"unclosed')).toThrow(/Unclosed quote starting on line 2/);
    expect(() => parseCsv("a\n1\n2\n3", { maxRows: 2 })).toThrow(/more than 2 rows/);
  });
});
