// Tela de um seguro (o detalhe que abre ao tocar numa apólice em "Seguros").
//
// De cima para baixo, no jeito das outras telas do app:
//   1. Mensalidade em destaque e a situação (Ativo, Suspenso por falta de saldo, Cancelado).
//   2. Os dados em linhas: plano, cobertura, IOF, início, próxima cobrança e o que está segurado
//      (aparelho com só o final do IMEI, endereço da empresa, beneficiários).
//   3. Avisos de sinistro (o que foi acionado e em que pé está) e as últimas mensalidades.
//   4. Botões redondos: Apólice (PDF), Acionar (contar o que aconteceu) e Cancelar.
//
// Tudo vem do servidor, que só mostra a apólice para o dono dela. Cancelar pede a senha;
// em até 7 dias da contratação, o servidor devolve tudo o que foi pago.

import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Image } from "expo-image";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import Input from "../components/Input";
import { PasswordModal, Sheet } from "../components/cartoes";
import { CLAIM_STATUS, PLAN_NAMES, POLICY_STATUS, PRODUCT_INFO, formatCurrency, formatDate, moneyToApi, onlyMoney } from "../components/seguros";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";
import { sharePolicyPdf } from "../utils/boletoPdf";

export default function Seguro() {
  const router = useRouter();
  const { id } = useLocalSearchParams();

  const [policy, setPolicy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [claimOpen, setClaimOpen] = useState(false);
  const [passwordAsk, setPasswordAsk] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const result = await apiRequest(`/api/seguros/${id}`);
      setPolicy(result.policy);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function openPdf() {
    try {
      setPdfBusy(true);
      await sharePolicyPdf(policy.id);
    } catch (e) {
      Alert.alert("Apólice", e.message);
    } finally {
      setPdfBusy(false);
    }
  }

  function askCancel() {
    const text = policy.refundOnCancel
      ? "Você está nos 7 dias de arrependimento: devolvemos tudo o que foi pago."
      : "A cobertura termina agora e não haverá novas cobranças.";
    Alert.alert("Cancelar seguro", text, [
      { text: "Voltar", style: "cancel" },
      {
        text: "Cancelar seguro",
        style: "destructive",
        onPress: () =>
          setPasswordAsk({
            title: "Confirme para cancelar",
            action: async (password) => {
              const result = await apiRequest(`/api/seguros/${policy.id}/cancelar`, {
                method: "POST",
                body: JSON.stringify({ password }),
              });
              Alert.alert("Seguro cancelado", result.message);
              await load();
            },
          }),
      },
    ]);
  }

  const header = (
    <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
      <Text style={styles.back}>← Voltar</Text>
    </Pressable>
  );

  if (!policy) {
    return (
      <View style={styles.container}>
        <View style={styles.content}>
          {header}
          {loading ? (
            <ActivityIndicator size="large" color={theme.colors.burgundy} />
          ) : (
            <Text style={styles.error}>{error || "Seguro não encontrado."}</Text>
          )}
        </View>
      </View>
    );
  }

  const info = PRODUCT_INFO[policy.product];
  const status = POLICY_STATUS[policy.status];
  const active = policy.status !== "CANCELED";
  const d = policy.details;

  // Linhas de dados (só as que fazem sentido para este seguro).
  const rows = [
    { label: "Plano", value: PLAN_NAMES[policy.plan] || policy.plan },
    { label: "Cobertura", value: formatCurrency(policy.coverage) },
    { label: "Mensalidade sem IOF", value: formatCurrency(policy.monthlyNet) },
    { label: "IOF", value: formatCurrency(policy.iof) },
    { label: "Início", value: policy.startDate },
    active && { label: "Próxima cobrança", value: policy.nextDue },
    d.deviceModel && { label: "Aparelho", value: d.deviceModel },
    d.imeiEnd && { label: "IMEI", value: `•••••••••••${d.imeiEnd}` },
    d.deviceValue && { label: "Valor do aparelho", value: formatCurrency(d.deviceValue) },
    d.address && { label: "Endereço", value: d.address },
    policy.businessCoverages && { label: "Coberturas", value: policy.businessCoverages.map((c) => c.name).join(", ") },
  ].filter(Boolean);

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {header}
        <Text style={styles.title}>{policy.name}</Text>
        <Text style={styles.subtitle}>Apólice {policy.number}</Text>

        {/* Mensalidade e situação */}
        <View style={[styles.hero, { backgroundColor: info.color }]}>
          <View style={styles.heroTop}>
            <Icon name={info.symbol} size={28} color={theme.colors.cream} />
            <View style={[styles.tag, status.dark && styles.tagDark]}>
              <Text style={[styles.tagText, status.dark && styles.tagTextDark]}>{status.text}</Text>
            </View>
          </View>
          <View style={styles.heroBottom}>
            <View>
              <Text style={styles.heroLabel}>Mensalidade</Text>
              <Text style={styles.heroValue}>{formatCurrency(policy.monthlyTotal)}</Text>
            </View>
            {/* Ilustração do seguro (unDraw) num fundo claro, para aparecer sobre a cor */}
            <View style={styles.heroArt}>
              <Image source={info.image} style={styles.heroImage} contentFit="contain" />
            </View>
          </View>
        </View>

        {policy.status === "SUSPENDED" && (
          <Text style={styles.hint}>
            Cobertura suspensa desde {policy.suspendedSince} por falta de saldo. Deixe saldo na conta: a cobrança tenta de
            novo e o seguro volta a valer.
          </Text>
        )}
        {policy.refundOnCancel && (
          <Text style={styles.hint}>Você está nos 7 dias de arrependimento: se cancelar agora, devolvemos tudo.</Text>
        )}

        {/* Dados */}
        <View style={styles.section}>
          {rows.map((row, i) => (
            <View key={row.label} style={[styles.infoRow, i > 0 && styles.infoRowBorder]}>
              <Text style={styles.infoLabel}>{row.label}</Text>
              <Text style={styles.infoValue}>{row.value}</Text>
            </View>
          ))}
        </View>

        {/* Beneficiários (vida) */}
        {d.beneficiaries && (
          <>
            <Text style={styles.groupTitle}>Beneficiários</Text>
            <View style={styles.section}>
              {d.beneficiaries.length === 0 ? (
                <Text style={styles.text}>Herdeiros legais (nenhum beneficiário indicado).</Text>
              ) : (
                d.beneficiaries.map((b, i) => (
                  <View key={`${b.name}${i}`} style={[styles.infoRow, i > 0 && styles.infoRowBorder]}>
                    <Text style={styles.infoLabel}>{b.name}{b.relationship ? ` (${b.relationship})` : ""}</Text>
                    <Text style={styles.infoValue}>{b.percent}%</Text>
                  </View>
                ))
              )}
            </View>
          </>
        )}

        {/* Avisos de sinistro */}
        {policy.claims.length > 0 && (
          <>
            <Text style={styles.groupTitle}>Avisos de sinistro</Text>
            {policy.claims.map((c) => (
              <View key={c.id} style={styles.claim}>
                <View style={styles.claimTop}>
                  <Text style={styles.claimTitle}>{c.event}</Text>
                  <Text style={styles.claimStatus}>{CLAIM_STATUS[c.status]}</Text>
                </View>
                <Text style={styles.claimText}>{c.number} · aconteceu em {c.date}</Text>
                <Text style={styles.claimText}>{c.description}</Text>
                {c.paidAmount !== null && (
                  <Text style={styles.claimPaid}>Indenização: {formatCurrency(c.paidAmount)}</Text>
                )}
              </View>
            ))}
          </>
        )}

        {/* Últimas mensalidades */}
        {policy.payments.length > 0 && (
          <>
            <Text style={styles.groupTitle}>Mensalidades</Text>
            <View style={styles.section}>
              {policy.payments.map((p, i) => (
                <View key={p.month} style={[styles.infoRow, i > 0 && styles.infoRowBorder]}>
                  <Text style={styles.infoLabel}>{p.month}</Text>
                  <Text style={styles.infoValue}>
                    {formatCurrency(p.amount)}{p.status === "ESTORNADO" ? " (devolvida)" : ""}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}

        {/* Botões redondos */}
        <View style={styles.buttons}>
          <RoundButton icon="document-text-outline" label="Apólice" loading={pdfBusy} onPress={openPdf} />
          {active && (
            <RoundButton
              icon="alert-circle-outline"
              label="Acionar"
              disabled={policy.status !== "ACTIVE" || policy.claimEvents.length === 0}
              onPress={() => setClaimOpen(true)}
            />
          )}
          {active && <RoundButton icon="close-circle-outline" label="Cancelar" onPress={askCancel} />}
        </View>
        {active && policy.product === "LIFE" && (
          <Text style={styles.note}>Em caso de morte, os beneficiários acionam o seguro pela central do banco.</Text>
        )}
      </ScrollView>

      <ClaimModal
        visible={claimOpen}
        policy={policy}
        onClose={() => setClaimOpen(false)}
        onDone={(updated, message) => {
          setClaimOpen(false);
          setPolicy(updated);
          Alert.alert("Aviso registrado", message);
        }}
      />
      <PasswordModal ask={passwordAsk} onClose={() => setPasswordAsk(null)} />
    </View>
  );
}

// "Acionar seguro": o que aconteceu, quando, o relato e (quando precisa) o valor do prejuízo.
function ClaimModal({ visible, policy, onClose, onDone }) {
  const [event, setEvent] = useState(null);
  const [date, setDate] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  // Cartão e Pix e empresa precisam do valor do prejuízo (celular e vida usam a cobertura).
  const needsAmount = policy.product === "CARD_PIX" || policy.product === "BUSINESS";

  async function send() {
    try {
      setSending(true);
      setErrors({});
      const result = await apiRequest(`/api/seguros/${policy.id}/sinistro`, {
        method: "POST",
        body: JSON.stringify({
          event,
          date,
          description,
          ...(needsAmount ? { amount: moneyToApi(amount) } : {}),
        }),
      });
      setEvent(null);
      setDate("");
      setDescription("");
      setAmount("");
      onDone(result.policy, result.message);
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="Acionar seguro">
      <Text style={styles.label}>O que aconteceu?</Text>
      <View style={styles.chips}>
        {policy.claimEvents.map((e) => (
          <Pressable key={e.code} onPress={() => setEvent(e.code)} style={[styles.chip, event === e.code && styles.chipOn]}>
            <Text style={[styles.chipText, event === e.code && styles.chipTextOn]}>{e.name}</Text>
          </Pressable>
        ))}
      </View>
      {errors.event ? <Text style={styles.error}>{errors.event}</Text> : null}

      <Input label="Quando (DD-MM-AAAA)" value={date} onChangeText={(t) => setDate(formatDate(t))} keyboardType="number-pad" error={errors.date} maxLength={10} />
      <Input label="Conte o que aconteceu" value={description} onChangeText={setDescription} autoCapitalize="sentences" error={errors.description} maxLength={500} />
      {needsAmount && (
        <Input label="Valor do prejuízo" value={amount} onChangeText={(t) => setAmount(onlyMoney(t))} keyboardType="decimal-pad" error={errors.amount} />
      )}
      {errors.general ? <Text style={styles.error}>{errors.general}</Text> : null}
      <Button title="Enviar aviso" onPress={send} loading={sending} disabled={!event} />
    </Sheet>
  );
}

// Botão redondo com o nome embaixo (igual ao detalhe do cartão).
function RoundButton({ icon, label, onPress, disabled, loading }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [styles.round, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={styles.roundCircle}>
        {loading ? <ActivityIndicator color={theme.colors.burgundy} /> : <Icon name={icon} size={24} />}
      </View>
      <Text style={styles.roundLabel}>{label}</Text>
    </Pressable>
  );
}

// Mesmos tamanhos e cores das telas Pix, Pagar e Meus cartões.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  error: { color: theme.colors.wine, fontSize: 14, marginBottom: theme.spacing.sm },
  text: { color: theme.colors.espresso, fontSize: 14 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.35 },

  hero: { borderRadius: 20, padding: theme.spacing.lg },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.md },
  heroSymbol: { color: theme.colors.cream, fontSize: 26, fontWeight: "700" },
  heroBottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" },
  heroArt: { width: 96, height: 80, borderRadius: theme.radius.medium, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  heroImage: { width: 86, height: 70 },
  heroLabel: { color: theme.colors.roseDust, fontSize: 12 },
  heroValue: { color: theme.colors.white, fontSize: 30, fontWeight: "700" },
  tag: { backgroundColor: theme.colors.cream, paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.pill },
  tagDark: { backgroundColor: theme.colors.espresso },
  tagText: { color: theme.colors.burgundy, fontSize: 11, fontWeight: "700" },
  tagTextDark: { color: theme.colors.white },
  hint: { color: theme.colors.wine, fontSize: 13, marginTop: theme.spacing.md, textAlign: "center" },

  section: {
    backgroundColor: theme.colors.white, paddingHorizontal: theme.spacing.md, paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.large, marginTop: theme.spacing.lg,
  },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginTop: theme.spacing.lg, opacity: 0.7 },
  infoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 12, gap: 12 },
  infoRowBorder: { borderTopWidth: 1, borderTopColor: theme.colors.cream },
  infoLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", flexShrink: 1 },
  infoValue: { color: theme.colors.espresso, fontSize: 14, flexShrink: 1, textAlign: "right" },

  claim: { backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md, marginTop: theme.spacing.sm },
  claimTop: { flexDirection: "row", justifyContent: "space-between", marginBottom: 4 },
  claimTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  claimStatus: { color: theme.colors.burgundy, fontSize: 12, fontWeight: "700" },
  claimText: { color: theme.colors.espresso, fontSize: 13, marginTop: 2 },
  claimPaid: { color: "#247A45", fontSize: 13, fontWeight: "700", marginTop: 4 },

  buttons: { flexDirection: "row", justifyContent: "space-around", marginTop: theme.spacing.lg },
  round: { alignItems: "center", width: 96 },
  roundCircle: {
    width: 58, height: 58, borderRadius: 29, backgroundColor: theme.colors.white, alignItems: "center", justifyContent: "center", marginBottom: 6,
  },
  roundSymbol: { color: theme.colors.burgundy, fontSize: 20, fontWeight: "700" },
  roundLabel: { color: theme.colors.espresso, fontSize: 12, fontWeight: "500" },
  note: { color: theme.colors.espresso, fontSize: 12, textAlign: "center", opacity: 0.7, marginTop: theme.spacing.md },

  label: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  chipOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700" },
  chipTextOn: { color: theme.colors.white },
});
