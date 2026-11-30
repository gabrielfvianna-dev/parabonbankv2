// Tela "Reconhecimento facial": cadastrar, testar e apagar o rosto.
//
// Antes de cadastrar, a pessoa lê o termo (o rosto é dado sensível pela LGPD) e marca que aceita.
// O cadastro pede a SENHA (o rosto ainda não existe) e 3 fotos guiadas: de frente e virando para cada
// lado (prova de vida). O servidor guarda só a "assinatura" do rosto, cifrada; as fotos são descartadas.
// Depois disso o rosto vale no lugar da senha no app inteiro e para entrar no app.
// "Apagar meu rosto" apaga a assinatura de verdade (LGPD: direito de eliminação).
// "Pagar com o rosto em lojas": desligado por padrão. Ligado, a pessoa paga na maquininha de outra pessoa
// só com o CPF e o rosto, até o limite por compra que escolher aqui (com a senha).

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import Button from "../components/Button";
import FaceCapture from "../components/FaceCapture";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { forgetFaceStatus, loadFaceStatus, verifyFace } from "../components/FaceButton";
import { onlyMoney, moneyToApi } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const quando = (dt) => (dt ? `${dt.slice(8, 10)}/${dt.slice(5, 7)}/${dt.slice(0, 4)} às ${dt.slice(11, 16)}` : "nunca");

