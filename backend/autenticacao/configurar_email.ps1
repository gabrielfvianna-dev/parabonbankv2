# ============================================================
# PARABON BANK - configura o envio de e-mail (SMTP) do "Esqueci minha senha".
#
# Uso (na pasta do projeto):
#   powershell -ExecutionPolicy Bypass -File backend\autenticacao\configurar_email.ps1
#
# O que faz, em ordem:
#   1. Pergunta o e-mail que vai enviar as mensagens e o servidor (Gmail por padrão).
#   2. Pede a senha de app do e-mail (digitada só aqui, não aparece na tela).
#   3. Manda a senha para o serviço de criptografia, que devolve ela cifrada (AES-256-GCM).
#   4. Grava no backend\autenticacao\.env só a versão cifrada. A senha em texto nunca é salva.
#   5. Envia um e-mail de teste para o próprio endereço, já no visual do Parabon Bank.
#
# Outlook/Hotmail: ative a verificação em duas etapas e crie uma "senha de app" em
#   account.microsoft.com > Segurança > Opções de segurança avançadas > Senhas de app.
# Gmail: Conta Google > Segurança > Verificação em duas etapas > Senhas de app.
# A senha normal da conta não funciona em nenhum dos dois.
# ============================================================

$ErrorActionPreference = "Stop"

$pastaAuth = Split-Path -Parent $PSCommandPath
$raiz = Split-Path -Parent (Split-Path -Parent $pastaAuth)
$pastaCripto = Join-Path $raiz "backend\criptografia"
$pythonAuth = Join-Path $pastaAuth ".venv\Scripts\python.exe"
$pythonCripto = Join-Path $pastaCripto ".venv\Scripts\python.exe"
$envAuth = Join-Path $pastaAuth ".env"

function Escrever-Passo($texto) { Write-Host ""; Write-Host "==> $texto" -ForegroundColor Cyan }

function Ler-Env($arquivo, $nome) {
    foreach ($linha in [IO.File]::ReadAllLines($arquivo)) {
        if ($linha -match "^\s*$nome\s*=(.*)$") { return $Matches[1].Trim() }
    }
    return ""
}

function Gravar-Env($arquivo, $valores, $remover) {
    # UTF-8 sem BOM: o Python lê o .env linha a linha.
    $linhas = New-Object System.Collections.Generic.List[string]
    foreach ($linha in [IO.File]::ReadAllLines($arquivo)) {
        $apagar = $false
        foreach ($nome in $remover) { if ($linha -match "^\s*$nome\s*=") { $apagar = $true } }
        if (-not $apagar) { $linhas.Add($linha) }
    }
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

function Perguntar($texto, $padrao) {
    $resposta = Read-Host "$texto [$padrao]"
    if ([string]::IsNullOrWhiteSpace($resposta)) { return $padrao }
    return $resposta.Trim()
}

if (-not (Test-Path $envAuth)) { throw "Arquivo não encontrado: $envAuth" }
$chaveCripto = Ler-Env $envAuth "CRIPTO_CHAVE_INTERNA"
if ($chaveCripto.Length -lt 32) { throw "CRIPTO_CHAVE_INTERNA não está no $envAuth." }

$processoCripto = $null
$senhaTexto = $null
try {
    Escrever-Passo "1/5 Conta que vai enviar os e-mails"
    # Remetente: o e-mail que o cliente vê no "De:". No Gmail o login é o próprio e-mail.
    $remetente = ""
    while ($remetente -notmatch "^[^\s@]+@[^\s@]+\.[^\s@]+$") {
        $remetente = Perguntar "E-mail que vai enviar as mensagens" "cprogramas6@gmail.com"
    }
    $servidor = Perguntar "Servidor SMTP" "smtp.gmail.com"
    $porta = Perguntar "Porta (587 = STARTTLS, 465 = SSL)" "587"
    $usuario = $remetente

    Escrever-Passo "2/5 Senha de app do e-mail"
    $segura = Read-Host "Digite a senha de app (não aparece na tela)" -AsSecureString
    $ponteiro = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura)
    $senhaTexto = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ponteiro)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ponteiro)
    # Senhas de app do Gmail vêm em blocos com espaço ("abcd efgh ..."): o espaço não faz parte.
    $senhaTexto = $senhaTexto -replace "\s", ""
    if (-not $senhaTexto) { throw "Senha vazia." }

    Escrever-Passo "3/5 Cifrando a senha no serviço de criptografia"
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
    $corpo = @{ campos = @{ smtp_senha = $senhaTexto }; indexar = @() } | ConvertTo-Json -Compress
    $resposta = Invoke-RestMethod "http://127.0.0.1:8001/interno/dados/proteger" -Method Post `
        -ContentType "application/json; charset=utf-8" -Headers @{ "X-Chave-Interna" = $chaveCripto } `
        -Body ([Text.Encoding]::UTF8.GetBytes($corpo))
    $senhaCifrada = $resposta.cifrados.smtp_senha
    $senhaTexto = $null
    if (-not $senhaCifrada) { throw "A criptografia não devolveu a senha cifrada." }
    Write-Host "Senha cifrada."

    Escrever-Passo "4/5 Gravando no .env (só a versão cifrada)"
    Gravar-Env $envAuth ([ordered]@{
        "SMTP_HOST" = $servidor; "SMTP_PORTA" = $porta; "SMTP_USUARIO" = $usuario
        "SMTP_REMETENTE" = $remetente; "SMTP_SENHA_CIFRADA" = $senhaCifrada
    }) @("SMTP_SENHA")
    Write-Host "Gravado em $envAuth"

    Escrever-Passo "5/5 Enviando um e-mail de teste para $remetente"
    # O teste fica num arquivo Python próprio (app/testar_email.py): passar código Python
    # pela linha de comando no PowerShell 5.1 quebra as aspas.
    Push-Location $pastaAuth
    try { & $pythonAuth -m app.testar_email $remetente } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) {
        throw "O envio de teste falhou (motivo na linha acima). Confira o e-mail, a senha de app e o servidor, e rode o script de novo."
    }

    Write-Host ""
    Write-Host "Pronto. Confira a caixa de entrada (e o spam) de $remetente." -ForegroundColor Green
    Write-Host "Reinicie o projeto (npm start ou F5) para o serviço de autenticação usar o e-mail."
}
finally {
    $senhaTexto = $null
    if ($processoCripto -and -not $processoCripto.HasExited) { Stop-Process -Id $processoCripto.Id -Force }
}
