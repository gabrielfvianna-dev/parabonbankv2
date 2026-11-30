# ============================================================
# PARABON BANK - aplica a criptografia no banco existente, de uma vez.
#
# Uso (na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File database\aplicar_seguranca.ps1
#
# O que faz, em ordem:
#   1. Pede a senha do root do MySQL (digitada só aqui, não fica salva).
#   2. Faz backup completo em database\backups\.
#   3. Cria as colunas cifradas (001), se ainda não existirem.
#   4. Cria parabon_auth e parabon_api com senhas aleatórias (002) e grava no .env.
#   5. Sobe o serviço de criptografia e cifra os dados existentes.
#   6. Apaga as colunas em texto puro (003).
# Se qualquer passo falhar, para ali. O backup do passo 2 permite voltar.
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

function Gerar-Senha {
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    # Só letras e números: sem caracteres que precisem de escape no SQL ou no .env.
    return ([Convert]::ToBase64String($bytes) -replace "[^A-Za-z0-9]", "") + "Aa1"
}

function Gravar-Env($arquivo, $valores) {
    # UTF-8 sem BOM: o Python lê o .env linha a linha.
    $linhas = New-Object System.Collections.Generic.List[string]
    if (Test-Path $arquivo) { $linhas.AddRange([IO.File]::ReadAllLines($arquivo)) }
    foreach ($nome in $valores.Keys) {
        $indice = -1
        for ($i = 0; $i -lt $linhas.Count; $i++) {
            if ($linhas[$i] -match "^\s*$nome\s*=") { $indice = $i; break }
        }
        $linha = "$nome=$($valores[$nome])"
        if ($indice -ge 0) { $linhas[$indice] = $linha } else { $linhas.Add($linha) }
    }
    [IO.File]::WriteAllLines($arquivo, $linhas, (New-Object Text.UTF8Encoding($false)))
}

$bin = Achar-MySql
$mysql = Join-Path $bin "mysql.exe"
$mysqldump = Join-Path $bin "mysqldump.exe"

foreach ($caminho in @($pythonCripto, $pythonAuth)) {
    if (-not (Test-Path $caminho)) { throw "Ambiente Python não encontrado: $caminho" }
}

