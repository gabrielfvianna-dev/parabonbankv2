// Uma movimentação da conta: a linha da lista e o detalhe (com contexto, contestação e comprovante).
// Usado nas telas Conta (app/conta.js) e Extrato (app/extrato.js).
//
// O servidor já manda o título, a categoria, o sentido (entrou ou saiu), o contexto (etiqueta e anotação),
// a contestação (se houver) e se ainda dá para contestar: a tela só mostra.

import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";

import Button from "./Button";
import Icon from "./Icon";
import { ContextEditor, DisputeBadge, DisputeModal } from "./Contexto";
import { Sheet } from "./cartoes";
import { STATEMENT_CATEGORIES, formatCurrency, timeOf } from "./financas";
import theme from "../constants/theme";
import { shareReceiptPdf } from "../utils/boletoPdf";

const VERDE = "#247A45";

export function TransactionRow({ item, onPress, hidden }) {
  const entrou = item.direction === "IN";
  const icon = (STATEMENT_CATEGORIES[item.category] || STATEMENT_CATEGORIES.OUTROS).icon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title} ${formatCurrency(item.amount)}`}
      onPress={() => onPress(item)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={[styles.icon, entrou ? styles.iconIn : styles.iconOut]}>
        <Icon name={icon} size={18} color={entrou ? VERDE : theme.colors.burgundy} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
        {item.description ? <Text style={styles.muted} numberOfLines={1}>{item.description}</Text> : null}
        <Text style={styles.muted}>{timeOf(item.dateTime)} · {item.categoryName}</Text>
        {/* Contexto que a pessoa deu (etiqueta e anotação) */}
        {item.context ? (
          <View style={styles.contextLine}>
            {item.context.tagName ? <Text style={styles.tag}>{item.context.tagName}</Text> : null}
            {item.context.note ? <Text style={styles.note} numberOfLines={1}>{item.context.note}</Text> : null}
          </View>
        ) : null}
        <DisputeBadge dispute={item.dispute} />
      </View>
      <Text style={[styles.amount, entrou ? styles.in : styles.out]}>
        {hidden ? "R$ ••" : `${entrou ? "+" : "-"} ${formatCurrency(item.amount)}`}
      </Text>
    </Pressable>
  );
}

// Detalhe de uma movimentação: dados, contexto, contestar e comprovante.
// "onChanged" é chamado quando algo muda (contexto salvo, contestação aberta), para a lista recarregar.
// "readOnly": empresa vista pelo dono: só mostra (sem contexto, contestação nem comprovante).
export function TransactionSheet({ item, onClose, onChanged, readOnly }) {
  const [busy, setBusy] = useState(false);
  const [disputeOpen, setDisputeOpen] = useState(false);
  if (!item) return null;
  const entrou = item.direction === "IN";
  const rows = [
    { label: "Tipo", value: `${item.title} (${item.categoryName})` },
    item.description && { label: "Descrição", value: item.description },
    { label: "Data e hora", value: `${item.dateTime.slice(8, 10)}/${item.dateTime.slice(5, 7)}/${item.dateTime.slice(0, 4)} ${timeOf(item.dateTime)}` },
    { label: "Saldo depois", value: formatCurrency(item.balanceAfter) },
    { label: "Situação", value: item.status === "CONCLUIDA" ? "Concluída" : item.status },
    item.identifier && { label: "Identificador", value: item.identifier },
    item.dispute && { label: "Contestação", value: item.dispute.protocol },
    { label: "Número", value: String(item.id) },
  ].filter(Boolean);

  async function receipt() {
    setBusy(true);
    await shareReceiptPdf(item.id);
    setBusy(false);
  }

  return (
    <Sheet visible={Boolean(item)} onClose={onClose} title={item.title}>
      <Text style={[styles.big, entrou ? styles.in : styles.out]}>
        {entrou ? "+" : "-"} {formatCurrency(item.amount)}
      </Text>
      <DisputeBadge dispute={item.dispute} />
      {rows.map((r, i) => (
        <View key={r.label} style={[styles.info, i > 0 && styles.infoBorder]}>
          <Text style={styles.infoLabel}>{r.label}</Text>
          <Text style={styles.infoValue}>{r.value}</Text>
        </View>
      ))}

      {readOnly ? (
        <Text style={styles.readOnly}>Somente leitura: você vê as movimentações da empresa, sem operar.</Text>
      ) : (
        <>
          {/* Contexto: etiqueta e anotação (vale para entradas e saídas) */}
          <ContextEditor kind="TRANSACTION" id={item.id} context={item.context} onSaved={() => onChanged?.()} />
          <View style={{ height: theme.spacing.md }} />
          <Button title="Comprovante em PDF" onPress={receipt} loading={busy} />
        </>
      )}

      {/* Contestar: só nas saídas que ainda podem (o servidor confere de novo) */}
      {!readOnly && item.canDispute && (
        <Pressable onPress={() => setDisputeOpen(true)} style={styles.disputeLink}>
          <Icon name="alert-circle-outline" size={16} color={theme.colors.wine} />
          <Text style={styles.disputeText}>Contestar esta saída</Text>
        </Pressable>
      )}

      <DisputeModal
        visible={disputeOpen}
        kind="TRANSACTION"
        id={item.id}
        title={`Contestar: ${item.title}`}
        onClose={() => setDisputeOpen(false)}
        onDone={(message) => {
          setDisputeOpen(false);
          Alert.alert("Contestação", message);
          onClose();
          onChanged?.();
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  pressed: { opacity: 0.7 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  iconIn: { backgroundColor: "#E5F2EA" },
  iconOut: { backgroundColor: theme.colors.cream },
  title: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 1 },
  contextLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3 },
  tag: {
    color: theme.colors.burgundy, fontSize: 10, fontWeight: "700", backgroundColor: theme.colors.cream,
    paddingHorizontal: 8, paddingVertical: 1, borderRadius: theme.radius.pill, overflow: "hidden",
  },
  note: { color: theme.colors.espresso, fontSize: 11, fontStyle: "italic", flexShrink: 1 },
  amount: { fontSize: 14, fontWeight: "700" },
  in: { color: VERDE },
  out: { color: theme.colors.wine },
  big: { fontSize: 28, fontWeight: "700", marginBottom: 4 },
  info: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, gap: 12 },
  infoBorder: { borderTopWidth: 1, borderTopColor: theme.colors.white },
  infoLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  infoValue: { color: theme.colors.espresso, fontSize: 14, flexShrink: 1, textAlign: "right" },
  readOnly: { color: theme.colors.burgundy, fontSize: 12, textAlign: "center", marginTop: theme.spacing.md },
  disputeLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: theme.spacing.md },
  disputeText: { color: theme.colors.wine, fontWeight: "700" },
});
