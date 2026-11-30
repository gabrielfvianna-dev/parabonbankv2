// Tela "Fatura do cartão" (abre pela setinha do bloco Fatura na tela inicial).
//
// No modelo do Nubank, no visual do Parabon:
//   - Meses lado a lado (faturas passadas, a atual e as futuras com parcelas): toca e troca.
//   - Quadro da fatura escolhida: valor, situação, fechamento, vencimento, mínimo e quanto já foi pago.
//   - Limite: total, usado e disponível (o banco calcula), dia do vencimento e "melhor dia de compra".
//   - Botões: Pagar fatura (total, mínimo ou outro valor, com senha) e Ajustar vencimento.
//   - Gasto por categoria e TODAS as linhas da fatura, uma por uma (toque abre o detalhe).
//   - Na compra: dar contexto (etiqueta + anotação) e contestar (chargeback) dentro do prazo.
//   - Próximas faturas: os meses seguintes com parcelas já lançadas. "Ver" abre o mês; "Adiantar" paga antes.
//   - Compra parcelada: "Antecipar parcelas" traz as parcelas dos próximos meses para a fatura atual
//     (sem juros, o valor não muda; muda só quando você paga).
//
// Nada é calculado aqui: valores, juros do rotativo e limite vêm prontos do servidor.

import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { Sheet } from "../components/cartoes";
import { ContextEditor, DisputeBadge, DisputeModal } from "../components/Contexto";
import {
  INVOICE_ITEM_ICONS, INVOICE_STATUS, PURCHASE_CATEGORIES, formatCurrency, moneyToApi, onlyMoney,
} from "../components/financas";
import FaceButton from "../components/FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