# Arquivos temporários fora da pasta do projeto (caminho sem acentos para o mysql).
$temp = Join-Path $env:TEMP ("parabon_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $temp | Out-Null
$credenciais = Join-Path $temp "root.cnf"
$processoCripto = $null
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

    function Executar-Sql($sql) {
        $saida = & $mysql "--defaults-extra-file=$credenciais" -N -B $banco -e $sql
        if ($LASTEXITCODE -ne 0) { throw "Erro no MySQL: $saida" }
        return $saida
    }

    function Executar-Arquivo($origem, $trocas) {
        $conteudo = [IO.File]::ReadAllText($origem, [Text.Encoding]::UTF8)
        foreach ($chave in $trocas.Keys) { $conteudo = $conteudo.Replace($chave, $trocas[$chave]) }
        $copia = Join-Path $temp ([IO.Path]::GetFileName($origem))
        [IO.File]::WriteAllText($copia, $conteudo, (New-Object Text.UTF8Encoding($false)))
        $saida = & $mysql "--defaults-extra-file=$credenciais" --default-character-set=utf8mb4 -t $banco -e "source $($copia.Replace('\', '/'))"
        if ($LASTEXITCODE -ne 0) { throw "Erro ao executar $([IO.Path]::GetFileName($origem)): $saida" }
        return $saida
    }

    Executar-Sql "SELECT 1" | Out-Null
    Write-Host "Conectado ao banco $banco."

    Escrever-Passo "1/5 Backup"
    $pastaBackup = Join-Path $pastaBanco "backups"
    New-Item -ItemType Directory -Force -Path $pastaBackup | Out-Null
    $backup = Join-Path $pastaBackup ("backup_" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".sql")
    & $mysqldump "--defaults-extra-file=$credenciais" --single-transaction --routines --triggers "--result-file=$backup" $banco
    if ($LASTEXITCODE -ne 0) { throw "Falha no backup. Nada foi alterado." }
    Write-Host "Backup salvo em $backup"

    $temColunaNova = (Executar-Sql "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$banco' AND TABLE_NAME='cliente' AND COLUMN_NAME='cpf_hash'") -eq "1"
    $temTextoPuro = (Executar-Sql "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$banco' AND TABLE_NAME='cliente' AND COLUMN_NAME='cpf'") -eq "1"

    Escrever-Passo "2/5 Colunas cifradas (001)"
    if ($temColunaNova) {
        Write-Host "Já existem. Pulando."
    } else {
        Executar-Arquivo (Join-Path $pastaBanco "001_seguranca_estrutura.sql") @{} | Out-Null
        Write-Host "Colunas criadas."
    }

    Escrever-Passo "3/5 Usuários com privilégio mínimo (002)"
    $senhaAuth = Gerar-Senha
    $senhaApi = Gerar-Senha
    Executar-Arquivo (Join-Path $pastaBanco "002_usuarios.sql") @{
        "TROQUE_SENHA_AUTH" = $senhaAuth
        "TROQUE_SENHA_API"  = $senhaApi
    } | Out-Null
    Gravar-Env (Join-Path $pastaAuth ".env") ([ordered]@{ "DB_USER" = "parabon_auth"; "DB_PASSWORD" = $senhaAuth })
    Gravar-Env (Join-Path $raiz "backend\.env") ([ordered]@{
        "DB_HOST" = "localhost"; "DB_PORT" = "3306"; "DB_NAME" = $banco
        "DB_USER" = "parabon_api"; "DB_PASSWORD" = $senhaApi
    })
    Write-Host "parabon_auth -> backend\autenticacao\.env"
    Write-Host "parabon_api  -> backend\.env"

    Escrever-Passo "4/5 Cifrando os dados existentes"
    if (-not $temTextoPuro) {
        Write-Host "Não há colunas em texto puro. Pulando."
    } else {
        $processoCripto = Start-Process -FilePath $pythonCripto -ArgumentList "-m", "app.main" `
            -WorkingDirectory $pastaCripto -WindowStyle Hidden -PassThru
        $pronto = $false
        for ($i = 0; $i -lt 30 -and -not $pronto; $i++) {
            Start-Sleep -Seconds 1
            try { $pronto = (Invoke-WebRequest "http://127.0.0.1:8001/interno/saude" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { }
            if ($processoCripto.HasExited) { throw "O serviço de criptografia não iniciou. Rode-o manualmente para ver o erro." }
        }
        if (-not $pronto) { throw "O serviço de criptografia não respondeu." }

        $env:DB_USER = "root"
        $env:DB_PASSWORD = $senhaRoot
        Push-Location $pastaAuth
        try { & $pythonAuth -m app.migrar_dados } finally {
            Pop-Location
            Remove-Item Env:DB_USER, Env:DB_PASSWORD -ErrorAction SilentlyContinue
        }
        if ($LASTEXITCODE -ne 0) { throw "A cifra dos dados falhou. As colunas em texto puro não foram apagadas." }
    }

    Escrever-Passo "5/5 Removendo os dados em texto puro (003)"
    if (-not $temTextoPuro) {
        Write-Host "Já removidos. Pulando."
    } else {
        Executar-Arquivo (Join-Path $pastaBanco "003_remover_texto_puro.sql") @{} | Write-Host
    }

    Write-Host ""
    Write-Host "Pronto. CPF, e-mail, telefone e chaves Pix estão cifrados." -ForegroundColor Green
    Write-Host "O backup em database\backups contém os dados antigos em texto puro: guarde em local seguro ou apague."
}
finally {
    if ($processoCripto -and -not $processoCripto.HasExited) { Stop-Process -Id $processoCripto.Id -Force }
    Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue
    $senhaRoot = $null
}
