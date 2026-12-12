# Đóng gói asset tối giản cho production.
# Chạy sau khi sửa assets/app.js hoặc assets/app.css.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

npx --yes esbuild assets/app.js --bundle --minify --format=esm --target=es2020 --charset=utf8 --outfile=assets/app.min.js
# Chunk lazy theo man hinh (Vay no / Bao cao / Con): tai dong luc mo man lan dau, khong nam trong app.min.js.
npx --yes esbuild assets/views-loans.js --bundle --minify --format=esm --target=es2020 --charset=utf8 --outfile=assets/views-loans.min.js
npx --yes esbuild assets/views-report.js --bundle --minify --format=esm --target=es2020 --charset=utf8 --outfile=assets/views-report.min.js
npx --yes esbuild assets/views-children.js --bundle --minify --format=esm --target=es2020 --charset=utf8 --outfile=assets/views-children.min.js
npx --yes esbuild assets/app.css --minify --charset=utf8 --outfile=assets/app.min.css
npx --yes esbuild assets/reset-password.js --minify --charset=utf8 --outfile=assets/reset-password.min.js

# Tự sinh version và ghi đồng bộ vào index.html + sw.js để Service Worker
# không bao giờ phục vụ bản shell cũ sau khi deploy.
$ver = Get-Date -Format 'yyyyMMddHHmmss'
$utf8NoBom = New-Object System.Text.UTF8Encoding $false
$indexPath = Join-Path $PSScriptRoot 'index.html'
$indexHtml = [System.IO.File]::ReadAllText($indexPath)
$indexHtml = $indexHtml -replace '\?v=[0-9A-Za-z]+', "?v=$ver"
[System.IO.File]::WriteAllText($indexPath, $indexHtml, $utf8NoBom)
$swPath = Join-Path $PSScriptRoot 'sw.js'
$swText = [System.IO.File]::ReadAllText($swPath)
$swText = $swText -replace 'sochitieu-v[0-9A-Za-z]+', "sochitieu-v$ver"
$swText = $swText -replace '\?v=[0-9A-Za-z]+', "?v=$ver"
[System.IO.File]::WriteAllText($swPath, $swText, $utf8NoBom)

# Trang đặt lại mật khẩu là trang tĩnh riêng: đồng bộ version và lấy đúng
# địa chỉ API từ assets/api.js để không trỏ nhầm backend sau khi chuyển.
$resetPath = Join-Path $PSScriptRoot 'reset-password.html'
$resetHtml = [System.IO.File]::ReadAllText($resetPath)
$resetHtml = $resetHtml -replace '\?v=[0-9A-Za-z]+', "?v=$ver"
$apiText = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'assets/api.js'))
$apiMatch = [regex]::Match($apiText, "var API_URL = '([^']+)'")
if ($apiMatch.Success) {
  $apiUrl = $apiMatch.Groups[1].Value
  $endpointAttr = 'data-reset-endpoint="' + $apiUrl + '"'
  $resetHtml = $resetHtml -replace 'data-reset-endpoint="[^"]*"', $endpointAttr
  Write-Host "API endpoint: $apiUrl"
}
[System.IO.File]::WriteAllText($resetPath, $resetHtml, $utf8NoBom)

Write-Host "Version: $ver"

Write-Host 'Build xong: app.min.js, views-loans.min.js, views-report.min.js, views-children.min.js, app.min.css, reset-password.min.js'