export default function Fatura() {
  const router = useRouter();
  const params = useLocalSearchParams();

  const [summary, setSummary] = useState(null); // GET /api/faturas
  const [reference, setReference] = useState(params.reference || null);
  const [detail, setDetail] = useState(null); // GET /api/faturas/:ref
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [dueOpen, setDueOpen] = useState(false);
  const [item, setItem] = useState(null); // linha aberta no detalhe

  const loadDetail = useCallback(async (ref) => {
    setDetail(null);
    try {
      setDetail(await apiRequest(`/api/faturas/${ref}`));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const r = await apiRequest("/api/faturas");
      setSummary(r);
      // Abre a fatura pedida; senão a que tem algo a pagar; senão a atual.
      const ref = reference || r.toPay?.reference || r.current.reference;
      setReference(ref);
      await loadDetail(ref);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDetail]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  function choose(ref) {
    setReference(ref);
    loadDetail(ref);
  }

  // Adiantar: abre o mês e, quando ele carregar, o pagamento.
  async function prepay(ref) {
    setReference(ref);
    await loadDetail(ref);
    setPayOpen(true);
  }

  // Meses para escolher: as faturas que existem + a atual (mesmo vazia), do mais antigo ao mais novo.
  const months = summary
    ? [...new Map([...summary.invoices, summary.current].map((f) => [f.reference, f])).values()]
        .sort((a, b) => a.reference.localeCompare(b.reference))
    : [];
  const inv = detail?.invoice;
  const usedRatio = summary && summary.limit.total > 0 ? Math.min(summary.limit.used / summary.limit.total, 1) : 0;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Fatura do cartão</Text>
        <Text style={styles.subtitle}>Tudo o que você comprou no crédito, linha por linha.</Text>

        {loading && !summary ? (
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
        ) : !summary ? (
          <View style={styles.section}>
            <Text style={styles.error}>{error || "Não foi possível carregar a fatura."}</Text>
            <Button title="Tentar novamente" variant="secondary" onPress={load} />
          </View>
        ) : (
          <>
            {/* Meses */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.months}>
              {months.map((m) => (
                <Pressable
                  key={m.reference}
                  onPress={() => choose(m.reference)}
                  style={[styles.month, reference === m.reference && styles.monthOn]}
                >
                  <Text style={[styles.monthText, reference === m.reference && styles.monthTextOn]}>{m.monthName}</Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Quadro da fatura escolhida */}
            {!inv ? (
              <ActivityIndicator color={theme.colors.burgundy} style={{ marginVertical: 20 }} />
            ) : (
              <View style={styles.hero}>
                <View style={styles.heroTop}>
                  <Text style={styles.heroLabel}>{inv.monthName}</Text>
                  <View style={styles.tag}>
                    <Text style={styles.tagText}>{INVOICE_STATUS[inv.status]}</Text>
                  </View>
                </View>
                <Text style={styles.heroValue}>{formatCurrency(inv.total)}</Text>
                <View style={styles.heroRow}>
                  <HeroInfo label="Fecha em" value={inv.closingDate} />
                  <HeroInfo label="Vence em" value={inv.dueDate} />
                  <HeroInfo label="Mínimo" value={formatCurrency(inv.minimum)} />
                </View>
                {inv.paid > 0 && <Text style={styles.heroNote}>Você já pagou {formatCurrency(inv.paid)} desta fatura.</Text>}
                {inv.status === "ROLLED" && (
                  <Text style={styles.heroNote}>Não foi paga inteira: o que faltou foi para a próxima fatura com juros.</Text>
                )}
              </View>
            )}

            {/* Ações */}
            <View style={styles.actions}>
              <ActionButton icon="wallet-outline" label="Pagar fatura" disabled={!inv?.canPay} onPress={() => setPayOpen(true)} />
              <ActionButton icon="calendar-outline" label="Vencimento" onPress={() => setDueOpen(true)} />
              <ActionButton icon="card-outline" label="Cartões" onPress={() => router.push("/cartoes")} />
            </View>

            {/* Limite */}
            <View style={styles.section}>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>Limite</Text>
                <Text style={styles.muted}>Total {formatCurrency(summary.limit.total)}</Text>
              </View>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${usedRatio * 100}%` }]} />
              </View>
              <View style={styles.rowBetween}>
                <Text style={styles.muted}>Usado {formatCurrency(summary.limit.used)}</Text>
                <Text style={styles.available}>Disponível {formatCurrency(summary.limit.available)}</Text>
              </View>
              <Text style={styles.muted}>
                Vencimento todo dia {summary.dueDay}. Melhor dia de compra: dia {summary.bestPurchaseDay} (a compra cai na fatura seguinte).
              </Text>
              {summary.limit.reason ? <Text style={styles.error}>{summary.limit.reason}</Text> : null}
            </View>

            {/* Próximas faturas: ver e adiantar */}
            {summary.upcoming?.length > 0 && (
              <>
                <View style={styles.rowBetween}>
                  <Text style={styles.groupTitle}>Próximas faturas</Text>
                  <Text style={styles.groupTitle}>{formatCurrency(summary.upcomingTotal)}</Text>
                </View>
                <View style={styles.section}>
                  {summary.upcoming.map((f, i) => (
                    <View key={f.reference} style={[styles.upRow, i > 0 && styles.upBorder]}>
                      <Pressable style={{ flex: 1 }} onPress={() => choose(f.reference)}>
                        <Text style={styles.upMonth}>{f.monthName}</Text>
                        <Text style={styles.muted}>Vence em {f.dueDate}{f.paid > 0 ? ` · já adiantou ${formatCurrency(f.paid)}` : ""}</Text>
                      </Pressable>
                      <Text style={styles.upValue}>{formatCurrency(f.total)}</Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Adiantar fatura de ${f.monthName}`}
                        disabled={!f.canPay}
                        onPress={() => prepay(f.reference)}
                        style={[styles.upButton, !f.canPay && styles.disabled]}
                      >
                        <Text style={styles.upButtonText}>Adiantar</Text>
                      </Pressable>
                    </View>
                  ))}
                  <Text style={styles.muted}>
                    Adiantar libera limite na hora. O valor é o mesmo: o parcelado do Parabon não tem juros para quem compra.
                  </Text>
                </View>
              </>
            )}

            {/* Por categoria */}
            {detail?.byCategory?.length > 0 && (
              <>
                <Text style={styles.groupTitle}>Onde você gastou</Text>
                <View style={styles.section}>
                  {detail.byCategory.map((c) => {
                    const info = PURCHASE_CATEGORIES[c.category] || PURCHASE_CATEGORIES.OUTROS;
                    const ratio = inv && inv.gross > 0 ? Math.min(c.amount / inv.gross, 1) : 0;
                    return (
                      <View key={c.category} style={styles.catRow}>
                        <Icon name={info.icon} size={18} />
                        <View style={{ flex: 1 }}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.catName}>{info.name}</Text>
                            <Text style={styles.catValue}>{formatCurrency(c.amount)}</Text>
                          </View>
                          <View style={styles.catTrack}>
                            <View style={[styles.catFill, { width: `${ratio * 100}%` }]} />
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              </>
            )}

            {/* Linhas da fatura, uma por uma */}
            <Text style={styles.groupTitle}>Lançamentos</Text>
            {detail && detail.items.length === 0 && (
              <View style={styles.section}>
                <Text style={styles.muted}>Nenhum lançamento nesta fatura.</Text>
              </View>
            )}
            {detail?.items.map((it) => {
              const isPurchase = it.kind === "COMPRA";
              const icon = isPurchase
                ? (PURCHASE_CATEGORIES[it.category] || PURCHASE_CATEGORIES.OUTROS).icon
                : INVOICE_ITEM_ICONS[it.kind] || "ellipsis-horizontal";
              const credit = it.amount < 0;
              return (
                <Pressable
                  key={it.id}
                  onPress={() => setItem(it)}
                  style={({ pressed }) => [styles.itemRow, pressed && styles.pressed]}
                >
                  <View style={styles.itemIcon}>
                    <Icon name={icon} size={18} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle} numberOfLines={1}>{it.title}</Text>
                    <Text style={styles.muted}>
                      {it.date}
                      {it.installment ? ` · parcela ${it.installment.number}/${it.installment.total}` : ""}
                      {it.cardLast4 ? ` · final ${it.cardLast4}` : ""}
                    </Text>
                    {it.context?.tagName || it.context?.note ? (
                      <Text style={styles.contextText} numberOfLines={1}>
                        {[it.context.tagName, it.context.note].filter(Boolean).join(" · ")}
                      </Text>
                    ) : null}
                    <DisputeBadge dispute={it.dispute} />
                  </View>
                  <Text style={[styles.itemValue, credit && styles.itemCredit]}>
                    {credit ? "- " : ""}{formatCurrency(Math.abs(it.amount))}
                  </Text>
                  <Icon name="chevron-forward" size={16} />
                </Pressable>
              );
            })}
          </>
        )}
      </ScrollView>

      {inv && (
        <PayModal
          visible={payOpen}
          invoice={inv}
          onClose={() => setPayOpen(false)}
          onPaid={async (message) => {
            setPayOpen(false);
            Alert.alert("Pagamento feito", message);
            await load();
          }}
        />
      )}
      {summary && (
        <DueDayModal
          visible={dueOpen}
          summary={summary}
          onClose={() => setDueOpen(false)}
          onSaved={async (message) => {
            setDueOpen(false);
            Alert.alert("Vencimento", message);
            await load();
          }}
        />
      )}
      <ItemModal item={item} onClose={() => setItem(null)} onChanged={load} />
    </View>
  );
}