export default function Biometria() {
  const router = useRouter();
  const [status, setStatus] = useState(null);
  const [consent, setConsent] = useState(false);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [camera, setCamera] = useState(null); // "enroll" | "verify" | null
  const [busy, setBusy] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [storeOn, setStoreOn] = useState(false);
  const [storeLimit, setStoreLimit] = useState("200");
  const [storePassword, setStorePassword] = useState("");
  const [storeSaving, setStoreSaving] = useState(false);

  const load = useCallback(async () => {
    const s = await loadFaceStatus(true);
    setStatus(s);
    if (s?.storePayments) {
      setStoreOn(s.storePayments.enabled);
      setStoreLimit(String(s.storePayments.limit).replace(".", ","));
    }
  }, []);

  // Salva "pagar com o rosto em lojas" (liga/desliga + limite), com a senha.
  async function saveStores() {
    try {
      setStoreSaving(true);
      const r = await apiRequest("/api/biometria/lojas", {
        method: "POST",
        body: JSON.stringify({ enabled: storeOn, limit: moneyToApi(storeLimit), password: storePassword }),
      });
      setStorePassword("");
      forgetFaceStatus();
      await load();
      Alert.alert("Face Pay em lojas", r.message);
    } catch (e) {
      Alert.alert("Face Pay em lojas", e.message);
    } finally {
      setStoreSaving(false);
    }
  }

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Começar o cadastro: confere o básico aqui (o servidor confere tudo de novo).
  function startEnroll() {
    const e = {};
    if (!consent) e.consent = "Leia e aceite o termo para continuar.";
    if (!password) e.password = "Digite sua senha.";
    setErrors(e);
    if (Object.keys(e).length) return;
    setCameraError("");
    setCamera("enroll");
  }

  async function onPhotos(photos) {
    try {
      setBusy(true);
      setCameraError("");
      if (camera === "enroll") {
        const r = await apiRequest("/api/biometria/cadastrar", {
          method: "POST",
          body: JSON.stringify({ photos, consent: true, password }),
        });
        setCamera(null);
        setPassword("");
        forgetFaceStatus();
        await load();
        Alert.alert("Pronto!", r.message);
      } else {
        await verifyFace(photos, "TESTE");
        setCamera(null);
        Alert.alert("Tudo certo", "Reconhecemos o seu rosto.");
      }
    } catch (e) {
      // Senha errada: volta para a tela; problema na foto: mostra na câmera para tentar de novo.
      if (e.errors?.password || e.errors?.consent) {
        setCamera(null);
        setErrors(e.errors);
      } else {
        setCameraError(e.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function erase() {
    if (!password) return setErrors({ password: "Digite sua senha para apagar." });
    Alert.alert("Apagar meu rosto", "Seu rosto será apagado do Parabon Bank. Para usar de novo, é preciso cadastrar.", [
      { text: "Voltar", style: "cancel" },
      {
        text: "Apagar",
        style: "destructive",
        onPress: async () => {
          try {
            const r = await apiRequest("/api/biometria/apagar", { method: "POST", body: JSON.stringify({ password }) });
            setPassword("");
            forgetFaceStatus();
            await load();
            Alert.alert("Rosto apagado", r.message);
          } catch (e) {
            setErrors(e.errors || { password: e.message });
          }
        },
      },
    ]);
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Reconhecimento facial</Text>
        <Text style={styles.subtitle}>Use o seu rosto para entrar no app, confirmar Pix, pagamentos e tudo que pede senha.</Text>

        {!status ? (
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
        ) : status.available === false ? (
          <View style={styles.section}>
            <Text style={styles.text}>{status.reason || "O reconhecimento facial ainda não está disponível."}</Text>
          </View>
        ) : status.enrolled ? (
          <>
            <View style={styles.hero}>
              <Icon name="happy-outline" size={36} color={theme.colors.cream} />
              <View style={{ flex: 1 }}>
                <Text style={styles.heroTitle}>Rosto cadastrado</Text>
                <Text style={styles.heroText}>Desde {quando(status.enrolledAt)} · último uso {quando(status.lastUse)}</Text>
              </View>
            </View>
            {status.lockedUntil && (
              <Text style={styles.warn}>
                Rosto bloqueado até {quando(status.lockedUntil)} por tentativas que não conferiram. Use a senha até lá.
              </Text>
            )}
            <Button title="Testar meu rosto" onPress={() => { setCameraError(""); setCamera("verify"); }} />
            <View style={{ height: theme.spacing.lg }} />

            {/* Pagar com o rosto em lojas (maquininha de outra pessoa) */}
            {status.storePayments && (
              <View style={styles.section}>
                <View style={styles.storeRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sectionTitle}>Pagar com o rosto em lojas</Text>
                    <Text style={styles.text}>Na maquininha de outra pessoa, você paga só com o CPF e o rosto.</Text>
                  </View>
                  <Switch
                    value={storeOn}
                    onValueChange={setStoreOn}
                    trackColor={{ true: theme.colors.burgundy, false: theme.colors.roseDust }}
                    thumbColor={theme.colors.white}
                  />
                </View>
                {storeOn && (
                  <Input label="Limite por compra (até R$ 2.000)" value={storeLimit} onChangeText={(t) => setStoreLimit(onlyMoney(t))} keyboardType="decimal-pad" />
                )}
                <Input label="Sua senha (para salvar)" value={storePassword} onChangeText={setStorePassword} secureTextEntry />
                <Button title="Salvar" variant="secondary" onPress={saveStores} loading={storeSaving} disabled={!storePassword} />
              </View>
            )}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Cadastrar de novo ou apagar</Text>
              <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
              <Button title="Cadastrar o rosto de novo" variant="secondary" onPress={() => { setConsent(true); startEnroll(); }} />
              <Pressable onPress={erase} style={styles.eraseLink}>
                <Icon name="trash-outline" size={16} color={theme.colors.wine} />
                <Text style={styles.eraseText}>Apagar meu rosto</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            {/* Como funciona + termo (LGPD) */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Como funciona</Text>
              {[
                ["scan-outline", "Tiramos 3 fotos: de frente e virando o rosto para cada lado (é a prova de que é você ali, e não uma foto)."],
                ["lock-closed-outline", "Guardamos só uma \"assinatura\" do rosto (números), cifrada. As fotos são apagadas na hora."],
                ["finger-print-outline", "Depois, o rosto vale no lugar da senha: para entrar, fazer Pix, pagar e confirmar operações."],
                ["trash-outline", "Você pode apagar o seu rosto quando quiser, aqui mesmo."],
              ].map(([icone, texto]) => (
                <View key={icone} style={styles.how}>
                  <Icon name={icone} size={20} />
                  <Text style={styles.text}>{texto}</Text>
                </View>
              ))}
            </View>

            <Pressable onPress={() => setConsent(!consent)} style={styles.check}>
              <View style={[styles.box, consent && styles.boxOn]}>
                {consent && <Icon name="checkmark" size={14} color={theme.colors.white} />}
              </View>
              <Text style={styles.checkText}>
                Autorizo o Parabon Bank a tratar a minha biometria facial (dado pessoal sensível, LGPD art. 11) somente para
                confirmar a minha identidade no app. Sei que posso apagar a qualquer momento.
              </Text>
            </Pressable>
            {errors.consent ? <Text style={styles.error}>{errors.consent}</Text> : null}

            <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
            <Button title="Cadastrar meu rosto" onPress={startEnroll} />
          </>
        )}
      </ScrollView>

      <FaceCapture
        visible={Boolean(camera)}
        mode={camera === "enroll" ? "enroll" : "verify"}
        title={camera === "enroll" ? "Cadastrar rosto" : "Testar rosto"}
        busy={busy}
        error={cameraError}
        onCancel={() => setCamera(null)}
        onDone={onPhotos}
      />
    </View>
  );
}

// Mesmos tamanhos e cores das outras telas do app.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  sectionTitle: { color: theme.colors.espresso, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.md },
  text: { color: theme.colors.espresso, fontSize: 14, flex: 1 },
  error: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm },
  warn: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.md, textAlign: "center" },
  how: { flexDirection: "row", gap: 10, alignItems: "flex-start", marginBottom: theme.spacing.md },
  hero: {
    flexDirection: "row", alignItems: "center", gap: theme.spacing.md, backgroundColor: theme.colors.burgundy,
    borderRadius: 20, padding: theme.spacing.lg, marginBottom: theme.spacing.lg,
  },
  heroTitle: { color: theme.colors.white, fontSize: 18, fontWeight: "700" },
  heroText: { color: theme.colors.roseDust, fontSize: 12, marginTop: 2 },
  check: { flexDirection: "row", alignItems: "flex-start", gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: theme.colors.roseDust, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  checkText: { flex: 1, color: theme.colors.espresso, fontSize: 13 },
  storeRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: theme.spacing.md },
  eraseLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingTop: theme.spacing.md },
  eraseText: { color: theme.colors.wine, fontWeight: "700" },
});
