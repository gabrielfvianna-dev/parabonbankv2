# ============================================================
# PARABON BANK - seguros (vida, celular, cartão e Pix, empresa): migração 013.
#
# Uso (na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File database\aplicar_013.ps1
#
# O que faz, em ordem:
#   1. Pede a senha do root do MySQL (digitada só aqui, não fica salva).
#   2. Faz backup completo em database\backups\.
#   3. Executa 013_seguros.sql (se ainda não foi aplicada).
# Se algo falhar, para ali. O backup do passo 2 permite voltar.
# ============================================================

$ErrorActionPreference = "Stop"

$raiz = Split-Path -Parent $PSScriptRoot
$pastaBanco = Join-Path $raiz "database"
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

try {
    Escrever-Passo "Senha do root do MySQL"
    $segura = Read-Host "Digite a senha do root (não aparece na tela)" -AsSecureString
    $ponteiro = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura)
    $senhaRoot = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ponteiro)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ponteiro)

    # A senha vai num arquivo temporário, nunca na linha de comando.
    $senhaEscapada = $senhaRoot.Replace("\", "\\").Replace('"', '\"')
    [IO.File]::WriteAllText($credenciais, "[client]`nuser=root`npassword=`"$senhaEscapada`"`nhost=localhost`n", (New-Object Text.UTF8Encoding($false)))
    $senhaRoot = $null

    function Executar-Sql($sql) {
        $saida = & $mysql "--defaults-extra-file=$credenciais" -N -B $banco -e $sql
        if ($LASTEXITCODE -ne 0) { throw "Erro no MySQL: $saida" }
        return $saida
    }

    Executar-Sql "SELECT 1" | Out-Null
    Write-Host "Conectado ao banco $banco."

    # Aplicada = as 3 tabelas existem E o app tem permissão nelas (se faltar algo, roda de novo: o SQL pode repetir).
    $tabelas = Executar-Sql "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='$banco' AND TABLE_NAME IN ('seguro_apolice','seguro_pagamento','seguro_sinistro')"
    $permissoes = Executar-Sql "SELECT COUNT(*) FROM mysql.tables_priv WHERE User='parabon_api' AND Db='$banco' AND Table_name IN ('seguro_apolice','seguro_pagamento','seguro_sinistro')"
    Write-Host "Tabelas de seguro: $tabelas de 3 | permissões do app: $permissoes de 3"
    if ($tabelas -eq "3" -and $permissoes -eq "3") {
        Write-Host ""
        Write-Host "A migração 013 já foi aplicada. Nada a fazer." -ForegroundColor Green
        return
    }

    Escrever-Passo "1/2 Backup"
    $pastaBackup = Join-Path $pastaBanco "backups"
    New-Item -ItemType Directory -Force -Path $pastaBackup | Out-Null
    $backup = Join-Path $pastaBackup ("backup_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".sql")
    & $mysqldump "--defaults-extra-file=$credenciais" --single-transaction --routines --triggers "--result-file=$backup" $banco
    if ($LASTEXITCODE -ne 0) { throw "Falha no backup. Nada foi alterado." }
    Write-Host "Backup salvo em $backup"

    Escrever-Passo "2/2 Seguros (013)"
    $origem = Join-Path $pastaBanco "013_seguros.sql"
    $copia = Join-Path $temp "013.sql"
    [IO.File]::WriteAllText($copia, [IO.File]::ReadAllText($origem, [Text.Encoding]::UTF8), (New-Object Text.UTF8Encoding($false)))
    $saida = & $mysql "--defaults-extra-file=$credenciais" --default-character-set=utf8mb4 -t $banco -e "source $($copia.Replace('\', '/'))"
    if ($LASTEXITCODE -ne 0) { throw "Erro ao executar 013_seguros.sql: $saida" }
    $saida | Write-Host

    Write-Host ""
    Write-Host "Pronto. A área de seguros está liberada." -ForegroundColor Green
    Write-Host "Reinicie o projeto (npm start ou F5)."
}
finally {
    $senhaRoot = $null
    Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue
}