function HeroInfo({ label, value }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.heroSmall}>{label}</Text>
      <Text style={styles.heroInfo}>{value}</Text>
    </View>
  );
}

function ActionButton({ icon, label, onPress, disabled }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={styles.actionCircle}>
        <Icon name={icon} size={22} />
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

// Pagar: total, mínimo ou outro valor. Sai do saldo da conta, com a senha.
function PayModal({ visible, invoice, onClose, onPaid }) {
  const [option, setOption] = useState("TOTAL");
  const [other, setOther] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  const amount = option === "TOTAL" ? invoice.total : option === "MINIMUM" ? invoice.minimum : moneyToApi(other);

  async function pay() {
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest(`/api/faturas/${invoice.reference}/pagar`, {
        method: "POST",
        body: JSON.stringify({ amount: String(amount), password }),
      });
      setPassword("");
      setOther("");
      onPaid(r.message);
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  const options = [
    { key: "TOTAL", label: "Fatura inteira", value: formatCurrency(invoice.total) },
    { key: "MINIMUM", label: "Pagamento mínimo", value: formatCurrency(invoice.minimum) },
    { key: "OTHER", label: "Outro valor", value: "" },
  ];

  return (
    <Sheet visible={visible} onClose={onClose} title={`${invoice.status === "OPEN" ? "Adiantar" : "Pagar"} fatura de ${invoice.monthName}`}>
      {options.map((o) => (
        <Pressable key={o.key} onPress={() => setOption(o.key)} style={[styles.option, option === o.key && styles.optionOn]}>
          <View style={[styles.radio, option === o.key && styles.radioOn]} />
          <Text style={styles.optionLabel}>{o.label}</Text>
          <Text style={styles.optionValue}>{o.value}</Text>
        </Pressable>
      ))}
      {option === "OTHER" && (
        <Input label="Quanto pagar" value={other} onChangeText={(t) => setOther(onlyMoney(t))} keyboardType="decimal-pad" error={errors.amount} />
      )}
      {option === "MINIMUM" && (
        <Text style={styles.warn}>
          Pagando só o mínimo, o restante vai para a próxima fatura com juros do rotativo e IOF.
        </Text>
      )}
      <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
          <FaceButton action="FATURA" onToken={setPassword} />
      {errors.general || (option !== "OTHER" && errors.amount) ? (
        <Text style={styles.error}>{errors.general || errors.amount}</Text>
      ) : null}
      <Button title="Pagar com o saldo da conta" onPress={pay} loading={sending} />
    </Sheet>
  );
}

// Escolher o dia do vencimento (vale para as próximas faturas).
function DueDayModal({ visible, summary, onClose, onSaved }) {
  const [day, setDay] = useState(summary.dueDay);
  const [sending, setSending] = useState(false);

  async function save() {
    try {
      setSending(true);
      const r = await apiRequest("/api/faturas/vencimento", { method: "POST", body: JSON.stringify({ dueDay: day }) });
      onSaved(r.message);
    } catch (e) {
      Alert.alert("Vencimento", e.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="Dia do vencimento">
      <Text style={styles.muted}>A fatura fecha 7 dias antes. A mudança vale para as próximas faturas.</Text>
      <View style={styles.chips}>
        {summary.dueDayOptions.map((d) => (
          <Pressable key={d} onPress={() => setDay(d)} style={[styles.chip, day === d && styles.chipOn]}>
            <Text style={[styles.chipText, day === d && styles.chipTextOn]}>Dia {d}</Text>
          </Pressable>
        ))}
      </View>
      <Button title="Salvar" onPress={save} loading={sending} />
    </Sheet>
  );
}

// Detalhe de uma linha da fatura.
function ItemModal({ item, onClose, onChanged }) {
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  if (!item) return null;

  // Traz as parcelas dos próximos meses para a fatura atual.
  function prepayInstallments() {
    const f = item.futureInstallments;
    Alert.alert(
      "Antecipar parcelas",
      `Trazer ${f.count} parcela(s) (${formatCurrency(f.total)}) para a fatura atual? O valor não muda.`,
      [
        { text: "Voltar", style: "cancel" },
        {
          text: "Antecipar",
          onPress: async () => {
            try {
              setMoving(true);
              const r = await apiRequest(`/api/faturas/compras/${item.purchaseId}/antecipar`, { method: "POST", body: "{}" });
              Alert.alert("Parcelas antecipadas", r.message);
              onClose();
              onChanged?.();
            } catch (e) {
              Alert.alert("Antecipar parcelas", e.message);
            } finally {
              setMoving(false);
            }
          },
        },
      ],
    );
  }
  const category = item.category ? (PURCHASE_CATEGORIES[item.category] || PURCHASE_CATEGORIES.OUTROS).name : null;
  const rows = [
    { label: "Descrição", value: item.description },
    { label: "Data", value: item.date },
    category && { label: "Categoria", value: category },
    item.installment && { label: "Parcela", value: `${item.installment.number} de ${item.installment.total}` },
    item.installment && { label: "Valor total da compra", value: formatCurrency(item.purchaseTotal) },
    item.cardLast4 && { label: "Cartão", value: `final ${item.cardLast4}` },
    item.code && { label: "Código da compra", value: item.code },
    item.dispute && { label: "Contestação", value: item.dispute.protocol },
    { label: "Nesta fatura", value: formatCurrency(item.amount) },
  ].filter(Boolean);
  return (
    <Sheet visible={Boolean(item)} onClose={onClose} title={item.title}>
      {rows.map((r, i) => (
        <View key={r.label} style={[styles.infoRow, i > 0 && styles.infoBorder]}>
          <Text style={styles.infoLabel}>{r.label}</Text>
          <Text style={styles.infoValue}>{r.value}</Text>
        </View>
      ))}
      <DisputeBadge dispute={item.dispute} />

      {item.futureInstallments ? (
        <View style={{ marginTop: theme.spacing.md }}>
          <Text style={styles.muted}>
            Faltam {item.futureInstallments.count} parcela(s) nos próximos meses ({formatCurrency(item.futureInstallments.total)}).
          </Text>
          <View style={{ height: theme.spacing.sm }} />
          <Button title="Antecipar parcelas para esta fatura" variant="secondary" onPress={prepayInstallments} loading={moving} />
        </View>
      ) : null}

      {/* Só compras têm contexto e contestação (pagamentos e juros são do próprio banco). */}
      {item.purchaseId ? (
        <>
          <ContextEditor kind="PURCHASE" id={item.purchaseId} context={item.context} onSaved={() => onChanged?.()} />
          {item.canDispute && (
            <Pressable onPress={() => setDisputeOpen(true)} style={styles.disputeLink}>
              <Icon name="alert-circle-outline" size={16} color={theme.colors.wine} />
              <Text style={styles.disputeText}>Contestar esta compra</Text>
            </Pressable>
          )}
          <DisputeModal
            visible={disputeOpen}
            kind="PURCHASE"
            id={item.purchaseId}
            title={`Contestar: ${item.title}`}
            onClose={() => setDisputeOpen(false)}
            onDone={(message) => {
              setDisputeOpen(false);
              Alert.alert("Contestação", message);
              onClose();
              onChanged?.();
            }}
          />
        </>
      ) : null}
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
  sectionTitle: { color: theme.colors.espresso, fontSize: 16, fontWeight: "700" },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 4 },
  error: { color: theme.colors.wine, fontSize: 13, marginVertical: 6 },
  warn: { color: theme.colors.wine, fontSize: 12, marginBottom: theme.spacing.sm },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.35 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },

  months: { gap: theme.spacing.sm, paddingBottom: theme.spacing.md },
  month: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: theme.radius.pill, backgroundColor: theme.colors.white },
  monthOn: { backgroundColor: theme.colors.burgundy },
  monthText: { color: theme.colors.burgundy, fontWeight: "700", textTransform: "capitalize" },
  monthTextOn: { color: theme.colors.white },

  hero: { backgroundColor: theme.colors.burgundy, borderRadius: 20, padding: theme.spacing.lg },
  heroTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  heroLabel: { color: theme.colors.roseDust, fontSize: 13, textTransform: "capitalize" },
  heroValue: { color: theme.colors.white, fontSize: 32, fontWeight: "700", marginVertical: 6 },
  heroRow: { flexDirection: "row", marginTop: 6 },
  heroSmall: { color: theme.colors.roseDust, fontSize: 11 },
  heroInfo: { color: theme.colors.cream, fontSize: 14, fontWeight: "700", marginTop: 2 },
  heroNote: { color: theme.colors.cream, fontSize: 12, marginTop: 10 },
  tag: { backgroundColor: theme.colors.cream, paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.pill },
  tagText: { color: theme.colors.burgundy, fontSize: 11, fontWeight: "700" },

  actions: { flexDirection: "row", justifyContent: "space-around", marginVertical: theme.spacing.lg },
  action: { alignItems: "center", width: 96 },
  actionCircle: { width: 56, height: 56, borderRadius: 28, backgroundColor: theme.colors.white, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  actionLabel: { color: theme.colors.espresso, fontSize: 12, fontWeight: "500" },

  track: { height: 8, borderRadius: 4, backgroundColor: theme.colors.cream, overflow: "hidden", marginVertical: 10 },
  fill: { height: 8, borderRadius: 4, backgroundColor: theme.colors.burgundy },
  available: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700" },

  catRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  catName: { color: theme.colors.espresso, fontSize: 13, fontWeight: "700" },
  catValue: { color: theme.colors.espresso, fontSize: 13 },
  catTrack: { height: 5, borderRadius: 3, backgroundColor: theme.colors.cream, overflow: "hidden", marginTop: 4 },
  catFill: { height: 5, borderRadius: 3, backgroundColor: theme.colors.wine },

  itemRow: {
    flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  itemIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  itemTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  itemValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  itemCredit: { color: "#247A45" },

  option: {
    flexDirection: "row", alignItems: "center", gap: theme.spacing.md, padding: theme.spacing.md,
    borderRadius: theme.radius.medium, borderWidth: 1, borderColor: theme.colors.roseDust, marginBottom: theme.spacing.sm,
  },
  optionOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.white },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: theme.colors.roseDust },
  radioOn: { borderColor: theme.colors.burgundy, backgroundColor: theme.colors.burgundy },
  optionLabel: { flex: 1, color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  optionValue: { color: theme.colors.burgundy, fontSize: 15, fontWeight: "700" },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing.sm, marginVertical: theme.spacing.md },
  chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  chipOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700" },
  chipTextOn: { color: theme.colors.white },

  contextText: { color: theme.colors.burgundy, fontSize: 11, fontStyle: "italic", marginTop: 2 },
  disputeLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: theme.spacing.md },
  disputeText: { color: theme.colors.wine, fontWeight: "700" },
  upRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  upBorder: { borderTopWidth: 1, borderTopColor: theme.colors.cream },
  upMonth: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", textTransform: "capitalize" },
  upValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  upButton: { backgroundColor: theme.colors.burgundy, borderRadius: theme.radius.pill, paddingVertical: 6, paddingHorizontal: 12 },
  upButtonText: { color: theme.colors.white, fontSize: 12, fontWeight: "700" },
  infoRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, gap: 12 },
  infoBorder: { borderTopWidth: 1, borderTopColor: theme.colors.white },
  infoLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  infoValue: { color: theme.colors.espresso, fontSize: 14, flexShrink: 1, textAlign: "right" },
});
