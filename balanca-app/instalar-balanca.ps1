# Instala a Balanca rapida do LiveFood (programa leve, sem navegador) neste computador.
# Quem chama e o instalador .bat que o painel entrega em Configuracoes > Aplicativos > Balanca.
#   powershell -ExecutionPolicy Bypass -File instalar-balanca.ps1 -Loja <codigo> -Chave <chave da tela>
# O que faz: baixa o programa para a pasta do usuario, grava a loja, cria o icone e liga junto com o Windows.
# Se este computador tinha a balanca do navegador, ela e desligada aqui (as duas nao podem usar o cabo da balanca ao mesmo tempo).
# Se a impressora da balanca antiga for de rede ou estiver no modo imagem, para sem mudar nada: o programa rapido ainda nao imprime nelas.
# -Pasta, -PastaWeb, -PastaInicio, -PastaIcone, -SemAbrir e -SemRegistro existem so para teste.
param(
    [Parameter(Mandatory = $true)][string]$Loja,
    [Parameter(Mandatory = $true)][string]$Chave,
    [string]$Site = 'https://livefood.tec.br/balanca-app/',
    [string]$Pasta = '', [string]$PastaWeb = '', [string]$PastaInicio = '', [string]$PastaIcone = '',
    [switch]$SemAbrir, [switch]$SemRegistro
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = 'Tls12' } catch { }
function Diz($t) { Write-Host ('  ' + $t) }
function Para($t) { Write-Host ''; Write-Host ('  ' + $t) -ForegroundColor Yellow; Write-Host '  Nada foi alterado neste computador.'; exit 2 }
function Ler-Json($arq) { try { if (Test-Path $arq) { return ([IO.File]::ReadAllText($arq) | ConvertFrom-Json) } } catch { }; return $null }
function Gravar-Json($arq, $obj) { [IO.File]::WriteAllText($arq, ($obj | ConvertTo-Json -Depth 12), (New-Object Text.UTF8Encoding($false))) }
function Tem($o, $nome) { return ($null -ne $o) -and ($o.PSObject.Properties.Name -contains $nome) }

if ($Loja -notmatch '^[A-Za-z0-9_-]{1,40}$' -or $Chave -notmatch '^[A-Za-z0-9_-]{1,80}$') { Para 'Instalador incompleto: baixe de novo pelo painel (Configuracoes > Aplicativos > Balanca).' }
if (-not $Pasta) { $Pasta = Join-Path $env:LOCALAPPDATA 'LiveFoodBalanca' }
if (-not $PastaWeb) { $PastaWeb = Join-Path $env:LOCALAPPDATA 'LiveFoodImpressao' }
if (-not $PastaInicio) { $PastaInicio = [Environment]::GetFolderPath('Startup') }
if (-not $PastaIcone) { $PastaIcone = [Environment]::GetFolderPath('Desktop') }
$exe = Join-Path $Pasta 'LiveFoodBalanca.exe'
$arqCfg = Join-Path $Pasta 'config.json'

# ---- 1. o que ja existe neste computador
$cfg = Ler-Json $arqCfg
$porta = ''; $imp = ''; $api = ''
if ($cfg) {
    if (Tem $cfg 'Porta') { $porta = [string]$cfg.Porta }
    if (Tem $cfg 'Impressora') { $imp = [string]$cfg.Impressora }
    if (Tem $cfg 'Api') { $api = [string]$cfg.Api }
}
$arqWeb = Join-Path $PastaWeb 'config.json'
$web = Ler-Json $arqWeb
$webBal = $false; $webSo = $false
if ($web -and (Tem $web 'telaBalanca') -and $web.telaBalanca -and (Tem $web.telaBalanca 'on') -and $web.telaBalanca.on) {
    $webBal = $true
    $webSo = [bool]((Tem $web 'soBalanca') -and $web.soBalanca)
    # aproveita a porta da balanca e a impressora que ja estavam escolhidas
    if (-not $porta -and (Tem $web 'balanca') -and $web.balanca -and (Tem $web.balanca 'porta') -and ([string]$web.balanca.porta -match '^COM\d+$')) { $porta = ([string]$web.balanca.porta).ToUpper() }
    if (-not $imp -and (Tem $web 'impressoras') -and $web.impressoras) {
        $d = ''
        foreach ($s in 'caixa', 'cozinha') { if (-not $d -and (Tem $web.impressoras $s) -and $web.impressoras.$s) { $d = [string]$web.impressoras.$s } }
        if ($d) {
            $imagem = (Tem $web 'imagem') -and $web.imagem -and (Tem $web.imagem $d) -and $web.imagem.$d
            if ($imagem) { Para ('A impressora desta balanca (' + $d + ') usa o modo imagem. O programa rapido ainda nao imprime nesse modo. Fale com o suporte do LiveFood.') }
            if ($d -match '^(USB:|COM\d+$)') { $imp = $d }
            else { Para ('A impressora desta balanca e de rede (' + $d + '). O programa rapido imprime em impressora no cabo USB ou instalada no Windows. Fale com o suporte do LiveFood.') }
        }
    }
}

