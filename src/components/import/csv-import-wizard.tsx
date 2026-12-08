"use client";

import { useMemo, useRef, useState, type DragEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, Loader2, Upload, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiClientError, apiRequest } from "@/lib/api-client";
import { CSV_LIMITS, CsvParseError, parseCsv, type ParsedCsv } from "@/lib/csv";
import { formatNumber } from "@/lib/format";
import { IMPORT_FIELDS, autoMapColumns, mappingProblems, type ColumnMapping, type ImportField } from "@/lib/import/fields";
import type { DuplicateStrategy, ImportResponse, ImportRowResult, RowAction } from "@/lib/import/types";
import { cn } from "@/lib/utils";

type Step = "upload" | "map" | "review" | "done";
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Upload" },
  { key: "map", label: "Map columns" },
  { key: "review", label: "Review" },
  { key: "done", label: "Results" },
];

const actionMeta: Record<RowAction, { label: string; variant: "success" | "default" | "secondary" | "warning" | "destructive" }> = {
  create: { label: "New", variant: "success" },
  update: { label: "Update", variant: "default" },
  skip_existing: { label: "Already exists", variant: "secondary" },
  skip_duplicate: { label: "Duplicate in file", variant: "warning" },
  invalid: { label: "Invalid", variant: "destructive" },
};

type RowFilter = "all" | "issues" | "invalid" | "duplicates" | "ready";
const ROWS_SHOWN = 200;

