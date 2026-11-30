// Tela "Minhas contestações" (abre pela tela Conta).
//
// Cada contestação numa linha: o que foi contestado, protocolo, valor e a situação
// (Em análise, Aceita, Aceita em parte, Negada, Cancelada). Tocar abre o detalhe: motivo, o que a pessoa
// contou, prazo de resposta, crédito provisório, se o cartão foi bloqueado, quanto voltou e a resposta do banco.
// Enquanto está em análise, dá para cancelar (o crédito provisório, se houve, volta para a fatura).

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import { DISPUTE_STATUS } from "../components/Contexto";
import { Sheet } from "../components/cartoes";
import { formatCurrency } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const TYPE_ICONS = { COMPRA_CARTAO: "card-outline", PIX: "swap-horizontal", BOLETO: "barcode-outline", OUTRA: "receipt-outline" };

export default function Contestacoes() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      setData(await apiRequest("/api/contestacoes"));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Contestações</Text>
        <Text style={styles.subtitle}>
          Para contestar, abra a saída no extrato ou a compra na fatura e toque em "Contestar".
        </Text>

        {loading && !data ? (
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
        ) : !data ? (
          <View style={styles.section}>
            <Text style={styles.error}>{error || "Não foi possível carregar as contestações."}</Text>
            <Button title="Tentar novamente" variant="secondary" onPress={load} />
          </View>
        ) : data.disputes.length === 0 ? (
          <View style={styles.section}>
            <Text style={styles.muted}>Você não tem contestações.</Text>
          </View>
        ) : (
          <>
            {data.open > 0 && <Text style={styles.groupTitle}>{data.open} em análise</Text>}
            {data.disputes.map((d) => {
              const s = DISPUTE_STATUS[d.status];
              return (
                <Pressable key={d.id} onPress={() => setOpen(d)} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
                  <View style={styles.rowIcon}>
                    <Icon name={TYPE_ICONS[d.type] || "receipt-outline"} size={18} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{d.typeName}</Text>
                    <Text style={styles.muted}>{d.protocol} · {d.reason}</Text>
                    <Text style={[styles.status, { color: s.color }]}>{s.text}</Text>
                  </View>
                  <Text style={styles.rowValue}>{formatCurrency(d.amount)}</Text>
                  <Icon name="chevron-forward" size={16} />
                </Pressable>
              );
            })}
          </>
        )}
      </ScrollView>

      <DetailModal
        dispute={open}
        onClose={() => setOpen(null)}
        onCanceled={async (message) => {
          setOpen(null);
          Alert.alert("Contestação", message);
          await load();
        }}
      />
    </View>
  );
}

function DetailModal({ dispute, onClose, onCanceled }) {
  const [busy, setBusy] = useState(false);
  if (!dispute) return null;
  const s = DISPUTE_STATUS[dispute.status];

  function cancel() {
    Alert.alert("Cancelar contestação", "Tem certeza? Se houve crédito provisório, ele volta para a fatura.", [
      { text: "Voltar", style: "cancel" },
      {
        text: "Cancelar contestação",
        style: "destructive",
        onPress: async () => {
          try {
            setBusy(true);
            const r = await apiRequest(`/api/contestacoes/${dispute.id}/cancelar`, { method: "POST", body: "{}" });
            onCanceled(r.message);
          } catch (e) {
            Alert.alert("Contestação", e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  const rows = [
    { label: "Protocolo", value: dispute.protocol },
    { label: "Tipo", value: dispute.typeName },
    { label: "Motivo", value: dispute.reason },
    { label: "Valor contestado", value: formatCurrency(dispute.amount) },
    dispute.provisionalCredit !== null && { label: "Crédito provisório", value: formatCurrency(dispute.provisionalCredit) },
    dispute.cardBlocked && { label: "Cartão", value: "Bloqueado por segurança" },
    { label: "Aberta em", value: `${dispute.createdAt.slice(8, 10)}/${dispute.createdAt.slice(5, 7)}/${dispute.createdAt.slice(0, 4)}` },
    { label: "Resposta até", value: dispute.deadline },
    dispute.refunded !== null && { label: "Valor devolvido", value: formatCurrency(dispute.refunded) },
  ].filter(Boolean);

  return (
    <Sheet visible={Boolean(dispute)} onClose={onClose} title={dispute.typeName}>
      <Text style={[styles.statusBig, { color: s.color }]}>{s.text}</Text>
      {rows.map((r, i) => (
        <View key={r.label} style={[styles.info, i > 0 && styles.infoBorder]}>
          <Text style={styles.infoLabel}>{r.label}</Text>
          <Text style={styles.infoValue}>{r.value}</Text>
        </View>
      ))}
      <Text style={styles.blockTitle}>O que você contou</Text>
      <Text style={styles.text}>{dispute.description}</Text>
      {dispute.answer && (
        <>
          <Text style={styles.blockTitle}>Resposta do banco</Text>
          <Text style={styles.text}>{dispute.answer}</Text>
        </>
      )}
      {dispute.status === "IN_REVIEW" && (
        <View style={{ marginTop: theme.spacing.md }}>
          <Button title="Cancelar contestação" variant="secondary" onPress={cancel} loading={busy} />
        </View>
      )}
    </Sheet>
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
  error: { color: theme.colors.wine, fontSize: 13, marginVertical: 6 },
  pressed: { opacity: 0.7 },
  row: {
    flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  rowIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  rowTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  rowValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  status: { fontSize: 12, fontWeight: "700", marginTop: 3 },
  statusBig: { fontSize: 18, fontWeight: "700", marginBottom: theme.spacing.sm },
  info: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, gap: 12 },
  infoBorder: { borderTopWidth: 1, borderTopColor: theme.colors.white },
  infoLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  infoValue: { color: theme.colors.espresso, fontSize: 14, flexShrink: 1, textAlign: "right" },
  blockTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginTop: theme.spacing.md, marginBottom: 4 },
  text: { color: theme.colors.espresso, fontSize: 14 },
});
