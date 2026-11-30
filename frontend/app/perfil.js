// Tela "Perfil e configurações" (abre tocando na letrinha/foto da tela inicial).
//
// O que tem aqui, de cima para baixo:
//   - Meus dados: nome, CPF/CNPJ, nascimento, e-mail e telefone (vêm decifrados só para a própria pessoa).
//     "Alterar e-mail e telefone" pede a senha antes de gravar (o servidor cifra de novo).
//   - Minha conta: banco, agência e conta, com "Compartilhar dados da conta".
//   - Segurança:
//       Trocar senha (desconecta os outros aparelhos)
//       Autenticação em duas etapas, liga e desliga (app autenticador + códigos de reserva)
//       Reconhecimento facial (abre a tela do rosto)
//       Aparelhos conectados (desconectar um ou todos os outros)
//   - Privacidade: abrir o app com o saldo escondido, termos de uso e LGPD.
//   - Sobre o app: versão, SDK e se o servidor está respondendo.
//   - Sair da conta.
// Nada de regra aqui: quem decide e confere senha/código é o servidor de autenticação.

import Constants from "expo-constants";
import { useFocusEffect, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { Sheet } from "../components/cartoes";
import theme from "../constants/theme";
import { apiRequest, removeToken } from "../services/api";

// Preferência guardada no cofre do celular (a tela inicial lê a mesma chave).
const CHAVE_ESCONDER_SALDO = "parabon_esconder_saldo";

const soNumeros = (t) => String(t || "").replace(/\D/g, "");

// Máscaras só para exibir (o servidor devolve só números).
const mostrarCpf = (v) => (v ? soNumeros(v).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : "—");
const mostrarCnpj = (v) => (v ? soNumeros(v).replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5") : "—");
const mostrarTelefone = (v) => {
  const n = soNumeros(v);
  if (n.length === 11) return n.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (n.length === 10) return n.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return v || "—";
};
const mostrarData = (v) => (v ? String(v).slice(0, 10).split("-").reverse().join("/") : "—");
const mostrarDataHora = (v) => {
  if (!v) return "—";
  const [d, h] = String(v).split("T");
  return `${mostrarData(d)} às ${(h || "").slice(0, 5)}`;
};

// Linha de informação (rótulo à esquerda, valor à direita).
function Info({ label, value }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

// Linha que abre algo (ícone, título, explicação curta e a setinha).
function Opcao({ icon, title, hint, onPress, right, danger }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.option, pressed && onPress && styles.pressed]}
    >
      <View style={[styles.optionIcon, danger && styles.optionIconDanger]}>
        <Icon name={icon} size={20} color={danger ? theme.colors.white : theme.colors.burgundy} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.optionTitle, danger && { color: theme.colors.wine }]}>{title}</Text>
        {hint ? <Text style={styles.optionHint}>{hint}</Text> : null}
      </View>
      {right !== undefined ? right : onPress ? <Icon name="chevron-forward" size={18} /> : null}
    </Pressable>
  );
}