export function CsvImportWizard() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState<ParsedCsv | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [strategy, setStrategy] = useState<DuplicateStrategy>("skip");
  const [preview, setPreview] = useState<ImportResponse | null>(null);
  const [result, setResult] = useState<ImportResponse | null>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<RowFilter>("all");

  const problems = useMemo(() => (csv ? mappingProblems(mapping, csv.headers.length) : []), [csv, mapping]);

  async function selectFile(selected: File | undefined) {
    setFileError(null);
    if (!selected) return;
    if (!selected.name.toLowerCase().endsWith(".csv")) return setFileError("Only .csv files are supported. In Excel, use File → Save As → CSV.");
    if (selected.size > CSV_LIMITS.maxBytes) return setFileError("The file is larger than 5 MB. Split it into smaller files.");
    try {
      const parsed = parseCsv(await selected.text());
      setFile(selected);
      setCsv(parsed);
      setMapping(autoMapColumns(parsed.headers));
      setPreview(null);
      setResult(null);
      setStep("map");
    } catch (error) {
      setFileError(error instanceof CsvParseError ? error.message : "Could not read this file.");
    }
  }

  async function send(dryRun: boolean) {
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    form.set("mapping", JSON.stringify(mapping));
    form.set("duplicateStrategy", strategy);
    form.set("dryRun", String(dryRun));
    setPending(true);
    try {
      const response = await apiRequest<ImportResponse>("/api/import/csv", { method: "POST", formData: form });
      if (dryRun) {
        setPreview(response);
        setFilter(response.summary.invalid + response.summary.skippedDuplicates > 0 ? "issues" : "all");
        setStep("review");
      } else {
        setResult(response);
        setStep("done");
        toast.success(`Imported ${formatNumber(response.summary.toCreate)} new lead${response.summary.toCreate === 1 ? "" : "s"}`);
        router.refresh();
      }
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : "Import failed");
    } finally {
      setPending(false);
    }
  }

  function reset() {
    setStep("upload");
    setFile(null);
    setCsv(null);
    setPreview(null);
    setResult(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void selectFile(e.dataTransfer.files[0]);
  };

  return (
    <div className="flex flex-col gap-6">
      <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Import steps">
        {STEPS.map((s, i) => {
          const current = STEPS.findIndex((x) => x.key === step);
          return (
            <li key={s.key} className="flex items-center gap-2">
              <span
                aria-current={i === current ? "step" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md px-2.5 py-1",
                  i === current ? "bg-primary/15 font-medium text-primary" : i < current ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <span className="tabular-nums">{i + 1}.</span> {s.label}
              </span>
              {i < STEPS.length - 1 ? <span className="text-muted-foreground/50" aria-hidden>→</span> : null}
            </li>
          );
        })}
      </ol>

      {step === "upload" ? (
        <Card>
          <CardContent>
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-14 text-center transition-colors",
                dragging ? "border-primary bg-primary/5" : "hover:bg-muted/30",
              )}
            >
              <span className="flex size-10 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <Upload className="size-5" aria-hidden />
              </span>
              <span className="text-sm font-medium">Drop a CSV file here, or click to choose</span>
              <span className="text-xs text-muted-foreground">CSV only · up to 5 MB and {formatNumber(CSV_LIMITS.maxRows)} rows · first row must be column headers</span>
              <input ref={inputRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void selectFile(e.target.files?.[0])} aria-label="CSV file" />
            </label>
            {fileError ? (
              <p role="alert" className="mt-3 flex items-center gap-2 text-sm text-destructive">
                <XCircle className="size-4" aria-hidden /> {fileError}
              </p>
            ) : null}
            <p className="mt-4 text-xs text-muted-foreground">
              Not sure about the format?{" "}
              <a href="/sample-leads.csv" download className="text-primary hover:underline">
                Download a sample CSV
              </a>
              .
            </p>
          </CardContent>
        </Card>
      ) : null}

      {step === "map" && csv && file ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileSpreadsheet className="size-4 text-primary" aria-hidden /> {file.name}
              </CardTitle>
              <CardDescription>
                {formatNumber(csv.rows.length)} rows · {csv.headers.length} columns. Columns were matched automatically; check and adjust below.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="grid gap-x-6 gap-y-3 md:grid-cols-2">
                {(["Lead", "Company"] as const).map((group) => (
                  <fieldset key={group} className="flex flex-col gap-3">
                    <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{group} fields</legend>
                    {IMPORT_FIELDS.filter((f) => f.group === group).map((f) => {
                      const index = mapping[f.key];
                      const sample = index !== undefined ? csv.rows.find((r) => r[index]?.trim())?.[index] : undefined;
                      return (
                        <div key={f.key} className="grid grid-cols-[8.5rem_1fr] items-center gap-3">
                          <label htmlFor={`map-${f.key}`} className="text-sm">
                            {f.label}
                            {"identity" in f ? <span className="text-muted-foreground"> *</span> : null}
                          </label>
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <NativeSelect
                              id={`map-${f.key}`}
                              value={index === undefined ? "" : String(index)}
                              onChange={(e) => {
                                const value = e.target.value;
                                setMapping((m) => {
                                  const next = { ...m };
                                  if (value === "") delete next[f.key as ImportField];
                                  else next[f.key as ImportField] = Number(value);
                                  return next;
                                });
                              }}
                            >
                              <option value="">Don&apos;t import</option>
                              {csv.headers.map((h, i) => (
                                <option key={i} value={i}>
                                  {h}
                                </option>
                              ))}
                            </NativeSelect>
                            {sample ? <span className="truncate text-xs text-muted-foreground">e.g. {sample}</span> : null}
                          </div>
                        </div>
                      );
                    })}
                  </fieldset>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">* At least one of these is required for every row. Companies are matched by domain (or name) and linked; existing companies are never modified.</p>

              <fieldset className="flex flex-col gap-2 border-t pt-4">
                <legend className="mb-2 text-sm font-medium">If a lead with the same email already exists</legend>
                {(
                  [
                    ["skip", "Skip it", "Keep the existing lead unchanged (recommended)."],
                    ["update", "Update it", "Fill in values from the file. Empty cells never erase existing data."],
                  ] as const
                ).map(([value, label, hint]) => (
                  <label key={value} className="flex cursor-pointer items-start gap-2 text-sm">
                    <input type="radio" name="strategy" value={value} checked={strategy === value} onChange={() => setStrategy(value)} className="mt-1 accent-[var(--primary)]" />
                    <span>
                      {label} <span className="text-muted-foreground">· {hint}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>File preview</CardTitle>
              <CardDescription>First {Math.min(5, csv.rows.length)} rows as they appear in the file.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {csv.headers.map((h, i) => (
                      <TableHead key={i}>{h}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {csv.rows.slice(0, 5).map((row, r) => (
                    <TableRow key={r}>
                      {csv.headers.map((_, c) => (
                        <TableCell key={c} className="max-w-56 truncate">
                          {row[c] ?? ""}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
            <Button variant="outline" onClick={reset} disabled={pending}>
              <ArrowLeft aria-hidden /> Choose another file
            </Button>
            <div className="flex flex-col items-end gap-1">
              {problems.map((p) => (
                <p key={p} role="alert" className="text-sm text-destructive">
                  {p}
                </p>
              ))}
              <Button onClick={() => send(true)} disabled={pending || problems.length > 0}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Validate {formatNumber(csv.rows.length)} rows
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {step === "review" && preview ? (
        <>
          <SummaryCards response={preview} />
          <RowsTable rows={preview.rows} filter={filter} onFilterChange={setFilter} />
          <div className="flex flex-col-reverse items-stretch justify-between gap-3 sm:flex-row sm:items-center">
            <Button variant="outline" onClick={() => setStep("map")} disabled={pending}>
              <ArrowLeft aria-hidden /> Back to mapping
            </Button>
            <div className="flex flex-col items-end gap-1">
              {preview.summary.toCreate + preview.summary.toUpdate === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing to import: every row is invalid, a duplicate or already exists.</p>
              ) : (
                <p className="text-sm text-muted-foreground">Invalid and duplicate rows will be skipped. Everything is saved in one transaction.</p>
              )}
              <Button onClick={() => send(false)} disabled={pending || preview.summary.toCreate + preview.summary.toUpdate === 0}>
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Import {formatNumber(preview.summary.toCreate)} new
                {preview.summary.toUpdate ? ` + update ${formatNumber(preview.summary.toUpdate)}` : ""}
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {step === "done" && result ? (
        <>
          <div role="status" className="flex items-start gap-3 rounded-lg border border-success/30 bg-success/5 p-4">
            <CheckCircle2 className="mt-0.5 size-5 text-success" aria-hidden />
            <div className="flex flex-col gap-1">
              <p className="font-medium">Import complete</p>
              <p className="text-sm text-muted-foreground">
                {formatNumber(result.summary.toCreate)} leads created, {formatNumber(result.summary.toUpdate)} updated,{" "}
                {formatNumber(result.summary.companiesToCreate)} companies created from &ldquo;{result.fileName}&rdquo;. The import was recorded in the activity feed.
              </p>
            </div>
          </div>
          <SummaryCards response={result} done />
          <div className="flex gap-2">
            <Button asChild>
              <Link href="/leads">View leads</Link>
            </Button>
            <Button variant="outline" onClick={reset}>
              Import another file
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SummaryCards({ response, done = false }: { response: ImportResponse; done?: boolean }) {
  const s = response.summary;
  const items = [
    { label: done ? "Created" : "New leads", value: s.toCreate, tone: "text-success" },
    { label: done ? "Updated" : "Will update", value: s.toUpdate, tone: "text-primary" },
    { label: "Already exist", value: s.skippedExisting, tone: "" },
    { label: "Duplicates in file", value: s.skippedDuplicates, tone: s.skippedDuplicates ? "text-warning" : "" },
    { label: "Invalid", value: s.invalid, tone: s.invalid ? "text-destructive" : "" },
    { label: done ? "Companies created" : "New companies", value: s.companiesToCreate, tone: "" },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((i) => (
        <div key={i.label} className="rounded-lg border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">{i.label}</p>
          <p className={cn("text-xl font-semibold", i.tone)}>{formatNumber(i.value)}</p>
        </div>
      ))}
      {s.withWarnings > 0 && !done ? (
        <p className="col-span-full flex items-center gap-2 text-sm text-warning">
          <AlertTriangle className="size-4" aria-hidden /> {s.withWarnings} row{s.withWarnings === 1 ? " has" : "s have"} company data that will be ignored (see warnings).
        </p>
      ) : null}
    </div>
  );
}

const filters: { key: RowFilter; label: string; match: (r: ImportRowResult) => boolean }[] = [
  { key: "all", label: "All", match: () => true },
  { key: "issues", label: "Needs attention", match: (r) => r.action === "invalid" || r.action === "skip_duplicate" || r.warnings.length > 0 },
  { key: "invalid", label: "Invalid", match: (r) => r.action === "invalid" },
  { key: "duplicates", label: "Duplicates & existing", match: (r) => r.action === "skip_duplicate" || r.action === "skip_existing" },
  { key: "ready", label: "Ready", match: (r) => r.action === "create" || r.action === "update" },
];

function RowsTable({ rows, filter, onFilterChange }: { rows: ImportRowResult[]; filter: RowFilter; onFilterChange: (f: RowFilter) => void }) {
  const active = filters.find((f) => f.key === filter)!;
  const visible = rows.filter(active.match);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rows</CardTitle>
        <div className="flex flex-wrap gap-1 pt-2" role="tablist" aria-label="Filter rows">
          {filters.map((f) => (
            <Button key={f.key} role="tab" aria-selected={f.key === filter} size="sm" variant={f.key === filter ? "secondary" : "ghost"} onClick={() => onFilterChange(f.key)}>
              {f.label} <span className="text-muted-foreground tabular-nums">{rows.filter(f.match).length}</span>
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        {visible.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No rows in this view.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-16">Row</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Lead</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.slice(0, ROWS_SHOWN).map((r) => (
                <TableRow key={r.rowNumber}>
                  <TableCell className="tabular-nums text-muted-foreground">{r.rowNumber}</TableCell>
                  <TableCell>
                    <Badge variant={actionMeta[r.action].variant}>{actionMeta[r.action].label}</Badge>
                  </TableCell>
                  <TableCell className="max-w-64">
                    <span className="block truncate">{r.name}</span>
                    {r.email && r.email !== r.name ? <span className="block truncate text-xs text-muted-foreground">{r.email}</span> : null}
                  </TableCell>
                  <TableCell className="max-w-48 truncate text-muted-foreground">{r.company ?? "No company"}</TableCell>
                  <TableCell className="whitespace-normal text-xs">
                    {r.errors.map((e) => (
                      <p key={e} className="text-destructive">
                        {e}
                      </p>
                    ))}
                    {r.duplicateOfRow ? <p className="text-warning">Same email/LinkedIn as row {r.duplicateOfRow}</p> : null}
                    {r.action === "skip_existing" ? <p className="text-muted-foreground">A lead with this email already exists</p> : null}
                    {r.warnings.map((w) => (
                      <p key={w} className="text-warning">
                        {w}
                      </p>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {visible.length > ROWS_SHOWN ? <p className="pt-3 text-xs text-muted-foreground">Showing the first {ROWS_SHOWN} of {formatNumber(visible.length)} rows.</p> : null}
      </CardContent>
    </Card>
  );
}
