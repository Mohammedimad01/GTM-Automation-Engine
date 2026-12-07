import { describe, expect, it } from "vitest";

import { parseCsv } from "@/lib/csv";
import { autoMapColumns, mappingProblems } from "@/lib/import/fields";
import { validateRows } from "@/lib/import/validate-rows";

describe("autoMapColumns", () => {
  it("maps common header spellings", () => {
    const headers = ["E-mail Address", "First Name", "Last Name", "Job Title", "Company Name", "Website", "Industry", "# Employees", "Person Linkedin Url", "Lead Status"];
    expect(autoMapColumns(headers)).toEqual({
      email: 0,
      firstName: 1,
      lastName: 2,
      jobTitle: 3,
      companyName: 4,
      companyWebsite: 5,
      companyIndustry: 6,
      companyEmployees: 7,
      linkedinUrl: 8,
      status: 9,
    });
  });

  it("uses a Name column when there are no first/last columns", () => {
    expect(autoMapColumns(["Name", "Email"])).toEqual({ fullName: 0, email: 1 });
  });
});

describe("mappingProblems", () => {
  it("requires an identity field and one field per column", () => {
    expect(mappingProblems({ jobTitle: 0 }, 2)[0]).toMatch(/at least one/);
    expect(mappingProblems({ email: 0, firstName: 0 }, 2)).toContain("Each CSV column can only be mapped to one field.");
    expect(mappingProblems({ email: 5 }, 2)[0]).toMatch(/doesn't exist/);
    expect(mappingProblems({ email: 0 }, 2)).toEqual([]);
  });
});

describe("validateRows", () => {
  const csv = parseCsv(
    [
      "Name,Email,Company,Website,Employees,Status,LinkedIn",
      "Jane Doe,JANE@Acme.example,Acme,www.acme.example,1200,Meeting booked,",
      "Bob,not-an-email,,,,,",
      ",,,,,,",
      "Carla Diaz,carla@globex.example,Globex,not a url,51-200,hot,",
      ",,,acme.example,,,linkedin.com/in/someone",
    ].join("\n"),
  );
  const rows = validateRows(csv, autoMapColumns(csv.headers));

  it("normalizes a valid row and derives the company domain from the website", () => {
    expect(rows[0]).toMatchObject({
      rowNumber: 2,
      errors: [],
      dedupeKey: "email:jane@acme.example",
      lead: { firstName: "Jane", lastName: "Doe", email: "jane@acme.example", status: "meeting_booked" },
      company: { key: "domain:acme.example", name: "Acme", domain: "acme.example", employeeCount: 1200 },
    });
  });

  it("reports invalid fields with the file's line number", () => {
    expect(rows[1].rowNumber).toBe(3);
    expect(rows[1].lead).toBeNull();
    expect(rows[1].errors).toEqual(["Email: Enter a valid email address"]);
  });

  it("rejects rows with no identity", () => {
    expect(rows[2].errors).toEqual(["Missing identity: provide an email, LinkedIn URL or name"]);
  });

  it("warns (doesn't fail) on bad company data, but fails on an unknown status", () => {
    expect(rows[3].warnings).toEqual([
      'Company website "not a url" is not a valid URL and was ignored',
      'Employee count "51-200" is not a whole number and was ignored',
    ]);
    expect(rows[3].errors).toEqual(['Status: "hot" is not a valid status']);
    expect(rows[3].company).toMatchObject({ key: "name:globex", domain: null, employeeCount: null });
  });

  it("uses LinkedIn as the duplicate key when there is no email; company name falls back to domain", () => {
    expect(rows[4]).toMatchObject({ errors: [], dedupeKey: "linkedin:https://linkedin.com/in/someone", company: { name: "acme.example" } });
  });

  it("flags rows with extra columns", () => {
    const bad = parseCsv("email,name\na@x.io,Ann,EXTRA");
    expect(validateRows(bad, { email: 0 })[0].errors[0]).toMatch(/3 columns but the header has 2/);
  });
});
