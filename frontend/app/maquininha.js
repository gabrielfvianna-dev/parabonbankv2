// Tela "Maquininha": o celular de quem RECEBE vira uma maquininha.
//
// 1. Digita o valor (e uma descrição, se quiser) e toca em "Cobrar".
// 2. Aparece o valor grande e um CÓDIGO de 6 dígitos (vale 10 minutos). A tela pergunta ao servidor
//    a cada 2 segundos se já pagaram e mostra o tempo que falta.
//    - Cartão por aproximação ou Pix: quem paga abre "Pagar na maquininha" no app dele e digita o código.
//    - Face Pay: quem paga digita o CPF AQUI e olha para a câmera deste celular (prova de vida).
//      Só funciona para quem ligou "Pagar com o rosto em lojas", até o limite que escolheu.
// 3. Pago: tela verde com a forma de pagamento e o primeiro nome de quem pagou. O dinheiro já está na conta.
// Embaixo: o total vendido hoje e as últimas cobranças.

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import FaceCapture from "../components/FaceCapture";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { Sheet, formatCpf } from "../components/cartoes";
import { formatCurrency, moneyToApi, onlyMoney } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const METODOS = { CARD: "cartão por aproximação", PIX: "Pix", FACE: "Face Pay" };
const STATUS = { OPEN: "Aguardando", PAID: "Paga", CANCELED: "Cancelada", EXPIRED: "Expirou" };

// Segundos que faltam até a cobrança expirar.
const faltam = (expiresAt) => Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000));

