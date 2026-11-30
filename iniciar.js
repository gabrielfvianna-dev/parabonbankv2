// ============================================================
// PARABON BANK - sobe o projeto inteiro com um comando.
//
//   F5 no VS Code (pasta C:\projetos\parabonbank)  ou  npm start  ou  node iniciar.js
//
// Ordem: criptografia (8001) -> autenticação (8002) -> biometria (8003) -> módulos JS (3001) -> gateway (3000) -> Expo.
// Tudo vive junto: se o Expo fecha, ou se um serviço cai, todos são encerrados.
// Ao iniciar de novo (F5, reinício), sobras da execução anterior são encerradas antes.
//
// Opções:
//   --sem-expo   sobe só o backend (Ctrl+C encerra)
//   --verificar  sobe o backend, confere que respondeu e encerra (teste rápido)
//   --clear      (ou qualquer outra opção) é repassada ao Expo: npm start -- --clear
// ============================================================

"use strict";

const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");

const RAIZ = __dirname;
const PASTA_LOGS = path.join(RAIZ, "logs");
const ARQUIVO_PIDS = path.join(PASTA_LOGS, "processos.json");
const WINDOWS = process.platform === "win32";

const SEM_EXPO = process.argv.includes("--sem-expo") || process.argv.includes("--verificar");
const SO_VERIFICAR = process.argv.includes("--verificar");

// tipo "python": roda .venv/python -m app.main; tipo "node": roda node src/server.js.
const SERVICOS = [
  { nome: "criptografia", tipo: "python", pasta: "backend/criptografia", saude: "http://127.0.0.1:8001/interno/saude", cor: 35 },
  { nome: "autenticacao", tipo: "python", pasta: "backend/autenticacao", saude: "http://127.0.0.1:8002/interno/saude", cor: 36 },
  // Biometria facial (rosto no lugar da senha). Fica depois da criptografia, que ela usa para cifrar o rosto.
  { nome: "biometria", tipo: "python", pasta: "backend/biometria", saude: "http://127.0.0.1:8003/interno/saude", cor: 34 },
  { nome: "modulos", tipo: "node", pasta: "backend", saude: "http://127.0.0.1:3001/interno/saude", cor: 32 },
  { nome: "gateway", tipo: "python", pasta: "backend/gateway", saude: "http://127.0.0.1:3000/api/health", cor: 33 },
];

const processos = []; // { nome, filho }
let encerrando = false;

// ------------------------------------------------------------ utilidades

const cor = (codigo, texto) => `\x1b[${codigo}m${texto}\x1b[0m`;
const aviso = (texto) => console.log(cor(36, "[parabon] ") + texto);
const erro = (texto) => console.error(cor(31, "[parabon] " + texto));
const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

function estaNoAr(url) {
  return new Promise((resolver) => {
    const pedido = http.get(url, { timeout: 2000 }, (resposta) => {
      resposta.resume();
      resolver(resposta.statusCode === 200);
    });
    pedido.on("timeout", () => pedido.destroy());
    pedido.on("error", () => resolver(false));
  });
}

function encerrarArvore(pid) {
  try {
    if (WINDOWS) {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGTERM");
    }
  } catch {
    // já tinha encerrado
  }
}

// O primeiro PID é o do próprio iniciar.js: um novo F5 encerra a execução anterior inteira
// (o iniciar.js antigo junto com os filhos), em vez de deixar dois iniciadores brigando.
function gravarPids() {
  const pids = processos.filter((p) => p.filho.exitCode === null).map((p) => p.filho.pid);
  fs.writeFileSync(ARQUIVO_PIDS, JSON.stringify([process.pid, ...pids]));
}

function arquivoDePidsEhMeu() {
  try {
    return JSON.parse(fs.readFileSync(ARQUIVO_PIDS, "utf8"))[0] === process.pid;
  } catch {
    return false;
  }
}

// Encerra o que sobrou de uma execução anterior (ex.: F5 que não deu tempo de limpar).
function limparExecucaoAnterior() {
  if (!fs.existsSync(ARQUIVO_PIDS)) return;
  try {
    const pids = JSON.parse(fs.readFileSync(ARQUIVO_PIDS, "utf8"));
    if (pids.length) aviso("encerrando a execução anterior...");
    pids.filter((pid) => pid !== process.pid).forEach(encerrarArvore);
  } catch {
    // arquivo inválido: ignora
  }
  fs.rmSync(ARQUIVO_PIDS, { force: true });
}

