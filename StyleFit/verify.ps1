Remove-Item -Force test_verification.js -ErrorAction SilentlyContinue

# The website now lives in public/ (served by the Node server).
Set-Location -Path (Join-Path $PSScriptRoot "public")
$files = Get-ChildItem -Filter *.html
Write-Host "Verifying $($files.Count) HTML files..."

$errors = 0
$pattern = 'href="([^"#:]+\.html)"'

foreach ($file in $files) {
    $text = Get-Content -Path $file.FullName -Raw
    
    if ($text -notmatch '<!DOCTYPE html>') {
        Write-Host "Error: $($file.Name) missing DOCTYPE" -ForegroundColor Red
        $errors++
    }
    if ($text -notmatch 'style\.css') {
        Write-Host "Error: $($file.Name) missing style.css" -ForegroundColor Red
        $errors++
    }
    if ($text -notmatch 'script\.js') {
        Write-Host "Error: $($file.Name) missing script.js" -ForegroundColor Red
        $errors++
    }
    
    $regexMatches = [regex]::Matches($text, $pattern)
    foreach ($match in $regexMatches) {
        $target = $match.Groups[1].Value
        if (-not (Test-Path -Path $target)) {
            Write-Host "Broken link in $($file.Name): $target does not exist" -ForegroundColor Red
            $errors++
        }
    }
}

if ($errors -eq 0) {
    Write-Host "ALL $($files.Count) HTML FILES, SCRIPTS, STYLES, AND LOCAL LINKS VERIFIED SUCCESSFULLY!" -ForegroundColor Green
} else {
    Write-Host "Total errors found: $errors" -ForegroundColor Red
}
