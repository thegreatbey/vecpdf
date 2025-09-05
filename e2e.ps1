param(
  [string]$PdfPath = ".\sample.pdf",
  [string]$DbPath = ".\vectordb",
  [string]$Collection = "documents",
  [int]$ChunkSize = 500,
  [string]$Query = "end-to-end flow"
)

Write-Host "[1/4] Ensuring sample PDF exists..." -ForegroundColor Cyan
if (-not (Test-Path $PdfPath)) {
  python .\make_sample_pdf.py
}

Write-Host "[2/4] Processing PDF into local Chroma..." -ForegroundColor Cyan
vecpdf process $PdfPath -o $DbPath -c $Collection --chunk-size $ChunkSize

Write-Host "[3/4] Querying local Chroma..." -ForegroundColor Cyan
vecpdf query $Query -d $DbPath -c $Collection -n 3

Write-Host "[4/4] Done." -ForegroundColor Green