// Grava tudo em logs/<serviço>.log e mostra no terminal só avisos e erros.
function acompanharSaida(servico, filho) {
  const arquivo = fs.createWriteStream(path.join(PASTA_LOGS, `${servico.nome}.log`), { flags: "w" });
  const importante = /error|erro|traceback|exception|warning|suspeito|runtimeerror/i;
  const ultimas = [];
  for (const fluxo of [filho.stdout, filho.stderr]) {
    readline.createInterface({ input: fluxo }).on("line", (linha) => {
      arquivo.write(linha + "\n");
      ultimas.push(linha);
      if (ultimas.length > 15) ultimas.shift();
      if (importante.test(linha)) console.log(cor(servico.cor, `[${servico.nome}] `) + linha);
    });
  }
  return ultimas;
}

// ------------------------------------------------------------ encerramento

function encerrarTudo(codigo = 0) {
  if (encerrando) return;
  encerrando = true;
  for (const { filho } of [...processos].reverse()) {
    if (filho.exitCode === null) encerrarArvore(filho.pid);
  }
  if (arquivoDePidsEhMeu()) fs.rmSync(ARQUIVO_PIDS, { force: true });
  if (processos.some((p) => p.nome !== "expo")) aviso("serviços encerrados.");
  process.exit(codigo);
}

process.on("SIGINT", () => encerrarTudo(0));
process.on("SIGTERM", () => encerrarTudo(0));
process.on("SIGHUP", () => encerrarTudo(0));
process.on("exit", () => {
  if (!encerrando) for (const { filho } of processos) if (filho.exitCode === null) encerrarArvore(filho.pid);
});

// ------------------------------------------------------------ subida

async function subirServico(servico) {
  const pasta = path.join(RAIZ, servico.pasta);
  let executavel;
  let argumentos;
  if (servico.tipo === "node") {
    // Módulos em JavaScript: usa o mesmo Node que está rodando este arquivo.
    if (!fs.existsSync(path.join(pasta, "node_modules"))) {
      throw new Error(`dependências de ${servico.nome} não instaladas. Rode: cd ${servico.pasta} && npm install`);
    }
    executavel = process.execPath;
    argumentos = ["src/server.js"];
  } else {
    executavel = path.join(pasta, ".venv", WINDOWS ? "Scripts/python.exe" : "bin/python");
    argumentos = ["-m", "app.main"];
    if (!fs.existsSync(executavel)) {
      throw new Error(`ambiente Python de ${servico.nome} não encontrado em ${executavel}`);
    }
  }
  if (await estaNoAr(servico.saude)) {
    throw new Error(
      `a porta de ${servico.nome} já está em uso por outro processo. Feche-o (ou o terminal onde ele roda) e tente de novo.`
    );
  }

  const filho = spawn(executavel, argumentos, {
    cwd: pasta,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" },
    detached: !WINDOWS,
  });
  processos.push({ nome: servico.nome, filho });
  gravarPids();
  const ultimas = acompanharSaida(servico, filho);

  for (let i = 0; i < 40; i++) {
    if (filho.exitCode !== null) break;
    if (await estaNoAr(servico.saude)) {
      aviso(`${cor(32, "ok")} ${servico.nome}`);
      vigiar(servico, filho);
      return;
    }
    await esperar(500);
  }

  erro(`${servico.nome} não subiu. Últimas linhas de logs/${servico.nome}.log:`);
  ultimas.forEach((linha) => console.error("   " + linha));
  throw new Error(`${servico.nome} não subiu`);
}

// Se um serviço cair depois de subir, derruba tudo: o projeto não funciona pela metade.
function vigiar(servico, filho) {
  filho.on("exit", (codigo) => {
    if (encerrando) return;
    erro(`${servico.nome} parou (código ${codigo}). Encerrando tudo. Veja logs/${servico.nome}.log`);
    encerrarTudo(1);
  });
}

// IP do computador na rede local (Wi-Fi/cabo), ignorando VPNs e adaptadores virtuais.
// Sem isso o Expo pode anunciar o IP de uma VPN (ex.: Radmin) e o celular fica
// preso em "Building 100%", sem conseguir baixar o app nem falar com o backend.
function ipDaRedeLocal() {
  if (process.env.PARABON_IP) return process.env.PARABON_IP;
  const virtual = /vpn|radmin|hamachi|zerotier|tailscale|virtual|vbox|vmware|vethernet|wsl|hyper-v|loopback|docker/i;
  const privado = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;
  const candidatos = [];
  for (const [nome, enderecos] of Object.entries(os.networkInterfaces())) {
    if (virtual.test(nome)) continue;
    for (const e of enderecos || []) {
      if (e.family === "IPv4" && !e.internal && privado.test(e.address)) {
        candidatos.push({ nome, ip: e.address, wifi: /wi-?fi|wlan|wireless/i.test(nome) });
      }
    }
  }
  candidatos.sort((a, b) => Number(b.wifi) - Number(a.wifi));
  return candidatos[0]?.ip;
}

