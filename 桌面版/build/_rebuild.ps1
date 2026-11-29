param([string]$OutName = '')
$ErrorActionPreference = 'Stop'

# Self check: a non-ASCII byte in this file is decoded as ANSI by Windows PowerShell and
# silently swallows following lines (this once turned /win32icon: into a bare option).
# Fail loudly instead of building something subtly wrong.
foreach ($b in [System.IO.File]::ReadAllBytes($MyInvocation.MyCommand.Path)) {
    if ($b -gt 127) { Write-Output 'BUILD FAILED: _rebuild.ps1 must be ASCII-only'; exit 1 }
}

# Project root is detected from this script's own location (<root>\<app dir>\build\_rebuild.ps1),
# so a fresh clone builds as-is on any machine. The old hard-coded dev path is kept only as a
# fallback for the case where $PSScriptRoot is empty (dot-sourced, or piped into powershell).
# The Chinese folder names are still assembled from code points: this file must stay ASCII-only.
$root = ''
if ($PSScriptRoot) { $root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot) }
if (-not $root -or -not (Test-Path (Join-Path $root 'index.html'))) {
    $root = 'E:\workspace\' + [string]([char]0x7A77 + [char]0x89C2)
}
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$build = Join-Path $root ([string]([char]0x684C + [char]0x9762 + [char]0x7248) + '\build')
$tmpOut = Join-Path $build '_app_tmp.exe'
$exeName = $OutName
if (-not $exeName) { $exeName = [string]([char]0x7A77 + [char]0x89C2 + [char]0x5B66 + [char]0x4E60) + '.exe' }
$out = Join-Path $root ([string]([char]0x684C + [char]0x9762 + [char]0x7248) + '\' + $exeName)
$a1 = '/out:' + $tmpOut
$a2 = '/r:' + (Join-Path $build 'Microsoft.Web.WebView2.Core.dll')
$a3 = '/r:' + (Join-Path $build 'Microsoft.Web.WebView2.WinForms.dll')
$a4 = '/resource:' + (Join-Path $root 'index.html') + ',web.index.html'
$a5 = '/resource:' + (Join-Path $root 'css\style.css') + ',web.css.style.css'
$a6 = '/resource:' + (Join-Path $root 'vendor\mathjax-tex-svg.js') + ',web.vendor.mathjax-tex-svg.js'
$a7 = '/resource:' + (Join-Path $root 'vendor\three.min.js') + ',web.vendor.three.min.js'
$a8 = '/resource:' + (Join-Path $root 'vendor\OrbitControls.js') + ',web.vendor.OrbitControls.js'
$a9 = '/resource:' + (Join-Path $root 'js\data.js') + ',web.js.data.js'
$a10 = '/resource:' + (Join-Path $root 'js\data_chem.js') + ',web.js.data_chem.js'
$a11 = '/resource:' + (Join-Path $root 'js\app.js') + ',web.js.app.js'
$a12 = '/resource:' + (Join-Path $root 'js\data-physics.js') + ',web.js.data-physics.js'
$a13 = '/resource:' + (Join-Path $root 'js\data_eng.js') + ',web.js.data_eng.js'
$a14 = '/resource:' + (Join-Path $root 'train.html') + ',web.train.html'
$a15 = '/resource:' + (Join-Path $root 'js\train.js') + ',web.js.train.js'
$a16 = '/resource:' + (Join-Path $root 'js\mainbridge.js') + ',web.js.mainbridge.js'
$a17 = '/resource:' + (Join-Path $root 'js\demo.js') + ',web.js.demo.js'
$a18 = '/resource:' + (Join-Path $root 'js\glcanvas.js') + ',web.js.glcanvas.js'
$a19 = '/resource:' + (Join-Path $root 'js\gltemplates.js') + ',web.js.gltemplates.js'
$a20 = '/resource:' + (Join-Path $root 'guanlan.html') + ',web.guanlan.html'
# Physics sandbox engine (added 2026-09-29): guanlan.html loads js/psandbox.js only when the
# current subject is physics. No Program.cs change is needed -- the host derives the resource
# name from the request path generically (asm.GetManifestResourceStream(resName)), so
# /js/psandbox.js simply maps to web.js.psandbox.js.
$a26 = '/resource:' + (Join-Path $root 'js\psandbox.js') + ',web.js.psandbox.js'
# Physics lab bench (added 2026-09-29): the core plus one file per experiment group. Resource
# names follow the same path-to-name rule the host derives generically, so /js/pslab/mech.js
# is served from web.js.pslab.mech.js -- no Program.cs change needed.
$a27 = '/resource:' + (Join-Path $root 'js\pslab.js') + ',web.js.pslab.js'
$a28 = '/resource:' + (Join-Path $root 'js\pslab\mech.js') + ',web.js.pslab.mech.js'
$a29 = '/resource:' + (Join-Path $root 'js\pslab\elec.js') + ',web.js.pslab.elec.js'
$a30 = '/resource:' + (Join-Path $root 'js\pslab\mag.js') + ',web.js.pslab.mag.js'
$a31 = '/resource:' + (Join-Path $root 'js\pslab\opt.js') + ',web.js.pslab.opt.js'
$a32 = '/resource:' + (Join-Path $root 'js\pslab\therm.js') + ',web.js.pslab.therm.js'
$a33 = '/resource:' + (Join-Path $root 'js\pslab\mod.js') + ',web.js.pslab.mod.js'
# Chemistry bench (added 2026-09-29): the core plus one file per reaction group. Same generic
# path-to-name rule, so /js/clab/ions.js is served from web.js.clab.ions.js.
$a34 = '/resource:' + (Join-Path $root 'js\clab.js') + ',web.js.clab.js'
$a35 = '/resource:' + (Join-Path $root 'js\clab\ions.js') + ',web.js.clab.ions.js'
$a36 = '/resource:' + (Join-Path $root 'js\clab\metals.js') + ',web.js.clab.metals.js'
$a37 = '/resource:' + (Join-Path $root 'js\clab\organic.js') + ',web.js.clab.organic.js'
$a38 = '/resource:' + (Join-Path $root 'js\clab\electro.js') + ',web.js.clab.electro.js'
$a39 = '/resource:' + (Join-Path $root 'js\clab\kinetics.js') + ',web.js.clab.kinetics.js'
$a40 = '/resource:' + (Join-Path $root 'js\clab\analysis.js') + ',web.js.clab.analysis.js'
# One logo, two encodings. ../favicon.ico is the master (BMP entries, embedded with
# /win32icon: so Explorer and the shortcut have a real icon); the page copy served at
# /favicon.ico is regenerated into the build folder as a few-KB PNG-entry ico whose
# geometry comes from the same script -- embedding the 370 KB master twice would have
# added ~745 KB to the exe for nothing. The live window/taskbar icon is still drawn by
# Shared.BuildIcon(); all three share one geometry.
# NOTE: this file must stay ASCII-only -- non-ASCII bytes here get decoded as ANSI and
# silently swallow the following lines (that is how /win32icon: lost its filename once).
$ico = Join-Path $root 'favicon.ico'
$webIco = Join-Path $build '_web_icon.ico'
& (Join-Path $build '_makeicon.ps1') -WebOnly -WebOut $webIco
# Do not test $LASTEXITCODE here: it still holds the last *native* exit code (csc from a
# previous run), not the PowerShell child's. A failure in the child propagates anyway.
if (-not (Test-Path $webIco) -or (Get-Item $webIco).Length -lt 512) { Write-Output 'BUILD FAILED: favicon generation'; exit 1 }
$a21 = '/win32icon:' + $ico
$a22 = '/resource:' + $webIco + ',web.favicon.ico'
# biology is the fifth subject: without this resource the desktop build silently keeps
# serving the old four-subject data (index.html loads it, but the embedded copy wins).
$a23 = '/resource:' + (Join-Path $root 'js\data_bio.js') + ',web.js.data_bio.js'
# Original-work fingerprint: embed the authorship manifest as a manifest resource so the
# Build ID survives inside the compiled exe even when only the binary is redistributed.
# The on-disk file name is Chinese, so it is assembled from code points here -- this script
# must stay ASCII-only (see the self check at the top). Resource name is plain ASCII.
$fpName = '_' + [string]([char]0x6307 + [char]0x7EB9) + '.txt'
$fpPath = Join-Path $build $fpName
if (-not (Test-Path $fpPath)) { Write-Output 'BUILD FAILED: fingerprint resource file missing'; exit 1 }
$a24 = '/resource:' + $fpPath + ',web.qg.fingerprint.txt'
# Vector search (2026-10-18): optional BGE-M3 semantic retrieval. The page never calls the
# embedding API directly -- it asks the host (kind="emb") so the request bypasses CORS.
# Same generic path-to-name rule, so /js/qgvec.js is served from web.js.qgvec.js.
$a41 = '/resource:' + (Join-Path $root 'js\qgvec.js') + ',web.js.qgvec.js'
$src = Join-Path $build 'Program.cs'
$args = @('/nologo', '/target:winexe', '/optimize+', $a1, '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', '/r:System.Web.Extensions.dll', $a2, $a3, $a4, $a5, $a6, $a7, $a8, $a9, $a10, $a11, $a12, $a13, $a14, $a15, $a16, $a17, $a18, $a19, $a20, $a21, $a22, $a23, $a24, $a26, $a27, $a28, $a29, $a30, $a31, $a32, $a33, $a34, $a35, $a36, $a37, $a38, $a39, $a40, $a41, $src)
& $csc @args
if ($LASTEXITCODE -ne 0) { Write-Output ('BUILD FAILED ' + $LASTEXITCODE); exit 1 }
Copy-Item -Path $tmpOut -Destination $out -Force
Write-Output 'BUILD OK'
