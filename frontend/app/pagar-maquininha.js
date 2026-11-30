// Tela "Pagar na maquininha": quem PAGA digita o código de 6 dígitos que aparece na maquininha
// (o celular de quem recebe) e escolhe como pagar:
//   Cartão por aproximação  escolhe um cartão Parabon (com aproximação ligada) e "aproxima":
//                           vira compra na fatura (pode parcelar). Sem senha até R$ 200; acima, senha ou rosto.
//   Pix                     sai do saldo da conta, com a senha ou o rosto.
// (Face Pay é feito no celular de quem recebe: lá a pessoa só digita o CPF e olha para a câmera.)

import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import FaceButton from "../components/FaceButton";
import Icon from "../components/Icon";
import Input from "../components/Input";
import TapToPay from "../components/TapToPay";
import { CARD_COLORS } from "../components/cartoes";
import { formatCurrency } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export default function PagarMaquininha() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [charge, setCharge] = useState(null);
  const [cards, setCards] = useState([]);
  const [method, setMethod] = useState("CARD");
  const [cardId, setCardId] = useState(null);
  const [installments, setInstallments] = useState(1);
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [tap, setTap] = useState(false);

  async function lookup() {
    try {
      setChecking(true);
      const [r, c] = await Promise.all([
        apiRequest(`/api/maquininha/codigo/${code}`),
        apiRequest("/api/cartoes").catch(() => ({ cards: [] })),
      ]);
      setCharge(r.charge);
      // Só cartões que podem pagar por aproximação agora.
      const usaveis = c.cards.filter((x) => x.status === "ACTIVE" && x.contactless);
      setCards(usaveis);
      setCardId(usaveis[0]?.id || null);
      setMethod(usaveis.length ? "CARD" : "PIX");
    } catch (e) {
      Alert.alert("Maquininha", e.message);
    } finally {
      setChecking(false);
    }
  }

  const needsPassword = method === "PIX" || (charge && charge.amount > charge.cardWithoutPasswordUpTo);
  const card = cards.find((c) => c.id === cardId);

  async function pay() {
    if (needsPassword && !password) return Alert.alert("Maquininha", "Digite a senha ou use o rosto.");
    try {
      setPaying(true);
      if (method === "CARD") {
        // Aproximar: animação e pagamento juntos (a animação leva ~3,5 s).
        setTap(true);
        const [r] = await Promise.all([
          apiRequest(`/api/maquininha/codigo/${code}/cartao`, {
            method: "POST",
            body: JSON.stringify({ cardId, installments, ...(needsPassword ? { password } : {}) }),
          }),
          espera(3600),
        ]);
        setTap(false);
        Alert.alert("Pago!", r.message);
      } else {
        const r = await apiRequest(`/api/maquininha/codigo/${code}/pix`, { method: "POST", body: JSON.stringify({ password }) });
        Alert.alert("Pago!", r.message);
      }
      setCharge(null);
      setCode("");
      setPassword("");
    } catch (e) {
      setTap(false);
      Alert.alert("Não foi possível pagar", e.message);
    } finally {
      setPaying(false);
    }
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Pagar na maquininha</Text>
        <Text style={styles.subtitle}>Digite o código que aparece na maquininha de quem vai receber.</Text>

        {!charge ? (
          <View style={styles.section}>
            <Input label="Código (6 números)" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad" maxLength={6} />
            <Button title="Continuar" onPress={lookup} loading={checking} disabled={code.length !== 6} />
          </View>
        ) : (
          <>
            {/* Para quem e quanto */}
            <View style={styles.hero}>
              <Text style={styles.heroLabel}>Pagar para</Text>
              <Text style={styles.heroName}>{charge.merchant}</Text>
              <Text style={styles.heroValue}>{formatCurrency(charge.amount)}</Text>
              {charge.description ? <Text style={styles.heroLabel}>{charge.description}</Text> : null}
            </View>

            {/* Como pagar */}
            <View style={styles.tabs}>
              {[{ k: "CARD", t: "Cartão", d: !cards.length }, { k: "PIX", t: "Pix" }].map((x) => (
                <Pressable key={x.k} disabled={x.d} onPress={() => setMethod(x.k)} style={[styles.tab, method === x.k && styles.tabOn, x.d && styles.disabled]}>
                  <Text style={[styles.tabText, method === x.k && styles.tabTextOn]}>{x.t}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.section}>
              {method === "CARD" ? (
                <>
                  <Text style={styles.label}>Cartão</Text>
                  {cards.map((c) => (
                    <Pressable key={c.id} onPress={() => setCardId(c.id)} style={[styles.cardRow, cardId === c.id && styles.cardRowOn]}>
                      <View style={[styles.cardDot, { backgroundColor: CARD_COLORS[c.type] }]}>
                        <Icon name="card-outline" size={16} color={theme.colors.cream} />
                      </View>
                      <Text style={styles.cardText}>{c.name} · final {c.last4}</Text>
                      <Text style={styles.muted}>até {formatCurrency(c.limit)}</Text>
                    </Pressable>
                  ))}
                  <Text style={styles.label}>Parcelas</Text>
                  <View style={styles.chips}>
                    {[1, 2, 3, 6, 10, 12].map((n) => (
                      <Pressable key={n} onPress={() => setInstallments(n)} style={[styles.chip, installments === n && styles.chipOn]}>
                        <Text style={[styles.chipText, installments === n && styles.chipTextOn]}>{n}x</Text>
                      </Pressable>
                    ))}
                  </View>
                  {!needsPassword && (
                    <Text style={styles.muted}>Até {formatCurrency(charge.cardWithoutPasswordUpTo)} por aproximação, sem senha.</Text>
                  )}
                </>
              ) : (
                <Text style={styles.muted}>Sai do saldo da sua conta na hora.</Text>
              )}

              {needsPassword && (
                <>
                  <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry />
                  <FaceButton action="MAQUININHA" onToken={setPassword} />
                </>
              )}

              <Pressable
                onPress={pay}
                disabled={paying || (method === "CARD" && !card)}
                style={({ pressed }) => [styles.payButton, pressed && styles.pressed, paying && styles.disabled]}
              >
                <Icon name={method === "CARD" ? "contactless" : "swap-horizontal"} size={24} color={theme.colors.cream} />
                <Text style={styles.payText}>{method === "CARD" ? "Aproximar e pagar" : "Pagar com Pix"}</Text>
              </Pressable>
              <Pressable onPress={() => setCharge(null)} style={styles.otherCode}>
                <Text style={styles.otherCodeText}>Usar outro código</Text>
              </Pressable>
            </View>
          </>
        )}
      </ScrollView>

      {card && (
        <TapToPay
          visible={tap}
          onClose={() => setTap(false)}
          color={CARD_COLORS[card.type]}
          badgeTop="PARABON"
          badgeBottom={`•••• ${card.last4}`}
          doneText={`Pagando ${charge ? formatCurrency(charge.amount) : ""}...`}
        />
      )}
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
  label: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: 6, marginTop: 4 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginBottom: theme.spacing.sm },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.4 },
  hero: { backgroundColor: theme.colors.burgundy, borderRadius: 20, padding: theme.spacing.lg, marginBottom: theme.spacing.md },
  heroLabel: { color: theme.colors.roseDust, fontSize: 13 },
  heroName: { color: theme.colors.cream, fontSize: 18, fontWeight: "700", marginTop: 2 },
  heroValue: { color: theme.colors.white, fontSize: 34, fontWeight: "700", marginVertical: 6 },
  tabs: { flexDirection: "row", backgroundColor: theme.colors.white, borderRadius: theme.radius.pill, padding: 4, marginBottom: theme.spacing.md },
  tab: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: theme.radius.pill },
  tabOn: { backgroundColor: theme.colors.burgundy },
  tabText: { color: theme.colors.burgundy, fontWeight: "700" },
  tabTextOn: { color: theme.colors.white },
  cardRow: {
    flexDirection: "row", alignItems: "center", gap: 10, padding: theme.spacing.sm, borderRadius: theme.radius.medium,
    borderWidth: 1, borderColor: theme.colors.cream, marginBottom: 6,
  },
  cardRowOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.cream },
  cardDot: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  cardText: { flex: 1, color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: theme.spacing.md },
  chip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  chipOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 12 },
  chipTextOn: { color: theme.colors.white },
  payButton: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: theme.colors.burgundy,
    borderRadius: theme.radius.large, paddingVertical: theme.spacing.md, marginTop: theme.spacing.sm,
  },
  payText: { color: theme.colors.cream, fontSize: 16, fontWeight: "700" },
  otherCode: { alignItems: "center", paddingTop: theme.spacing.md },
  otherCodeText: { color: theme.colors.burgundy, fontWeight: "700" },
});
