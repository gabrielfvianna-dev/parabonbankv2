// Tela "Face Pay": pagar com o rosto, sem digitar senha.
//
// 1. A pessoa informa a chave Pix de quem vai receber e o servidor mostra o nome (para conferir).
// 2. Informa o valor (e uma descrição, se quiser).
// 3. "Pagar com o rosto": câmera (olhe reto + vire o rosto). O rosto conferido gera um passe de uso
//    único (2 minutos) que vai no lugar da senha. O Pix passa por todas as regras de sempre no servidor
//    (limite, saldo, criptografia, auditoria).
// Quem ainda não cadastrou o rosto é levado para o cadastro.

import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import FaceCapture from "../components/FaceCapture";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { useFaceStatus, verifyFace } from "../components/FaceButton";
import { formatCurrency, moneyToApi, onlyMoney } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

export default function FacePay() {
  const router = useRouter();
  const status = useFaceStatus();
  const [key, setKey] = useState("");
  const [recipient, setRecipient] = useState(null);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [checking, setChecking] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cameraError, setCameraError] = useState("");

  async function checkKey() {
    try {
      setChecking(true);
      setRecipient(null);
      const r = await apiRequest("/api/pix/consultar-chave", { method: "POST", body: JSON.stringify({ key: key.trim() }) });
      setRecipient(r.recipient);
    } catch (e) {
      Alert.alert("Chave Pix", e.message);
    } finally {
      setChecking(false);
    }
  }

  function startPay() {
    const valor = Number(moneyToApi(amount));
    if (!recipient) return Alert.alert("Face Pay", "Confira primeiro quem vai receber.");
    if (!Number.isFinite(valor) || valor <= 0) return Alert.alert("Face Pay", "Informe o valor.");
    setCameraError("");
    setCamera(true);
  }

  // Fotos tiradas: confere o rosto, pega o passe e manda o Pix com ele no lugar da senha.
  async function onPhotos(photos) {
    try {
      setBusy(true);
      setCameraError("");
      const token = await verifyFace(photos, "FACE_PAY");
      const r = await apiRequest("/api/pix/enviar", {
        method: "POST",
        body: JSON.stringify({ key: key.trim(), amount: moneyToApi(amount), description: description.trim() || "Face Pay", password: token }),
      });
      setCamera(false);
      Alert.alert("Pago com o rosto", `${formatCurrency(r.pix.amount)} para ${r.pix.recipient.name}.\nIdentificador: ${r.pix.endToEndId}`);
      setKey("");
      setRecipient(null);
      setAmount("");
      setDescription("");
    } catch (e) {
      setCameraError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Face Pay</Text>
        <Text style={styles.subtitle}>Pague com o seu rosto, sem digitar senha.</Text>

        {status && !status.enrolled ? (
          // Ainda não tem rosto: leva para o cadastro.
          <View style={styles.section}>
            <Icon name="scan-outline" size={32} />
            <Text style={styles.text}>Para usar o Face Pay, cadastre o seu rosto primeiro. Leva menos de um minuto.</Text>
            <Button title="Cadastrar meu rosto" onPress={() => router.push("/biometria")} />
          </View>
        ) : (
          <View style={styles.section}>
            <Input label="Chave Pix de quem recebe" value={key} onChangeText={(t) => { setKey(t); setRecipient(null); }} />
            <Button title="Conferir quem recebe" variant="secondary" onPress={checkKey} loading={checking} disabled={!key.trim()} />

            {recipient && (
              <View style={styles.recipient}>
                <Icon name="person-outline" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.recipientName}>{recipient.name}</Text>
                  <Text style={styles.muted}>Ag. {recipient.agency} · Conta {recipient.accountNumber}-{recipient.accountDigit}</Text>
                </View>
              </View>
            )}

            {recipient && (
              <>
                <Input label="Valor" value={amount} onChangeText={(t) => setAmount(onlyMoney(t))} keyboardType="decimal-pad" />
                <Input label="Descrição (opcional)" value={description} onChangeText={setDescription} autoCapitalize="sentences" maxLength={60} />
                <Pressable onPress={startPay} style={({ pressed }) => [styles.payButton, pressed && styles.pressed]}>
                  <Icon name="scan-outline" size={24} color={theme.colors.cream} />
                  <Text style={styles.payText}>Pagar {amount ? formatCurrency(moneyToApi(amount)) : ""} com o rosto</Text>
                </Pressable>
              </>
            )}
          </View>
        )}
        {/* Na loja: pagar numa maquininha (cartão, Pix) e receber com a própria maquininha */}
        <View style={styles.links}>
          <Pressable onPress={() => router.push("/pagar-maquininha")} style={styles.linkBox}>
            <Icon name="contactless" size={22} />
            <Text style={styles.linkText}>Pagar numa maquininha</Text>
          </Pressable>
          <Pressable onPress={() => router.push("/maquininha")} style={styles.linkBox}>
            <Icon name="calculator-outline" size={22} />
            <Text style={styles.linkText}>Receber (minha maquininha)</Text>
          </Pressable>
        </View>
        <Text style={styles.note}>
          O rosto gera um passe que vale 2 minutos e uma vez só. Limite, saldo e segurança do Pix continuam valendo.
        </Text>
      </ScrollView>

      <FaceCapture
        visible={camera}
        mode="verify"
        title="Pagar com o rosto"
        busy={busy}
        error={cameraError}
        onCancel={() => setCamera(false)}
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
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md, gap: 10 },
  text: { color: theme.colors.espresso, fontSize: 14 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75 },
  pressed: { opacity: 0.7 },
  recipient: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.cream, borderRadius: theme.radius.medium, padding: theme.spacing.md },
  recipientName: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  payButton: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: theme.colors.burgundy,
    borderRadius: theme.radius.large, paddingVertical: theme.spacing.md, marginTop: theme.spacing.sm,
  },
  payText: { color: theme.colors.cream, fontSize: 16, fontWeight: "700" },
  links: { flexDirection: "row", gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  linkBox: { flex: 1, alignItems: "center", gap: 6, backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md },
  linkText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 12, textAlign: "center" },
  note: { color: theme.colors.espresso, fontSize: 12, textAlign: "center", opacity: 0.75 },
});
