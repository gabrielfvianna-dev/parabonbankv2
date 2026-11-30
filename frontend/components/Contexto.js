// Contexto (etiqueta + anotação) e contestação de uma saída. Usado no detalhe de uma movimentação
// (components/Movimentacao.js) e no detalhe de uma compra da fatura (app/fatura.js).
//
//   ContextEditor  escolher uma etiqueta e escrever uma anotação curta (vai cifrada para o banco).
//   DisputeModal   contestar: o servidor diz se pode, quais motivos valem, o prazo e o valor máximo;
//                  a pessoa escolhe o motivo, conta o que aconteceu e confirma com a senha.
//   DisputeBadge   selo com a situação da contestação (Em análise, Aceita, Negada...).

import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import Button from "./Button";
import Icon from "./Icon";
import Input from "./Input";
import { Sheet } from "./cartoes";
import { TAGS, formatCurrency, moneyToApi, onlyMoney } from "./financas";
import FaceButton from "./FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

export const DISPUTE_STATUS = {
  IN_REVIEW: { text: "Contestação em análise", color: theme.colors.burgundy },
  APPROVED: { text: "Contestação aceita", color: "#247A45" },
  PARTIAL: { text: "Aceita em parte", color: "#247A45" },
  DENIED: { text: "Contestação negada", color: theme.colors.wine },
  CANCELED: { text: "Contestação cancelada", color: theme.colors.espresso },
};

export function DisputeBadge({ dispute }) {
  if (!dispute) return null;
  const s = DISPUTE_STATUS[dispute.status] || DISPUTE_STATUS.IN_REVIEW;
  return (
    <View style={[styles.badge, { borderColor: s.color }]}>
      <Icon name="alert-circle-outline" size={12} color={s.color} />
      <Text style={[styles.badgeText, { color: s.color }]}>{s.text}</Text>
    </View>
  );
}

// Etiqueta + anotação. "kind": TRANSACTION (movimentação da conta) ou PURCHASE (compra do cartão).
export function ContextEditor({ kind, id, context, onSaved }) {
  const [tag, setTag] = useState(context?.tag || null);
  const [note, setNote] = useState(context?.note || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setTag(context?.tag || null);
    setNote(context?.note || "");
  }, [context, id]);

  async function save() {
    try {
      setSaving(true);
      setError("");
      const r = await apiRequest("/api/contestacoes/contexto", {
        method: "POST",
        body: JSON.stringify({ kind, id, tag, note }),
      });
      onSaved?.(r.context);
    } catch (e) {
      setError(e.errors?.note || e.errors?.tag || e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.box}>
      <Text style={styles.label}>Contexto</Text>
      <View style={styles.chips}>
        {Object.entries(TAGS).map(([code, name]) => (
          <Pressable key={code} onPress={() => setTag(tag === code ? null : code)} style={[styles.chip, tag === code && styles.chipOn]}>
            <Text style={[styles.chipText, tag === code && styles.chipTextOn]}>{name}</Text>
          </Pressable>
        ))}
      </View>
      <Input label="Anotação (só você vê)" value={note} onChangeText={setNote} autoCapitalize="sentences" maxLength={140} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button title="Salvar contexto" variant="secondary" onPress={save} loading={saving} />
    </View>
  );
}

// Contestar uma saída.
export function DisputeModal({ visible, kind, id, title, onClose, onDone }) {
  const [options, setOptions] = useState(null);
  const [reason, setReason] = useState(null);
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  // Abriu: pergunta ao servidor se pode contestar e com quais motivos.
  useEffect(() => {
    if (!visible) return;
    setOptions(null);
    setReason(null);
    setDescription("");
    setPassword("");
    setErrors({});
    apiRequest(`/api/contestacoes/opcoes?kind=${kind}&id=${id}`)
      .then((o) => {
        setOptions(o);
        if (o.eligible) setAmount(String(o.maxAmount).replace(".", ","));
      })
      .catch((e) => setOptions({ eligible: false, reason: e.message }));
  }, [visible, kind, id]);

  const chosen = options?.reasons?.find((r) => r.code === reason);

  async function send() {
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest("/api/contestacoes", {
        method: "POST",
        body: JSON.stringify({ kind, id, reason, description, amount: moneyToApi(amount), password }),
      });
      onDone(r.message);
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={title || "Contestar"}>
      {!options ? (
        <ActivityIndicator color={theme.colors.burgundy} />
      ) : !options.eligible ? (
        <Text style={styles.text}>{options.reason}</Text>
      ) : (
        <>
          <Text style={styles.text}>
            {options.typeName}. Prazo para contestar até {options.deadline}. Respondemos em até {options.responseDays} dias.
          </Text>

          <Text style={[styles.label, { marginTop: theme.spacing.md }]}>O que aconteceu?</Text>
          {options.reasons.map((r) => (
            <Pressable key={r.code} onPress={() => setReason(r.code)} style={[styles.option, reason === r.code && styles.optionOn]}>
              <View style={[styles.radio, reason === r.code && styles.radioOn]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.optionText}>{r.name}</Text>
                {r.blocksCard || r.provisionalCredit ? (
                  <Text style={styles.optionHint}>
                    {[r.blocksCard && "o cartão é bloqueado na hora", r.provisionalCredit && "crédito provisório na fatura"].filter(Boolean).join(" · ")}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          ))}
          {errors.reason ? <Text style={styles.error}>{errors.reason}</Text> : null}

          {chosen && options.type === "PIX" && (
            <Text style={styles.hint}>
              Pelo MED do Banco Central, se a contestação for aceita, o dinheiro volta da conta de quem recebeu
              (até o saldo que ela tiver).
            </Text>
          )}

          <Input
            label="Conte o que aconteceu"
            value={description}
            onChangeText={setDescription}
            autoCapitalize="sentences"
            error={errors.description}
            maxLength={500}
          />
          <Input
            label={`Valor contestado (até ${formatCurrency(options.maxAmount)})`}
            value={amount}
            onChangeText={(t) => setAmount(onlyMoney(t))}
            keyboardType="decimal-pad"
            error={errors.amount}
          />
          <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
          <FaceButton action="CONTESTACAO" onToken={setPassword} />
          {errors.general ? <Text style={styles.error}>{errors.general}</Text> : null}
          <Button title="Enviar contestação" onPress={send} loading={sending} disabled={!reason} />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md, marginTop: theme.spacing.md },
  label: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  text: { color: theme.colors.espresso, fontSize: 13 },
  hint: { color: theme.colors.burgundy, fontSize: 12, marginBottom: theme.spacing.sm },
  error: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: theme.spacing.md },
  chip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  chipOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 12 },
  chipTextOn: { color: theme.colors.white },
  option: {
    flexDirection: "row", alignItems: "center", gap: theme.spacing.md, padding: theme.spacing.md,
    borderRadius: theme.radius.medium, borderWidth: 1, borderColor: theme.colors.roseDust, marginBottom: theme.spacing.sm,
  },
  optionOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.white },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: theme.colors.roseDust },
  radioOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.burgundy },
  optionText: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  optionHint: { color: theme.colors.wine, fontSize: 11, marginTop: 2 },
  badge: {
    flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", borderWidth: 1,
    borderRadius: theme.radius.pill, paddingHorizontal: 8, paddingVertical: 2, marginTop: 4,
  },
  badgeText: { fontSize: 10, fontWeight: "700" },
});