export default function Maquininha() {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [charge, setCharge] = useState(null); // cobrança na tela
  const [history, setHistory] = useState(null);
  const [creating, setCreating] = useState(false);
  const [left, setLeft] = useState(0);
  const [faceOpen, setFaceOpen] = useState(false);
  const [cpf, setCpf] = useState("");
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const timer = useRef(null);

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await apiRequest("/api/maquininha"));
    } catch {
      setHistory(null);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadHistory();
    }, [loadHistory])
  );

  // Enquanto a cobrança está aberta: pergunta "já pagou?" a cada 2 s e conta o tempo.
  useEffect(() => {
    clearInterval(timer.current);
    if (!charge || charge.status !== "OPEN") return undefined;
    timer.current = setInterval(async () => {
      setLeft(faltam(charge.expiresAt));
      try {
        const r = await apiRequest(`/api/maquininha/${charge.id}`);
        if (r.charge.status !== "OPEN") {
          setCharge(r.charge);
          loadHistory();
        }
      } catch {
        // sem internet por um instante: tenta de novo no próximo ciclo
      }
    }, 2000);
    return () => clearInterval(timer.current);
  }, [charge, loadHistory]);

  async function create() {
    try {
      setCreating(true);
      const r = await apiRequest("/api/maquininha", {
        method: "POST",
        body: JSON.stringify({ amount: moneyToApi(amount), description: description.trim() }),
      });
      setCharge(r.charge);
      setLeft(faltam(r.charge.expiresAt));
    } catch (e) {
      Alert.alert("Maquininha", e.message);
    } finally {
      setCreating(false);
    }
  }

  async function cancel() {
    try {
      await apiRequest(`/api/maquininha/${charge.id}/cancelar`, { method: "POST", body: "{}" });
      setCharge(null);
      loadHistory();
    } catch (e) {
      Alert.alert("Maquininha", e.message);
    }
  }

  function newCharge() {
    setCharge(null);
    setAmount("");
    setDescription("");
  }

  // Face Pay: fotos do rosto de quem paga, tiradas neste celular.
  async function onPhotos(photos) {
    try {
      setBusy(true);
      setCameraError("");
      const r = await apiRequest(`/api/maquininha/${charge.id}/rosto`, {
        method: "POST",
        body: JSON.stringify({ cpf, photos }),
      });
      setCamera(false);
      setFaceOpen(false);
      setCpf("");
      setCharge(r.charge);
      loadHistory();
    } catch (e) {
      setCameraError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const minutos = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Maquininha</Text>
        <Text style={styles.subtitle}>Receba na hora: cartão Parabon por aproximação, Pix ou Face Pay.</Text>

        {!charge ? (
          // Digitar o valor
          <View style={styles.section}>
            <Text style={styles.bigPreview}>{formatCurrency(moneyToApi(amount) || 0)}</Text>
            <Input label="Valor" value={amount} onChangeText={(t) => setAmount(onlyMoney(t))} keyboardType="decimal-pad" />
            <Input label="Descrição (opcional)" value={description} onChangeText={setDescription} autoCapitalize="sentences" maxLength={60} />
            <Button title="Cobrar" onPress={create} loading={creating} disabled={!Number(moneyToApi(amount))} />
          </View>
        ) : charge.status === "PAID" ? (
          // Pago!
          <View style={[styles.result, styles.resultOk]}>
            <Icon name="checkmark-circle" size={64} color="#FFFFFF" />
            <Text style={styles.resultTitle}>Pago!</Text>
            <Text style={styles.resultValue}>{formatCurrency(charge.amount)}</Text>
            <Text style={styles.resultText}>
              {METODOS[charge.method]}{charge.payerName ? ` · ${charge.payerName}` : ""}
            </Text>
            <Text style={styles.resultText}>O dinheiro já está na sua conta.</Text>
            <View style={{ height: theme.spacing.md }} />
            <Button title="Nova cobrança" variant="secondary" onPress={newCharge} />
          </View>
        ) : charge.status !== "OPEN" ? (
          <View style={[styles.result, styles.resultOff]}>
            <Icon name="close-circle-outline" size={56} color="#FFFFFF" />
            <Text style={styles.resultTitle}>{STATUS[charge.status]}</Text>
            <Button title="Nova cobrança" variant="secondary" onPress={newCharge} />
          </View>
        ) : (
          // Aguardando pagamento
          <>
            <View style={styles.machine}>
              <Text style={styles.machineLabel}>{charge.description || "Valor a pagar"}</Text>
              <Text style={styles.machineValue}>{formatCurrency(charge.amount)}</Text>
              <Text style={styles.machineLabel}>Código</Text>
              <Text style={styles.code}>{charge.code.split("").join(" ")}</Text>
              <View style={styles.waiting}>
                <ActivityIndicator color={theme.colors.cream} />
                <Text style={styles.waitingText}>Aguardando pagamento · expira em {minutos}</Text>
              </View>
            </View>

            <View style={styles.section}>
              <View style={styles.how}>
                <Icon name="contactless" size={22} />
                <Text style={styles.howText}>
                  Cartão ou Pix: no app Parabon da pessoa, "Pagar na maquininha" e digitar o código {charge.code}.
                </Text>
              </View>
              <View style={styles.how}>
                <Icon name="scan-outline" size={22} />
                <Text style={styles.howText}>Face Pay: a pessoa paga aqui mesmo, com o CPF e o rosto.</Text>
              </View>
              <Button title="Face Pay (rosto de quem paga)" onPress={() => setFaceOpen(true)} />
              <Pressable onPress={cancel} style={styles.cancel}>
                <Text style={styles.cancelText}>Cancelar cobrança</Text>
              </Pressable>
            </View>
          </>
        )}

        {/* Hoje */}
        {history && (
          <>
            <View style={styles.rowBetween}>
              <Text style={styles.groupTitle}>Vendido hoje ({history.todayCount})</Text>
              <Text style={styles.groupTitle}>{formatCurrency(history.todayTotal)}</Text>
            </View>
            {history.charges.slice(0, 8).map((c) => (
              <View key={c.id} style={styles.histRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.histTitle}>{c.description || `Cobrança ${c.code}`}</Text>
                  <Text style={styles.muted}>
                    {STATUS[c.status]}{c.method ? ` · ${METODOS[c.method]}` : ""}{c.payerName ? ` · ${c.payerName}` : ""}
                  </Text>
                </View>
                <Text style={[styles.histValue, c.status !== "PAID" && styles.histOff]}>{formatCurrency(c.amount)}</Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>

      {/* Face Pay: CPF de quem paga e depois a câmera */}
      <Sheet visible={faceOpen && !camera} onClose={() => setFaceOpen(false)} title="Face Pay">
        <Text style={styles.howText}>
          Entregue o celular para quem vai pagar. A pessoa digita o CPF e olha para a câmera.
          Só funciona se ela ligou "Pagar com o rosto em lojas" no app dela.
        </Text>
        <Input label="CPF de quem paga" value={cpf} onChangeText={(t) => setCpf(formatCpf(t))} keyboardType="number-pad" maxLength={14} />
        <Button title="Olhar para a câmera" onPress={() => { setCameraError(""); setCamera(true); }} disabled={cpf.replace(/\D/g, "").length !== 11} />
      </Sheet>
      <FaceCapture
        visible={camera}
        mode="verify"
        title={charge ? `Pagar ${formatCurrency(charge.amount)} com o rosto` : "Face Pay"}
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
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: theme.spacing.md },
  bigPreview: { color: theme.colors.burgundy, fontSize: 40, fontWeight: "700", textAlign: "center", marginBottom: theme.spacing.md },

  machine: { backgroundColor: theme.colors.espresso, borderRadius: 24, padding: theme.spacing.lg, alignItems: "center", marginBottom: theme.spacing.md },
  machineLabel: { color: theme.colors.roseDust, fontSize: 13 },
  machineValue: { color: theme.colors.white, fontSize: 40, fontWeight: "700", marginVertical: theme.spacing.sm },
  code: { color: theme.colors.cream, fontSize: 36, fontWeight: "700", letterSpacing: 4, marginTop: 4 },
  waiting: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: theme.spacing.md },
  waitingText: { color: theme.colors.cream, fontSize: 13 },

  how: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginBottom: theme.spacing.md },
  howText: { color: theme.colors.espresso, fontSize: 13, flex: 1, marginBottom: theme.spacing.sm },
  cancel: { alignItems: "center", paddingTop: theme.spacing.md },
  cancelText: { color: theme.colors.wine, fontWeight: "700" },

  result: { borderRadius: 24, padding: theme.spacing.lg, alignItems: "center", gap: 6, marginBottom: theme.spacing.md },
  resultOk: { backgroundColor: "#247A45" },
  resultOff: { backgroundColor: theme.colors.espresso },
  resultTitle: { color: theme.colors.white, fontSize: 26, fontWeight: "700" },
  resultValue: { color: theme.colors.white, fontSize: 34, fontWeight: "700" },
  resultText: { color: theme.colors.white, fontSize: 14 },

  histRow: {
    flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  histTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  histValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  histOff: { opacity: 0.5 },
});