# ---- 2. baixa o programa (se ja existe um aqui, fica: ele se atualiza sozinho)
New-Item -ItemType Directory -Force $Pasta | Out-Null
# a balanca rapida aberta agora (daqui ou de outra pasta) fecha para abrir de novo com a loja gravada
if (-not $SemRegistro) { Get-Process -Name 'LiveFoodBalanca' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800 }
if (-not (Test-Path $exe)) {
    Diz '[1 de 3] Baixando o programa...'
    $novo = $exe + '.baixando'
    Invoke-WebRequest ($Site + 'LiveFoodBalanca.exe?t=' + [DateTime]::UtcNow.Ticks) -OutFile $novo -UseBasicParsing
    $b = [IO.File]::ReadAllBytes($novo)
    if ($b.Length -lt 100000 -or $b[0] -ne 0x4D -or $b[1] -ne 0x5A) { Remove-Item $novo -Force; throw 'O arquivo baixado veio incompleto.' }
    Move-Item $novo $exe -Force
    try { Unblock-File $exe } catch { }
}
else { Diz '[1 de 3] O programa ja esta neste computador.' }

# ---- 3. grava a loja
Diz '[2 de 3] Gravando a loja...'
$nova = [ordered]@{ Api = $(if ($api) { $api } else { 'https://giro-os-api.nucleofull.workers.dev' }); Loja = $Loja; Chave = $Chave; Porta = $porta; Impressora = $imp }
Gravar-Json $arqCfg $nova

# ---- 4. desliga a balanca do navegador neste computador
if ($webBal) {
    Diz 'Desligando a balanca antiga (a do navegador) neste computador...'
    Copy-Item $arqWeb (Join-Path $PastaWeb 'config.antes-balanca-rapida.json') -Force
    $vbs = Join-Path $PastaInicio 'LiveFood Balanca.vbs'
    if (Test-Path $vbs) { Remove-Item $vbs -Force }
    if ($webSo) {
        # computador so da balanca: o programa antigo inteiro sai de cena (ele so servia para a balanca)
        foreach ($f in 'LiveFood Impressora.vbs', 'LiveFood Impressora.cmd') { $x = Join-Path $PastaInicio $f; if (Test-Path $x) { Remove-Item $x -Force } }
        if (-not $SemRegistro) {
            try {
                Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($PastaWeb.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
            } catch { Diz 'Nao consegui fechar o programa antigo agora: reinicie o computador depois da instalacao.' }
        }
    }
    else {
        # computador que tambem imprime os pedidos ou e o Caixa: so a balanca sai; o resto continua igual
        if (-not $SemRegistro) { try { Invoke-WebRequest 'http://127.0.0.1:17865/balanca/porta' -Method Post -ContentType 'application/json' -Body '{"porta":""}' -UseBasicParsing -TimeoutSec 15 | Out-Null } catch { } }
        $w = Ler-Json $arqWeb
        if ($w) {
            $w.telaBalanca.on = $false
            if ((Tem $w 'balanca') -and $w.balanca -and (Tem $w.balanca 'porta')) { $w.balanca.porta = '' }
            Gravar-Json $arqWeb $w
        }
    }
    Get-ChildItem $PastaIcone -Filter 'LiveFood Balan*.lnk' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
}

# ---- 5. icone, ligar junto com o Windows e abrir
Diz '[3 de 3] Criando o icone...'
try {
    $s = New-Object -ComObject WScript.Shell
    $a = $s.CreateShortcut((Join-Path $PastaIcone 'LiveFood Balanca.lnk'))
    $a.TargetPath = $exe; $a.WorkingDirectory = $Pasta; $a.Description = 'Balanca do LiveFood'; $a.Save()
} catch { Diz ('Nao consegui criar o icone: abra o programa em ' + $exe) }
if (-not $SemRegistro) {
    try { New-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'LiveFoodBalanca' -Value ('"' + $exe + '"') -PropertyType String -Force | Out-Null } catch { Diz 'Nao consegui ligar junto com o Windows: abra pelo icone.' }
}
Write-Host ''
Diz 'Pronto! Use o icone "LiveFood Balanca" na area de trabalho.'
if (-not $imp) { Diz 'Na janela que abrir, escolha a impressora, toque em Imprimir teste e depois em Salvar.' }
if (-not $SemAbrir) { Start-Process $exe -WorkingDirectory $Pasta }
exit 0