function subirExpo() {
  const ip = ipDaRedeLocal();
  const env = { ...process.env };
  if (ip) {
    env.REACT_NATIVE_PACKAGER_HOSTNAME = ip;
    aviso(`backend pronto. Abrindo o Expo em ${ip} (o celular precisa estar nesta mesma rede)...\n`);
  } else {
    aviso("backend pronto. Abrindo o Expo (não achei o IP do Wi-Fi; defina PARABON_IP se o celular não conectar)...\n");
  }
  // Opções extras vão direto para o Expo (ex.: npm start -- --clear).
  const extras = process.argv.slice(2).filter((arg) => !["--sem-expo", "--verificar"].includes(arg));
  // --tunnel (ou --localhost) substitui o --lan padrão.
  const modo = extras.some((arg) => ["--tunnel", "--localhost", "--lan"].includes(arg)) ? [] : ["--lan"];
  const filho = spawn(WINDOWS ? "npx.cmd" : "npx", ["expo", "start", ...modo, ...extras], {
    cwd: path.join(RAIZ, "frontend"),
    stdio: "inherit",
    shell: WINDOWS,
    env,
  });
  processos.push({ nome: "expo", filho });
  gravarPids();
  filho.on("exit", (codigo) => {
    if (!encerrando) encerrarTudo(codigo ?? 0);
  });
  prepararApp(ip || "127.0.0.1").catch((falha) => erro(`não consegui preparar o app: ${falha.message}`));
}

function baixar(url, cabecalhos = {}) {
  return new Promise((resolver, rejeitar) => {
    const pedido = http.get(url, { headers: cabecalhos, timeout: 600000 }, (resposta) => {
      const partes = [];
      resposta.on("data", (parte) => partes.push(parte));
      resposta.on("end", () =>
        resposta.statusCode === 200
          ? resolver(Buffer.concat(partes).toString("utf8"))
          : rejeitar(new Error(`HTTP ${resposta.statusCode} em ${url}`))
      );
    });
    pedido.on("timeout", () => pedido.destroy(new Error("tempo esgotado")));
    pedido.on("error", rejeitar);
  });
}

// Monta o app exatamente como o Expo Go vai pedir (Android/Hermes) ANTES de o celular ler o QR.
// Sem isso, a primeira montagem demora e o Expo Go desiste com "Failed to download remote update".
// Também confirma que o endereço do Wi-Fi responde.
async function prepararApp(ip) {
  const base = `http://${ip}:8081`;
  for (let i = 0; i < 300 && !(await estaNoAr(`${base}/status`)); i++) {
    if (encerrando) return;
    await esperar(1000);
  }
  aviso(cor(33, "montando o app para o celular... NÃO leia o QR ainda."));
  const manifesto = JSON.parse(
    await baixar(`${base}/`, { "expo-platform": "android", accept: "application/expo+json,application/json" })
  );
  const url = manifesto.launchAsset?.url;
  if (!url) throw new Error("o Expo não informou o endereço do app");
  const inicio = Date.now();
  await baixar(url);
  aviso(cor(32, `APP PRONTO (${Math.round((Date.now() - inicio) / 1000)}s). Agora leia o QR no Expo Go.`));
  aviso(`ou digite no Expo Go: exp://${ip}:8081  (não use a lista de recentes)`);
}

async function main() {
  fs.mkdirSync(PASTA_LOGS, { recursive: true });
  limparExecucaoAnterior();
  gravarPids();

  for (const servico of SERVICOS) {
    await subirServico(servico);
  }

  if (SO_VERIFICAR) {
    aviso("verificação concluída: todos os serviços responderam.");
    encerrarTudo(0);
  } else if (SEM_EXPO) {
    aviso("backend pronto (sem Expo). Ctrl+C encerra.");
  } else {
    subirExpo();
  }
}

main().catch((falha) => {
  erro(falha.message);
  encerrarTudo(1);
});
