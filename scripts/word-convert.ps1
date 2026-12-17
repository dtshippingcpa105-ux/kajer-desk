param(
    [Parameter(Mandatory = $true)][string]$InputPath,
    [Parameter(Mandatory = $true)][string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$word = $null
$document = $null
$ownsSession = $false

try {
    try { $word = New-Object -ComObject Word.Application }
    catch { Write-Output 'wordUnavailable'; exit 2 }

    if ($word.Visible -or $word.Documents.Count -ne 0) {
        Write-Output 'wordBusy'
        exit 3
    }

    $ownsSession = $true
    $word.DisplayAlerts = 0
    $word.AutomationSecurity = 3
    $document = $word.Documents.OpenNoRepairDialog($InputPath, $false, $true, $false)

    $document.ExportAsFixedFormat($OutputPath, 17)
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $document) {
        try { $document.Close(0) } catch {}
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($document)
    }
    if ($null -ne $word) {
        if ($ownsSession) {
            try { $word.Quit(0) } catch {}
        }
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
    }
}
