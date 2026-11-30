# ============================================================
# PARABON BANK - migração 005: cobranças, crédito e descrições cifradas.
#
# Uso (na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File database\aplicar_005.ps1
#
# O que faz, em ordem:
#   1. Pede a senha do root do MySQL (digitada só aqui, não fica salva).
#   2. Faz backup completo em database\backups\.
#   3. Executa 005_cobranca_credito.sql (se ainda não foi aplicada).
#   4. Cifra as descrições de movimentações e Pix que já existem.
# Se algo falhar, para ali. O backup do passo 2 permite voltar.
# ============================================================

$ErrorActionPreference = "Stop"

$raiz = Split-Path -Parent $PSScriptRoot
$pastaBanco = Join-Path $raiz "database"
$pastaCripto = Join-Path $raiz "backend\criptografia"
$pastaAuth = Join-Path $raiz "backend\autenticacao"
$pythonCripto = Join-Path $pastaCripto ".venv\Scripts\python.exe"
$pythonAuth = Join-Path $pastaAuth ".venv\Scripts\python.exe"
$banco = "sistema_bancario"

function Escrever-Passo($texto) { Write-Host ""; Write-Host "==> $texto" -ForegroundColor Cyan }

function Achar-MySql {
    $candidatos = @(Get-ChildItem "C:\Program Files\MySQL" -Directory -Filter "MySQL Server*" -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "bin" })
    foreach ($bin in $candidatos) {
        if (Test-Path (Join-Path $bin "mysql.exe")) { return $bin }
    }
    throw "mysql.exe não encontrado em C:\Program Files\MySQL."
}

$bin = Achar-MySql
$mysql = Join-Path $bin "mysql.exe"
$mysqldump = Join-Path $bin "mysqldump.exe"

# Arquivos temporários fora da pasta do projeto (caminho sem acentos para o mysql).
$temp = Join-Path $env:TEMP ("parabon_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $temp | Out-Null
$credenciais = Join-Path $temp "root.cnf"
$senhaRoot = $null
$processoCripto = $null

try {
    Escrever-Passo "Senha do root do MySQL"
    $segura = Read-Host "Digite a senha do root (não aparece na tela)" -AsSecureString
    $ponteiro = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura)
    $senhaRoot = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ponteiro)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ponteiro)

    # A senha vai num arquivo temporário, nunca na linha de comando.
    $senhaEscapada = $senhaRoot.Replace("\", "\\").Replace('"', '\"')
    [IO.File]::WriteAllText($credenciais, "[client]`nuser=root`npassword=`"$senhaEscapada`"`nhost=localhost`n", (New-Object Text.UTF8Encoding($false)))

    function Executar-Sql($sql) {
        $saida = & $mysql "--defaults-extra-file=$credenciais" -N -B $banco -e $sql
        if ($LASTEXITCODE -ne 0) { throw "Erro no MySQL: $saida" }
        return $saida
    }

    Executar-Sql "SELECT 1" | Out-Null
    Write-Host "Conectado ao banco $banco."

    $jaAplicada = (Executar-Sql "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='$banco' AND TABLE_NAME='cobranca'") -eq "1"

    Escrever-Passo "1/3 Backup"
    $pastaBackup = Join-Path $pastaBanco "backups"
    New-Item -ItemType Directory -Force -Path $pastaBackup | Out-Null
    $backup = Join-Path $pastaBackup ("backup_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".sql")
    & $mysqldump "--defaults-extra-file=$credenciais" --single-transaction --routines --triggers "--result-file=$backup" $banco
    if ($LASTEXITCODE -ne 0) { throw "Falha no backup. Nada foi alterado." }
    Write-Host "Backup salvo em $backup"

    Escrever-Passo "2/3 Estrutura (005)"
    if ($jaAplicada) {
        Write-Host "Já aplicada. Pulando."
    } else {
        $origem = Join-Path $pastaBanco "005_cobranca_credito.sql"
        $copia = Join-Path $temp "005.sql"
        [IO.File]::WriteAllText($copia, [IO.File]::ReadAllText($origem, [Text.Encoding]::UTF8), (New-Object Text.UTF8Encoding($false)))
        $saida = & $mysql "--defaults-extra-file=$credenciais" --default-character-set=utf8mb4 -t $banco -e "source $($copia.Replace('\', '/'))"
        if ($LASTEXITCODE -ne 0) { throw "Erro ao executar 005_cobranca_credito.sql: $saida" }
        $saida | Write-Host
    }

    Escrever-Passo "3/3 Cifrando as descrições que já existem"
    $noAr = $false
    try { $noAr = (Invoke-WebRequest "http://127.0.0.1:8001/interno/saude" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { }
    if (-not $noAr) {
        Write-Host "Serviço de criptografia desligado. Ligando só para esta etapa..."
        $processoCripto = Start-Process -FilePath $pythonCripto -ArgumentList "-m", "app.main" `
            -WorkingDirectory $pastaCripto -WindowStyle Hidden -PassThru
        for ($i = 0; $i -lt 30 -and -not $noAr; $i++) {
            Start-Sleep -Seconds 1
            try { $noAr = (Invoke-WebRequest "http://127.0.0.1:8001/interno/saude" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { }
        }
        if (-not $noAr) { throw "O serviço de criptografia não respondeu." }
    }
    # Só esta etapa usa o root: a aplicação não tem permissão para alterar movimentações antigas.
    $env:DB_USER = "root"
    $env:DB_PASSWORD = $senhaRoot
    Push-Location $pastaAuth
    try { & $pythonAuth -m app.migrar_descricoes } finally {
        Pop-Location
        Remove-Item Env:DB_USER, Env:DB_PASSWORD -ErrorAction SilentlyContinue
    }
    if ($LASTEXITCODE -ne 0) { throw "A cifra das descrições falhou. Rode o script de novo: ele continua de onde parou." }

    Write-Host ""
    Write-Host "Pronto. Cobranças e crédito liberados; descrições cifradas." -ForegroundColor Green
    Write-Host "Reinicie o projeto (npm start ou F5)."
}
finally {
    if ($processoCripto -and -not $processoCripto.HasExited) { Stop-Process -Id $processoCripto.Id -Force }
    $senhaRoot = $null
    Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue
}