export default function Perfil() {
  const router = useRouter();

  const [cliente, setCliente] = useState(null);
  const [conta, setConta] = useState(null);
  const [twoFactor, setTwoFactor] = useState(null); // situação da autenticação em duas etapas
  const [sessions, setSessions] = useState(null);
  const [serverOk, setServerOk] = useState(null);
  const [hideBalance, setHideBalance] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Qual folha (de baixo para cima) está aberta: contato, senha, 2fa, sessoes, termos.
  const [sheet, setSheet] = useState(null);

  // Carrega tudo em paralelo; o que falhar só mostra o aviso naquele bloco.
  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const [me, fa, ses, saude, pref] = await Promise.all([
        apiRequest("/api/clientes/me"),
        apiRequest("/api/auth/2fa").catch((e) => ({ available: false, reason: e.message })),
        apiRequest("/api/auth/sessoes").catch(() => null),
        apiRequest("/api/health").then(() => true).catch(() => false),
        SecureStore.getItemAsync(CHAVE_ESCONDER_SALDO).catch(() => null),
      ]);
      setCliente(me.cliente);
      setConta(me.contas?.[0] || null);
      setTwoFactor(fa);
      setSessions(ses?.sessions || null);
      setServerOk(saude);
      setHideBalance(pref === "1");
    } catch (e) {
      setError(e.message || "Não foi possível carregar seus dados.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Guardar a preferência de abrir com o saldo escondido.
  async function trocarEsconderSaldo(valor) {
    setHideBalance(valor);
    await SecureStore.setItemAsync(CHAVE_ESCONDER_SALDO, valor ? "1" : "0").catch(() => {});
  }

  async function compartilharConta() {
    if (!conta) return;
    const linhas = [
      `Parabon Bank (${conta.bankCode || "—"})`,
      cliente?.fullName,
      cliente?.personType === "PJ" ? `CNPJ ${mostrarCnpj(cliente?.cnpj)}` : null,
      `Agência ${conta.agency}${conta.agencyDigit ? `-${conta.agencyDigit}` : ""}`,
      `Conta ${conta.accountNumber}-${conta.accountDigit}`,
    ].filter(Boolean);
    await Share.share({ message: linhas.join("\n") });
  }

  function sair() {
    Alert.alert("Sair da conta", "Você vai precisar entrar de novo com sua senha.", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Sair",
        style: "destructive",
        onPress: async () => {
          // Avisa o servidor para encerrar a sessão; mesmo que ele não responda, apaga as chaves do celular.
          await apiRequest("/api/auth/logout", { method: "POST" }).catch(() => {});
          await removeToken();
          router.replace("/");
        },
      },
    ]);
  }

  if (loading && !cliente) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color={theme.colors.burgundy} />
      </View>
    );
  }

  const ehEmpresa = cliente?.personType === "PJ";
  const versao = Constants.expoConfig?.version || "1.0.0";
  const sdk = Constants.expoConfig?.sdkVersion || "54";
  const outrosAparelhos = (sessions || []).filter((s) => !s.current).length;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      {/* Cabeçalho com a letrinha grande e o nome */}
      <View style={styles.hero}>
        <View style={styles.bigAvatar}>
          <Text style={styles.bigAvatarText}>{cliente?.fullName?.charAt(0)?.toUpperCase() || "U"}</Text>
        </View>
        <Text style={styles.heroName}>{cliente?.socialName || cliente?.fullName || "Cliente"}</Text>
        <Text style={styles.heroNote}>
          {ehEmpresa ? "Conta empresarial" : "Conta pessoal"}
          {cliente?.createdAt ? ` · cliente desde ${mostrarData(cliente.createdAt)}` : ""}
        </Text>
      </View>

      {error ? (
        <View style={styles.section}>
          <Text style={styles.errorText}>{error}</Text>
          <Button title="Tentar de novo" variant="secondary" onPress={load} />
        </View>
      ) : null}

      {/* ---------------------------------------------------------------- Meus dados */}
      <Text style={styles.sectionTitle}>Meus dados</Text>
      <View style={styles.section}>
        <Info label={ehEmpresa ? "Razão social" : "Nome"} value={cliente?.fullName || "—"} />
        {cliente?.socialName ? <Info label={ehEmpresa ? "Nome fantasia" : "Nome social"} value={cliente.socialName} /> : null}
        {ehEmpresa ? <Info label="CNPJ" value={mostrarCnpj(cliente?.cnpj)} /> : <Info label="CPF" value={mostrarCpf(cliente?.cpf)} />}
        {!ehEmpresa ? <Info label="Nascimento" value={mostrarData(cliente?.birthDate)} /> : null}
        <Info label="E-mail" value={cliente?.email || "—"} />
        <Info label="Telefone" value={mostrarTelefone(cliente?.phone)} />
        <Info label="Último acesso" value={mostrarDataHora(cliente?.lastAccessAt)} />
        <Opcao icon="create-outline" title="Alterar e-mail e telefone" hint="Pede sua senha para confirmar" onPress={() => setSheet("contato")} />
      </View>

      {/* ---------------------------------------------------------------- Minha conta */}
      <Text style={styles.sectionTitle}>Minha conta</Text>
      <View style={styles.section}>
        <Info label="Banco" value={`Parabon Bank${conta?.bankCode ? ` (${conta.bankCode})` : ""}`} />
        <Info label="Agência" value={conta ? `${conta.agency}${conta.agencyDigit ? `-${conta.agencyDigit}` : ""}` : "—"} />
        <Info label="Conta" value={conta ? `${conta.accountNumber}-${conta.accountDigit}` : "—"} />
        <Opcao icon="share-social-outline" title="Compartilhar dados da conta" hint="Para receber transferências" onPress={compartilharConta} />
      </View>

      {/* ---------------------------------------------------------------- Segurança */}
      <Text style={styles.sectionTitle}>Segurança</Text>
      <View style={styles.section}>
        <Opcao icon="key-outline" title="Trocar senha" hint="Os outros aparelhos são desconectados" onPress={() => setSheet("senha")} />
        <Opcao
          icon="shield-checkmark-outline"
          title="Autenticação em duas etapas"
          hint={
            !twoFactor?.available
              ? twoFactor?.reason || "Indisponível no momento"
              : twoFactor.enabled
                ? `Ativada · ${twoFactor.backupCodesLeft} código(s) de reserva`
                : "Desativada · peça um código além da senha ao entrar"
          }
          onPress={twoFactor?.available ? () => setSheet("2fa") : undefined}
          right={
            twoFactor?.available ? (
              <View style={[styles.badge, twoFactor.enabled ? styles.badgeOn : styles.badgeOff]}>
                <Text style={[styles.badgeText, twoFactor.enabled && { color: theme.colors.white }]}>
                  {twoFactor.enabled ? "Ativada" : "Desativada"}
                </Text>
              </View>
            ) : null
          }
        />
        <Opcao icon="scan-outline" title="Reconhecimento facial" hint="Entrar, confirmar e pagar com o rosto" onPress={() => router.push("/biometria")} />
        <Opcao
          icon="phone-portrait-outline"
          title="Aparelhos conectados"
          hint={sessions ? `${sessions.length} conectado(s)${outrosAparelhos ? ` · ${outrosAparelhos} além deste` : ""}` : "Ver onde sua conta está aberta"}
          onPress={() => setSheet("sessoes")}
        />
      </View>

      {/* ---------------------------------------------------------------- Privacidade */}
      <Text style={styles.sectionTitle}>Privacidade</Text>
      <View style={styles.section}>
        <Opcao
          icon="eye-off-outline"
          title="Abrir com o saldo escondido"
          hint="Na tela inicial o saldo começa como R$ ••••••"
          right={
            <Switch
              value={hideBalance}
              onValueChange={trocarEsconderSaldo}
              trackColor={{ true: theme.colors.wine, false: theme.colors.roseDust }}
              thumbColor={theme.colors.white}
            />
          }
        />
        <Opcao icon="document-text-outline" title="Termos de uso e privacidade (LGPD)" hint="Como cuidamos dos seus dados" onPress={() => setSheet("termos")} />
      </View>

      {/* ---------------------------------------------------------------- Sobre */}
      <Text style={styles.sectionTitle}>Sobre o app</Text>
      <View style={styles.section}>
        <Info label="Versão do app" value={versao} />
        <Info label="Expo SDK" value={String(sdk)} />
        <Info label="Servidor" value={serverOk === null ? "—" : serverOk ? "Funcionando" : "Fora do ar"} />
      </View>

      <View style={styles.section}>
        <Opcao icon="log-out-outline" title="Sair da conta" danger onPress={sair} right={null} />
      </View>

      <Text style={styles.footer}>Parabon Bank · versão {versao}</Text>

      {/* Folhas que sobem de baixo */}
      <ContatoSheet visible={sheet === "contato"} cliente={cliente} onClose={() => setSheet(null)} onDone={load} />
      <SenhaSheet visible={sheet === "senha"} onClose={() => setSheet(null)} onDone={load} />
      <DoisFatoresSheet visible={sheet === "2fa"} status={twoFactor} onClose={() => setSheet(null)} onDone={load} />
      <SessoesSheet visible={sheet === "sessoes"} sessions={sessions} onClose={() => setSheet(null)} onDone={load} />
      <TermosSheet visible={sheet === "termos"} onClose={() => setSheet(null)} />
    </ScrollView>
  );
}

// ------------------------------------------------------------ alterar e-mail e telefone
function ContatoSheet({ visible, cliente, onClose, onDone }) {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  // Toda vez que abre, começa com os dados atuais e a senha vazia.
  useEffect(() => {
    if (!visible) return;
    setEmail(cliente?.email || "");
    setPhone(soNumeros(cliente?.phone));
    setPassword("");
    setErrors({});
  }, [visible, cliente]);

  async function salvar() {
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest("/api/auth/contato", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), phone: soNumeros(phone), password }),
      });
      onClose();
      Alert.alert("Pronto", r.message);
      onDone();
    } catch (e) {
      setErrors(e.errors || { password: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="E-mail e telefone">
      <Input label="E-mail" value={email} onChangeText={setEmail} keyboardType="email-address" error={errors.email} />
      <Input label="Telefone com DDD" value={phone} onChangeText={(t) => setPhone(soNumeros(t))} keyboardType="phone-pad" maxLength={11} error={errors.phone} />
      <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
      <Button title="Salvar" onPress={salvar} loading={sending} />
    </Sheet>
  );
}

// ------------------------------------------------------------ trocar senha
function SenhaSheet({ visible, onClose, onDone }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirma, setConfirma] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  function fechar() {
    setAtual("");
    setNova("");
    setConfirma("");
    setErrors({});
    onClose();
  }

  async function trocar() {
    // Confere o básico aqui só para ajudar; a regra de verdade (força da senha) é do servidor.
    if (nova !== confirma) return setErrors({ confirmPassword: "As senhas não são iguais." });
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest("/api/auth/senha/trocar", {
        method: "POST",
        body: JSON.stringify({ currentPassword: atual, newPassword: nova, confirmPassword: confirma }),
      });
      fechar();
      Alert.alert("Senha trocada", r.message);
      onDone();
    } catch (e) {
      setErrors(e.errors || { currentPassword: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={fechar} title="Trocar senha">
      <Input label="Senha atual" value={atual} onChangeText={setAtual} secureTextEntry error={errors.currentPassword || errors.password} />
      <Input label="Nova senha" value={nova} onChangeText={setNova} secureTextEntry error={errors.newPassword} />
      <Input label="Repita a nova senha" value={confirma} onChangeText={setConfirma} secureTextEntry error={errors.confirmPassword} />
      <Text style={styles.sheetNote}>Por segurança, os outros aparelhos conectados saem da conta.</Text>
      <Button title="Trocar senha" onPress={trocar} loading={sending} />
    </Sheet>
  );
}

// ------------------------------------------------------------ autenticação em duas etapas
// Ligar:     senha -> chave/link para o app autenticador -> código de 6 números -> códigos de reserva.
// Desligar:  senha + código do app (ou um código de reserva).
// Reserva:   senha + código -> 8 códigos novos (os antigos deixam de valer).
function DoisFatoresSheet({ visible, status, onClose, onDone }) {
  const [etapa, setEtapa] = useState("inicio"); // inicio | chave | reserva
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState(null); // { secret, otpauthUrl }
  const [backupCodes, setBackupCodes] = useState(null);
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  function fechar() {
    setEtapa("inicio");
    setPassword("");
    setCode("");
    setSetup(null);
    setBackupCodes(null);
    setErrors({});
    onClose();
  }

  // Envia e trata erro do mesmo jeito em todas as etapas.
  async function enviar(rota, corpo, depois) {
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest(rota, { method: "POST", body: JSON.stringify(corpo) });
      await depois(r);
    } catch (e) {
      setErrors(e.errors || { code: e.message });
    } finally {
      setSending(false);
    }
  }

  const iniciar = () =>
    enviar("/api/auth/2fa/iniciar", { password }, (r) => {
      setSetup(r);
      setPassword("");
      setEtapa("chave");
    });

  const confirmar = () =>
    enviar("/api/auth/2fa/confirmar", { code: soNumeros(code) }, (r) => {
      setBackupCodes(r.backupCodes);
      setCode("");
      setEtapa("reserva");
      onDone();
    });

  const desativar = () =>
    enviar("/api/auth/2fa/desativar", { password, code: code.trim() }, (r) => {
      fechar();
      Alert.alert("Duas etapas", r.message);
      onDone();
    });

  const novosCodigos = () =>
    enviar("/api/auth/2fa/codigos", { password, code: code.trim() }, (r) => {
      setBackupCodes(r.backupCodes);
      setPassword("");
      setCode("");
      setEtapa("reserva");
      onDone();
    });

  async function abrirApp() {
    // otpauth:// abre direto no Google Authenticator, Microsoft Authenticator, Authy...
    const ok = await Linking.canOpenURL(setup.otpauthUrl).catch(() => false);
    if (ok) return Linking.openURL(setup.otpauthUrl);
    Alert.alert("App autenticador", "Não achamos um app autenticador. Instale um (ex.: Google Authenticator) ou copie a chave.");
  }

  const ativo = status?.enabled;

  return (
    <Sheet visible={visible} onClose={fechar} title="Autenticação em duas etapas">
      {etapa === "reserva" ? (
        <View>
          <Text style={styles.sheetText}>
            Guarde estes códigos num lugar seguro. Cada um vale uma vez e serve para entrar se você perder o celular.
          </Text>
          <View style={styles.codesBox}>
            {(backupCodes || []).map((c) => (
              <Text key={c} style={styles.codeText}>{c}</Text>
            ))}
          </View>
          <Button
            title="Compartilhar / salvar códigos"
            variant="secondary"
            onPress={() => Share.share({ message: `Códigos de reserva do Parabon Bank:\n${(backupCodes || []).join("\n")}` })}
          />
          <Button title="Já guardei" onPress={fechar} />
        </View>
      ) : etapa === "chave" ? (
        <View>
          <Text style={styles.sheetText}>1. Adicione o Parabon Bank no seu app autenticador:</Text>
          <Button title="Abrir no app autenticador" variant="secondary" onPress={abrirApp} />
          <Text style={styles.sheetText}>Ou digite esta chave no app:</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Compartilhar chave"
            onPress={() => Share.share({ message: setup.secret.replace(/\s/g, "") })}
            style={styles.secretBox}
          >
            <Text style={styles.secretText}>{setup?.secret}</Text>
            <Icon name="copy-outline" size={18} />
          </Pressable>
          <Text style={styles.sheetText}>2. Digite o código de 6 números que aparecer:</Text>
          <Input label="Código" value={code} onChangeText={(t) => setCode(soNumeros(t))} keyboardType="number-pad" maxLength={6} error={errors.code} />
          <Button title="Ativar" onPress={confirmar} loading={sending} />
        </View>
      ) : ativo ? (
        <View>
          <View style={styles.statusLine}>
            <Icon name="shield-checkmark" size={22} color={theme.colors.wine} />
            <Text style={styles.statusText}>
              Ativada{status.enabledAt ? ` desde ${mostrarData(status.enabledAt)}` : ""}. Restam {status.backupCodesLeft} código(s) de reserva.
            </Text>
          </View>
          <Text style={styles.sheetText}>Para desativar ou gerar códigos novos, confirme a senha e um código do app (ou de reserva).</Text>
          <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
          <Input label="Código do app ou de reserva" value={code} onChangeText={setCode} autoCapitalize="characters" maxLength={11} error={errors.code} />
          <Button title="Gerar novos códigos de reserva" variant="secondary" onPress={novosCodigos} loading={sending} />
          <Button title="Desativar duas etapas" onPress={desativar} loading={sending} />
        </View>
      ) : (
        <View>
          <Text style={styles.sheetText}>
            Com as duas etapas ligadas, entrar na conta pede a senha e também um código que muda a cada 30 segundos
            no seu app autenticador. Mesmo que alguém descubra sua senha, não entra.
          </Text>
          <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password || errors.code} />
          <Button title="Começar a ativação" onPress={iniciar} loading={sending} />
        </View>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------ aparelhos conectados
function SessoesSheet({ visible, sessions, onClose, onDone }) {
  const [busy, setBusy] = useState(null);

  async function encerrar(rota, chave) {
    try {
      setBusy(chave);
      const r = await apiRequest(rota, { method: "POST" });
      Alert.alert("Aparelhos", r.message);
      onDone();
    } catch (e) {
      Alert.alert("Não deu certo", e.message);
    } finally {
      setBusy(null);
    }
  }

  const outros = (sessions || []).filter((s) => !s.current);

  return (
    <Sheet visible={visible} onClose={onClose} title="Aparelhos conectados">
      {!sessions ? (
        <Text style={styles.sheetText}>Não foi possível carregar a lista agora.</Text>
      ) : (
        sessions.map((s) => (
          <View key={s.id} style={styles.sessionRow}>
            <Icon name={s.current ? "phone-portrait" : "phone-portrait-outline"} size={22} />
            <View style={{ flex: 1 }}>
              <Text style={styles.optionTitle}>{s.current ? "Este aparelho" : "Outro aparelho"}</Text>
              <Text style={styles.optionHint}>
                Entrou {mostrarDataHora(s.startedAt)} · último uso {mostrarDataHora(s.lastUse)}
                {s.ip ? ` · IP ${s.ip}` : ""}
              </Text>
            </View>
            {!s.current ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Desconectar aparelho"
                onPress={() => encerrar(`/api/auth/sessoes/${s.id}/encerrar`, s.id)}
                disabled={busy !== null}
              >
                {busy === s.id ? <ActivityIndicator color={theme.colors.burgundy} /> : <Text style={styles.link}>Desconectar</Text>}
              </Pressable>
            ) : null}
          </View>
        ))
      )}
      {outros.length ? (
        <Button
          title="Desconectar todos os outros"
          onPress={() => encerrar("/api/auth/sessoes/encerrar-outras", "todos")}
          loading={busy === "todos"}
        />
      ) : null}
    </Sheet>
  );
}

// ------------------------------------------------------------ termos e LGPD
function TermosSheet({ visible, onClose }) {
  const itens = [
    ["Quais dados usamos", "Nome, documento, nascimento, e-mail, telefone, movimentações e, se você cadastrar, o modelo do seu rosto."],
    ["Como guardamos", "Documento, e-mail, telefone e o rosto ficam cifrados (AES-256). Para buscar, usamos uma impressão digital (HMAC), nunca o dado aberto."],
    ["Para que usamos", "Para abrir e manter sua conta, prevenir fraude e cumprir regras do Banco Central. Não vendemos seus dados."],
    ["Seus direitos (LGPD)", "Ver, corrigir, levar e pedir a exclusão dos seus dados. O rosto você apaga quando quiser em Reconhecimento facial."],
    ["Registro de segurança", "Entradas, trocas de senha e mudanças de segurança ficam registradas para sua proteção."],
  ];
  return (
    <Sheet visible={visible} onClose={onClose} title="Termos e privacidade">
      {itens.map(([t, d]) => (
        <View key={t} style={{ marginBottom: theme.spacing.md }}>
          <Text style={styles.optionTitle}>{t}</Text>
          <Text style={styles.sheetText}>{d}</Text>
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  center: { alignItems: "center", justifyContent: "center" },
  content: { padding: theme.spacing.lg, paddingTop: 56, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  pressed: { opacity: 0.7 },

  // Cabeçalho vinho com a letra grande.
  hero: { backgroundColor: theme.colors.burgundy, borderRadius: 20, padding: theme.spacing.lg, alignItems: "center", marginBottom: theme.spacing.lg },
  bigAvatar: { width: 76, height: 76, borderRadius: 38, backgroundColor: theme.colors.roseDust, alignItems: "center", justifyContent: "center", marginBottom: theme.spacing.sm },
  bigAvatarText: { color: theme.colors.burgundy, fontSize: 32, fontWeight: "700" },
  heroName: { color: theme.colors.white, fontSize: theme.fontSize.large, fontWeight: "700", textAlign: "center" },
  heroNote: { color: theme.colors.roseDust, fontSize: theme.fontSize.small, marginTop: 4 },

  sectionTitle: { color: theme.colors.espresso, fontSize: theme.fontSize.medium, fontWeight: "700", marginBottom: theme.spacing.sm, marginTop: theme.spacing.sm },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  errorText: { color: theme.colors.wine, marginBottom: theme.spacing.sm },

  infoRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.cream, gap: theme.spacing.md },
  infoLabel: { color: theme.colors.espresso, opacity: 0.7, fontSize: theme.fontSize.small },
  infoValue: { color: theme.colors.espresso, fontSize: theme.fontSize.small, fontWeight: "700", flexShrink: 1, textAlign: "right" },

  option: { flexDirection: "row", alignItems: "center", gap: theme.spacing.md, paddingVertical: 10 },
  optionIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  optionIconDanger: { backgroundColor: theme.colors.wine },
  optionTitle: { color: theme.colors.espresso, fontSize: theme.fontSize.medium, fontWeight: "700" },
  optionHint: { color: theme.colors.espresso, opacity: 0.7, fontSize: 13, marginTop: 2 },

  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: theme.radius.pill },
  badgeOn: { backgroundColor: theme.colors.wine },
  badgeOff: { backgroundColor: theme.colors.cream },
  badgeText: { fontSize: 12, fontWeight: "700", color: theme.colors.burgundy },

  footer: { textAlign: "center", color: theme.colors.espresso, opacity: 0.5, fontSize: 12, marginTop: theme.spacing.md },

  // Dentro das folhas.
  sheetText: { color: theme.colors.espresso, fontSize: theme.fontSize.small, lineHeight: 20, marginBottom: theme.spacing.md },
  sheetNote: { color: theme.colors.espresso, opacity: 0.7, fontSize: 13, marginBottom: theme.spacing.md },
  secretBox: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: theme.colors.cream, borderRadius: theme.radius.medium, padding: theme.spacing.md, marginBottom: theme.spacing.md },
  secretText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 15, letterSpacing: 1, flexShrink: 1 },
  codesBox: { flexDirection: "row", flexWrap: "wrap", gap: 8, backgroundColor: theme.colors.cream, borderRadius: theme.radius.medium, padding: theme.spacing.md, marginBottom: theme.spacing.md },
  codeText: { width: "47%", color: theme.colors.burgundy, fontWeight: "700", fontSize: 15, letterSpacing: 1, textAlign: "center", paddingVertical: 4 },
  statusLine: { flexDirection: "row", alignItems: "center", gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  statusText: { flex: 1, color: theme.colors.espresso, fontWeight: "700" },
  sessionRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing.md, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.cream },
  link: { color: theme.colors.burgundy, fontWeight: "700", textDecorationLine: "underline" },
});
